import React, { useState, useEffect, useCallback } from 'react';
import { X, Sparkles, RotateCcw, RefreshCw, Loader2, CheckCircle2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { LegalScreen, LegalDocSlug } from './LegalScreen';
import { PROMO_PERCENT, promoTermsLine, promoEndLabel, isPromoRunning } from '../lib/promo';
import { trackEvent } from '../lib/analytics';
import { PlanPriceBlock } from './PlanCards';

// Whop embedded checkout, lazy-loaded only when a plan is tapped (keeps Whop out of the player bundle).
const WhopCheckoutSheet = React.lazy(() =>
  import('./WhopCheckoutSheet').then(m => ({ default: m.WhopCheckoutSheet }))
);

class WhopEmbedErrorBoundary extends React.Component<{ onError: () => void; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError(); }
  render() { return this.state.failed ? null : this.props.children; }
}

export interface WhopPendingCheckout {
  tier: string;
  baselineBalance: number | null;
  baselineHasPlan: boolean;
  startedAt: number;
}
export const WHOP_PENDING_KEY = 'pitchscribe_whop_pending';

export interface BillingPlan {
  tier: string;
  name: string;
  price_cents: number;
  monthly_credits: number;
  max_clip_seconds?: number | null;
  sort_order: number;
  active: boolean;
}

interface PricingScreenProps {
  isOpen: boolean;
  onClose: () => void;
  onRefreshCredits?: () => Promise<unknown> | void;
  creditBalance?: number | null;
  hasActivePlan?: boolean;
  onPollBilling?: () => Promise<{ balance: number | null; hasActivePlan: boolean }>;
  analyticsSource?: string;
  currentTier?: string;
  cachedPlans?: BillingPlan[] | null;
  onPlansLoaded?: (plans: BillingPlan[]) => void;
  autoCheckoutTier?: string | null;
  onConsumeAutoCheckout?: () => void;
  buyerEmail?: string;
  onOpenManagePlan?: () => void;
  onOpenLegal?: (slug: LegalDocSlug) => void;
}

export const PricingScreen: React.FC<PricingScreenProps> = ({
  isOpen,
  onClose,
  onRefreshCredits,
  creditBalance,
  hasActivePlan,
  onPollBilling,
  analyticsSource,
  currentTier,
  cachedPlans,
  onPlansLoaded,
  autoCheckoutTier,
  onConsumeAutoCheckout,
  buyerEmail,
  onOpenManagePlan,
  onOpenLegal,
}) => {
  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Checkout states
  const [checkoutTier, setCheckoutTier] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [isAlreadySubscribed, setIsAlreadySubscribed] = useState(false);
  const [isRefreshingCredits, setIsRefreshingCredits] = useState(false);
  const [embed, setEmbed] = useState<{ configId: string; tierName: string; tier: string } | null>(null);
  const [embedPhase, setEmbedPhase] = useState<'loading' | 'ready' | 'processing' | 'success' | 'timeout' | 'error'>('loading');
  const pollTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const promoActive = isPromoRunning();
  const pollBaselineRef = React.useRef<WhopPendingCheckout | null>(null);
  const [isRefundModalOpen, setIsRefundModalOpen] = useState(false);

  const fetchPlans = useCallback(async () => {
    if (cachedPlans && cachedPlans.length > 0) {
      setPlans(cachedPlans);
      setIsLoading(false);
      setError(null);
      return;
    }
    setIsLoading(true);
    setError(null);

    try {
      const { data, error: fetchErr } = await supabase
        .from('billing_plans')
        .select('tier, name, price_cents, monthly_credits, max_clip_seconds, sort_order, active')
        .eq('active', true)
        .order('sort_order', { ascending: true });

      if (fetchErr) {
        throw fetchErr;
      }

      setPlans(data || []);
      onPlansLoaded?.(data || []);
    } catch (err: any) {
      console.error('[PricingScreen] Failed to load billing plans:', err?.message);
      setError("We couldn't load the plans.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => () => stopPoll(), []);

  useEffect(() => {
    if (isOpen) {
      trackEvent('pricing_screen_opened', { source: analyticsSource ?? 'unknown' });
      fetchPlans();
      setCheckoutError(null);
      setIsAlreadySubscribed(false);
    }
  }, [isOpen, fetchPlans]);

  // Lock background scroll when modal is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  // Reload balance when page becomes visible again while modal is open
  useEffect(() => {
    if (!isOpen || !onRefreshCredits) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        onRefreshCredits();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isOpen, onRefreshCredits]);

  const handleRefreshCredits = async () => {
    if (isRefreshingCredits || !onRefreshCredits) return;
    setIsRefreshingCredits(true);
    try {
      await onRefreshCredits();
    } finally {
      setTimeout(() => {
        setIsRefreshingCredits(false);
      }, 500);
    }
  };

  const stopPoll = () => {
    if (pollTimerRef.current) { clearInterval(pollTimerRef.current); pollTimerRef.current = null; }
  };

  const startPoll = () => {
    stopPoll();
    const baseline = pollBaselineRef.current;
    if (!baseline || !onPollBilling) return;
    const deadline = Date.now() + 30000;
    pollTimerRef.current = setInterval(async () => {
      try {
        const res = await onPollBilling();
        const credited =
          (res.balance !== null && baseline.baselineBalance !== null && res.balance > baseline.baselineBalance) ||
          (res.hasActivePlan && !baseline.baselineHasPlan) ||
          (baseline.baselineBalance === null && res.hasActivePlan);
        if (credited) {
          stopPoll();
          trackEvent('checkout_completed', { tier: baseline.tier });
          setEmbedPhase('success');
          try { sessionStorage.removeItem(WHOP_PENDING_KEY); } catch {}
          void onRefreshCredits?.();
          return;
        }
      } catch {}
      if (Date.now() > deadline) {
        stopPoll();
        setEmbedPhase('timeout');
        try { sessionStorage.removeItem(WHOP_PENDING_KEY); } catch {}
      }
    }, 3000);
  };

  const closeEmbed = () => {
    // Closing the sheet never cancels a submitted payment: while processing, keep polling
    // in the background and report via the toast below the sheet.
    const wasProcessing = embedPhase === 'processing';
    setEmbed(null);
    if (!wasProcessing) {
      stopPoll();
      setEmbedPhase('loading');
    }
  };

  // Auto-dismiss terminal toasts once the sheet is closed.
  useEffect(() => {
    if (embed) return;
    if (embedPhase !== 'success' && embedPhase !== 'timeout') return;
    const t = setTimeout(() => setEmbedPhase('loading'), 6000);
    return () => clearTimeout(t);
  }, [embedPhase, embed]);

  const handleEmbedFallback = () => {
    stopPoll();
    setEmbed(null);
  };

  const startCheckout = async (tier: string) => {
    if (checkoutTier) return;

    setCheckoutError(null);
    setIsAlreadySubscribed(false);
    setCheckoutTier(tier);

    try {
      // Retrieve session token to attach Authorization header if available
      let sessionToken: string | undefined;
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        sessionToken = sessionData?.session?.access_token;
      } catch (_) {}

      const customHeaders: Record<string, string> = {};
      if (sessionToken) {
        customHeaders.Authorization = `Bearer ${sessionToken}`;
      }

      // Call Edge Function with supabase.functions.invoke (creates the checkout configuration
      // server-side with user metadata for webhooks; no secret ever reaches the browser).
      const { data, error: fnErr } = await supabase.functions.invoke('create-checkout', {
        body: { tier },
        headers: customHeaders,
      });

      if (fnErr) {
        let errBody: any = null;
        try {
          if (fnErr.context && typeof fnErr.context.json === 'function') {
            errBody = await fnErr.context.json();
          }
        } catch (_) {}

        if (errBody?.error === 'already_subscribed') {
          setIsAlreadySubscribed(true);
          setCheckoutError("You already have a plan. You can manage it from the menu.");
          return;
        }
      }

      const configId = (!fnErr && data && typeof data.checkoutConfigurationId === 'string' && data.checkoutConfigurationId)
        ? data.checkoutConfigurationId as string
        : null;

      if (configId) {
        const plan = plans.find(pl => pl.tier === tier);
        const pending: WhopPendingCheckout = {
          tier,
          baselineBalance: creditBalance ?? null,
          baselineHasPlan: Boolean(hasActivePlan),
          startedAt: Date.now(),
        };
        pollBaselineRef.current = pending;
        try { sessionStorage.setItem(WHOP_PENDING_KEY, JSON.stringify(pending)); } catch {}
        setEmbedPhase('loading');
        setEmbed({ configId, tierName: plan?.name || tier, tier });
        trackEvent('checkout_opened', { tier, mode: 'embedded', sale_active: isPromoRunning() });
      } else {
        // No usable configuration from the server: show the in-sheet error (Try again only).
        // The app never navigates away or opens another tab on its own.
        const plan = plans.find(pl => pl.tier === tier);
        setEmbed({ configId: '', tierName: plan?.name || tier, tier });
        setEmbedPhase('error');
      }
    } catch (err: any) {
      let errBody: any = null;
      try {
        if (err?.context && typeof err.context.json === 'function') {
          errBody = await err.context.json();
        }
      } catch (_) {}

      if (errBody?.error === 'already_subscribed') {
        setIsAlreadySubscribed(true);
        setCheckoutError("You already have a plan. You can manage it from the menu.");
      } else if (embed) {
        setEmbedPhase('error');
      } else {
        setCheckoutError("Checkout isn't available right now. Please try again later.");
      }
    } finally {
      setCheckoutTier(null);
    }
  };

  const handleChoosePlan = (tier: string) => { void startCheckout(tier); };

  const retryCheckout = () => {
    const tier = embed?.tier;
    stopPoll();
    setEmbed(null);
    setEmbedPhase('loading');
    if (tier) void startCheckout(tier);
  };


  const autoConsumedRef = React.useRef<string | null>(null);
  useEffect(() => {
    if (!isOpen || !autoCheckoutTier || checkoutTier || isLoading || plans.length === 0) return;
    if (autoConsumedRef.current === autoCheckoutTier) return;
    autoConsumedRef.current = autoCheckoutTier;
    onConsumeAutoCheckout?.();
    void handleChoosePlan(autoCheckoutTier);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, autoCheckoutTier, isLoading, plans]);

  if (!isOpen) return null;

  const formatMoney = (priceCents: number): string => {
    const dollars = priceCents / 100;
    return `$${dollars % 1 === 0 ? dollars.toString() : dollars.toFixed(2)}`;
  };

  const formatDuration = (seconds?: number | null): string => {
    if (!seconds || seconds <= 0) return '';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#09090b]/95 backdrop-blur-md overflow-y-auto flex flex-col p-4 sm:p-6 md:p-8 animate-fadeIn" inert={embed !== null}>
      {/* Top Header with Close Button */}
      <div className="max-w-4xl w-full mx-auto flex items-center justify-between pb-6 border-b border-white/[0.06]">
        <div className="flex items-center gap-2.5">
          <Sparkles className="w-5 h-5 text-[#c5a059]" />
          <h2 className="font-editorial text-xl sm:text-2xl text-[#f5f2ec] font-normal tracking-wide">
            Get Audio Transcription Credits
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] min-w-[44px] p-2 text-[#858076] hover:text-[#f5f2ec] hover:bg-white/[0.05] rounded-md transition-colors cursor-pointer flex items-center justify-center"
          aria-label="Close pricing screen"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Main Content Area */}
      <div className="max-w-4xl w-full mx-auto flex-1 flex flex-col justify-center py-8">
        {isLoading ? (
          /* Loading Skeleton */
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="bg-[#111114] border border-white/[0.06] rounded-xl p-6 flex flex-col gap-4 animate-pulse"
              >
                <div className="h-6 bg-white/[0.06] rounded w-24" />
                <div className="h-8 bg-white/[0.08] rounded w-32" />
                <div className="h-4 bg-white/[0.04] rounded w-40" />
                <div className="h-4 bg-white/[0.04] rounded w-36" />
                <div className="h-11 bg-white/[0.06] rounded w-full mt-4" />
              </div>
            ))}
          </div>
        ) : error ? (
          /* Friendly Error State with Retry */
          <div className="py-12 flex flex-col items-center justify-center gap-4 text-center">
            <p className="text-sm sm:text-base text-[#d8a8ad] font-sans">
              {error}
            </p>
            <button
              type="button"
              onClick={fetchPlans}
              className="min-h-[44px] px-5 py-2.5 bg-[#1a1a22] hover:bg-[#252532] border border-white/[0.1] text-[#ede8df] hover:text-[#f5f2ec] text-xs font-sans rounded-md transition-all cursor-pointer flex items-center gap-2"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#c5a059]" />
              <span>Retry</span>
            </button>
          </div>
        ) : (
          /* Plans Grid & Checkout Controls */
          <div className="flex flex-col gap-6">
            {/* Friendly Checkout Error Banner */}
            {checkoutError && (
              <div className="p-4 bg-[#1c1214] border border-[#6b2930] rounded-lg text-center animate-fadeIn flex flex-col items-center gap-3">
                <p className="text-xs sm:text-sm text-[#f5d6d8] font-sans">
                  {checkoutError}
                </p>
                {isAlreadySubscribed && onOpenManagePlan && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenManagePlan();
                    }}
                    className="min-h-[44px] px-5 py-2 bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] font-sans font-semibold text-xs rounded-md shadow transition-all cursor-pointer flex items-center justify-center"
                  >
                    Manage plan
                  </button>
                )}
              </div>
            )}

            {promoActive && (
              <div className="rounded-xl border border-[#c5a059]/40 bg-gradient-to-b from-[#1d180e] to-[#141418] p-4 text-center">
                <p className="text-sm font-sans font-semibold text-[#f5e3b3]">
                  {`Holiday sale: ${PROMO_PERCENT}% off all plans until ${promoEndLabel()}`}
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {plans.map((plan) => {
                const isPopular = plan.tier === 'plus';
                const isThisLoading = checkoutTier === plan.tier;
                const isAnyLoading = Boolean(checkoutTier);

                return (
                  <div
                    key={plan.tier}
                    className={`relative bg-[#111114] rounded-xl p-6 flex flex-col justify-between gap-6 transition-all ${
                      isPopular
                        ? 'border-2 border-[#c5a059] shadow-[0_0_25px_rgba(197,160,89,0.15)] bg-[#141418]'
                        : 'border border-white/[0.08] hover:border-white/[0.15]'
                    }`}
                  >
                    {isPopular && (
                      <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-sans font-semibold uppercase tracking-wider bg-[#c5a059] text-[#09090b] shadow">
                          Most popular
                        </span>
                      </div>
                    )}

                    <div className="flex flex-col gap-3">
                      <h3 className="font-editorial text-2xl text-[#f5f2ec] font-normal">
                        {plan.name}
                      </h3>
                      <PlanPriceBlock
                        plan={plan}
                        promoActive={promoActive}
                        isOwned={Boolean(hasActivePlan) && currentTier === plan.tier}
                      />
                      <div className="flex flex-col gap-1.5 pt-2 border-t border-white/[0.06] text-xs font-sans text-[#c9c4b9]">
                        <span className="font-medium text-[#ede8df]">
                          {plan.monthly_credits.toLocaleString()} credits per month
                        </span>
                        <span className="text-[#858076]">
                          About {Math.floor(plan.monthly_credits / 60)} minutes of audio
                        </span>
                        {plan.max_clip_seconds ? (
                          <span className="text-[#858076]">
                            Up to {formatDuration(plan.max_clip_seconds)} per song
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Choose Plan Button (min-h-[44px]) */}
                    <button
                      type="button"
                      onClick={() => handleChoosePlan(plan.tier)}
                      disabled={isAnyLoading}
                      className={`min-h-[44px] w-full px-4 py-2.5 rounded-md text-xs font-sans font-semibold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${
                        isPopular
                          ? 'bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] shadow'
                          : 'bg-[#1a1a22] hover:bg-[#252532] border border-white/[0.1] text-[#ede8df] hover:text-[#f5f2ec]'
                      }`}
                    >
                      {isThisLoading ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin text-current" />
                          <span>Preparing checkout...</span>
                        </>
                      ) : (
                        <span>Choose {plan.name}</span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>

            {promoActive && (
              <p className="text-center text-[11px] text-[#858076] font-sans leading-relaxed -mt-2">
                {promoTermsLine()}
              </p>
            )}

            {/* Note & Refresh Credits Controls Under the Cards */}
            <div className="flex flex-col items-center gap-2.5 pt-4 text-center">
              <p className="text-xs text-[#858076] font-sans leading-relaxed">
                2 credits = 1 second of audio. Unused credits reset each month.
              </p>
              <p className="text-xs text-[#c9c4b9] font-sans leading-relaxed">
                After you pay, come back here. Your credits appear within a minute.
              </p>

              {onRefreshCredits && (
                <button
                  type="button"
                  onClick={handleRefreshCredits}
                  disabled={isRefreshingCredits}
                  className="min-h-[44px] px-4 py-2 mt-1 bg-[#141418] hover:bg-[#1f1f26] border border-white/[0.08] text-[#ede8df] hover:text-[#f5f2ec] text-xs font-sans font-medium rounded-md transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 shadow-sm"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-[#c5a059] ${isRefreshingCredits ? 'animate-spin' : ''}`} />
                  <span>
                    {isRefreshingCredits
                      ? 'Refreshing credits...'
                      : creditBalance !== null && creditBalance !== undefined
                      ? `Refresh my credits (${creditBalance.toLocaleString()})`
                      : 'Refresh my credits'}
                  </span>
                </button>
              )}

              {/* Legal Refund Policy Link */}
              <div className="pt-3 border-t border-white/[0.04] mt-2 w-full flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenLegal) {
                      onOpenLegal('refunds');
                    } else {
                      setIsRefundModalOpen(true);
                    }
                  }}
                  className="min-h-[44px] px-3 py-1.5 text-xs font-sans text-[#858076] hover:text-[#c5a059] transition-colors cursor-pointer inline-flex items-center gap-1.5"
                >
                  <span>Refund policy</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Embedded Legal Screen for Refund Policy */}
      <LegalScreen
        isOpen={isRefundModalOpen}
        initialSlug="refunds"
        onClose={() => setIsRefundModalOpen(false)}
      />
      {embed && (
        <WhopEmbedErrorBoundary onError={() => setEmbedPhase('error')}>
          <React.Suspense fallback={
            <div className="fixed inset-0 z-[80] bg-[#0c0c0e] flex flex-col items-center justify-center gap-3 text-[#a8a398]">
              <Loader2 className="w-6 h-6 animate-spin text-[#c5a059]" />
              <p className="text-xs font-sans">Loading secure checkout…</p>
            </div>
          }>
            {embed.configId && (
            <WhopCheckoutSheet
              checkoutConfigurationId={embed.configId}
              buyerEmail={buyerEmail}
              planLabel={embed.tierName}
              onClose={closeEmbed}
              onComplete={() => { setEmbedPhase('processing'); startPoll(); }}
              onLoadingChange={(loading) => { if (!loading) setEmbedPhase(prev => prev === 'loading' ? 'ready' : prev); }}
              onLoadFailed={() => setEmbedPhase('error')}
              overlay={(embedPhase === 'processing' || embedPhase === 'success' || embedPhase === 'timeout' || embedPhase === 'error') ? (
                <div className="absolute inset-0 z-10 bg-[#0c0c0e]/95 flex items-center justify-center p-4">
                  <div className="w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#141419] p-6 text-center">
            {embedPhase === 'processing' && (
              <>
                <Loader2 className="w-8 h-8 mx-auto mb-3 animate-spin text-[#c5a059]" />
                <p className="text-sm font-sans text-[#ede8df] mb-1">Processing your payment…</p>
                <p className="text-[11px] text-[#858076]">Confirming with our payment provider.</p>
              </>
            )}
            {embedPhase === 'success' && (
              <>
                <CheckCircle2 className="w-8 h-8 mx-auto mb-3 text-[#6ee7b7]" />
                <p className="text-sm font-sans text-[#ede8df] mb-1">Payment complete — your credits are updated.</p>
                <p className="text-[11px] text-[#858076] mb-4">Thank you for subscribing.</p>
                <button type="button" onClick={closeEmbed} className="w-full min-h-[44px] rounded-lg bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-sm font-sans font-semibold cursor-pointer">Done</button>
              </>
            )}
            {embedPhase === 'error' && (
              <>
                <p className="text-sm font-sans text-[#ede8df] mb-1">The checkout couldn't load.</p>
                <p className="text-[11px] text-[#858076] mb-4">Please try again.</p>
                <button type="button" onClick={retryCheckout} className="w-full min-h-[44px] rounded-lg bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-sm font-sans font-semibold cursor-pointer">Try again</button>
              </>
            )}
            {embedPhase === 'timeout' && (
              <>
                <p className="text-sm font-sans text-[#ede8df] mb-1">Payment received, your credits will appear shortly.</p>
                <p className="text-[11px] text-[#858076] mb-4">This can take a few seconds while our payment provider confirms.</p>
                <button type="button" onClick={closeEmbed} className="w-full min-h-[44px] rounded-lg bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-sm font-sans font-semibold cursor-pointer">Done</button>
              </>
            )}
          </div>
                </div>
              ) : undefined}
            />
            )}
          </React.Suspense>
        </WhopEmbedErrorBoundary>
      )}
      {!embed && (embedPhase === 'processing' || embedPhase === 'success' || embedPhase === 'timeout') && (
        <div className="fixed left-3 right-3 z-[86] flex items-center gap-2.5 rounded-xl border border-white/[0.12] bg-[#141419]/95 px-4 py-3 shadow-2xl" style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)' }} role="status">
          {embedPhase === 'processing' && (
            <>
              <Loader2 className="w-4 h-4 shrink-0 animate-spin text-[#c5a059]" />
              <p className="text-xs font-sans text-[#ede8df]">Processing your payment…</p>
            </>
          )}
          {embedPhase === 'success' && (
            <>
              <CheckCircle2 className="w-4 h-4 shrink-0 text-[#6ee7b7]" />
              <p className="text-xs font-sans text-[#ede8df] flex-1">Payment complete — your credits are updated.</p>
              <button type="button" onClick={() => setEmbedPhase('loading')} className="shrink-0 min-h-[36px] px-3 rounded-md bg-[#c5a059] text-[#09090b] text-[11px] font-sans font-semibold cursor-pointer">Done</button>
            </>
          )}
          {embedPhase === 'timeout' && (
            <>
              <p className="text-xs font-sans text-[#ede8df] flex-1">Payment received, your credits will appear shortly.</p>
              <button type="button" onClick={() => setEmbedPhase('loading')} className="shrink-0 min-h-[36px] px-3 rounded-md bg-[#c5a059] text-[#09090b] text-[11px] font-sans font-semibold cursor-pointer">Done</button>
            </>
          )}
        </div>
      )}

    </div>


  );
};
