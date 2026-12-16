import React, { useState, useEffect, useCallback } from 'react';
import { X, Sparkles, RotateCcw, RefreshCw, ExternalLink, Loader2, CheckCircle2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { LegalScreen, LegalDocSlug } from './LegalScreen';
import { PROMO_CODE, PROMO_END, PROMO_PERCENT, promoTermsLine, promoDiscountedPriceCents } from '../lib/promo';
import { isPromoRunning } from '../lib/promo';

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
  onRefreshCredits?: () => Promise<void> | void;
  creditBalance?: number | null;
  hasActivePlan?: boolean;
  onPollBilling?: () => Promise<{ balance: number | null; hasActivePlan: boolean }>;
  currentTier?: string;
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
  currentTier,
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
  const [fallbackCheckoutUrl, setFallbackCheckoutUrl] = useState<string | null>(null);
  const [isRefreshingCredits, setIsRefreshingCredits] = useState(false);
  const [embed, setEmbed] = useState<{ configId: string; fallbackUrl: string; tierName: string } | null>(null);
  const [embedPhase, setEmbedPhase] = useState<'loading' | 'ready' | 'processing' | 'success' | 'timeout'>('loading');
  const pollTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const promoActive = Boolean(PROMO_CODE) && Date.now() < Date.parse(PROMO_END);
  const [promoCopied, setPromoCopied] = useState(false);
  const copyPromoCode = async () => {
    try { await navigator.clipboard.writeText(PROMO_CODE); } catch { /* clipboard unavailable: code stays visible to copy manually */ }
    setPromoCopied(true);
    setTimeout(() => setPromoCopied(false), 2000);
  };
  const pollBaselineRef = React.useRef<WhopPendingCheckout | null>(null);
  const [isRefundModalOpen, setIsRefundModalOpen] = useState(false);

  const fetchPlans = useCallback(async () => {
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
      fetchPlans();
      setCheckoutError(null);
      setIsAlreadySubscribed(false);
      setFallbackCheckoutUrl(null);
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
    stopPoll();
    setEmbed(null);
  };

  const handleEmbedFallback = () => {
    stopPoll();
    setEmbed(null);
  };

  const handleChoosePlan = async (tier: string) => {
    if (checkoutTier) return;

    setCheckoutError(null);
    setIsAlreadySubscribed(false);
    setFallbackCheckoutUrl(null);
    setCheckoutTier(tier);

    // 1. FIRST call window.open('', '_blank') synchronously to avoid popup blockers
    let newTab: Window | null = null;
    try {
      newTab = window.open('', '_blank');
    } catch (err) {
      console.warn('[PricingScreen] Synchronous window.open failed:', err);
    }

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

      let checkoutUrl: string | null = null;

      // 2. Call Edge Function with supabase.functions.invoke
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
          if (newTab && !newTab.closed) {
            try {
              newTab.close();
            } catch (_) {}
          }
          return;
        }
      }

      if (!fnErr && data) {
        if (typeof data.url === 'string' && data.url.startsWith('https://')) {
          checkoutUrl = data.url;
        }
      }

      // Apply the running promo automatically (Whop hosted checkout accepts ?promoCode=…;
      // an expired/invalid code simply opens checkout at full price with a notice there).
      if (checkoutUrl && PROMO_CODE && Date.now() < Date.parse(PROMO_END)) {
        try {
          const u = new URL(checkoutUrl);
          u.searchParams.set('promoCode', PROMO_CODE);
          checkoutUrl = u.toString();
        } catch {}
      }

      // 3. Embedded checkout when the server returned a configuration id; otherwise redirect.
      const configId = (!fnErr && data && typeof data.checkoutConfigurationId === 'string' && data.checkoutConfigurationId)
        ? data.checkoutConfigurationId as string
        : null;
      if (configId && checkoutUrl && checkoutUrl.startsWith('https://')) {
        if (newTab && !newTab.closed) {
          try { newTab.close(); } catch {}
        }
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
        setEmbed({ configId, fallbackUrl: checkoutUrl, tierName: plan?.name || tier });
      } else if (checkoutUrl && checkoutUrl.startsWith('https://')) {
        if (newTab && !newTab.closed) {
          newTab.location.href = checkoutUrl;
        } else {
          setFallbackCheckoutUrl(checkoutUrl);
        }
      } else {
        // Any error, or a response with no url: close the new tab and show friendly message
        if (newTab && !newTab.closed) {
          try {
            newTab.close();
          } catch (_) {}
        }
        setCheckoutError("Checkout isn't available right now. Please try again later.");
      }
    } catch (err: any) {
      // Close new tab if opened and show friendly error
      if (newTab && !newTab.closed) {
        try {
          newTab.close();
        } catch (_) {}
      }
      let errBody: any = null;
      try {
        if (err?.context && typeof err.context.json === 'function') {
          errBody = await err.context.json();
        }
      } catch (_) {}

      if (errBody?.error === 'already_subscribed') {
        setIsAlreadySubscribed(true);
        setCheckoutError("You already have a plan. You can manage it from the menu.");
      } else {
        setCheckoutError("Checkout isn't available right now. Please try again later.");
      }
    } finally {
      setCheckoutTier(null);
    }
  };

  if (!isOpen) return null;

  const formatMoney = (priceCents: number): string => {
    const dollars = priceCents / 100;
    return `$${dollars % 1 === 0 ? dollars.toString() : dollars.toFixed(2)}`;
  };

  const formatPrice = (priceCents: number): string => {
    const dollars = priceCents / 100;
    const formatted = dollars % 1 === 0 ? dollars.toString() : dollars.toFixed(2);
    return `$${formatted}/month`;
  };

  const formatDuration = (seconds?: number | null): string => {
    if (!seconds || seconds <= 0) return '';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#09090b]/95 backdrop-blur-md overflow-y-auto flex flex-col p-4 sm:p-6 md:p-8 animate-fadeIn">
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

            {/* Fallback Checkout Link if Popup Blocked */}
            {fallbackCheckoutUrl && (
              <div className="p-4 bg-[#141418] border border-[#c5a059]/40 rounded-lg flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left animate-fadeIn">
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-medium text-[#f5f2ec]">New tab was blocked</span>
                  <span className="text-xs text-[#858076]">Tap below to proceed directly to the secure checkout page.</span>
                </div>
                <a
                  href={fallbackCheckoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-5 py-2.5 bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] font-sans font-semibold text-xs rounded-md flex items-center justify-center gap-2 shadow shrink-0"
                >
                  <span>Open checkout</span>
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>
            )}

            {promoActive && (
              <div className="rounded-xl border border-[#c5a059]/40 bg-gradient-to-b from-[#1d180e] to-[#141418] p-4 text-center flex flex-col items-center gap-1.5">
                <p className="text-sm font-sans font-semibold text-[#f5e3b3]">
                  {`Holiday sale: ${PROMO_PERCENT}% off all plans until ${new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'Africa/Kigali' }).format(new Date(Date.parse(PROMO_END)))}`}
                </p>
                <div className="flex items-center gap-2 text-[11px] text-[#a8a398]">
                  <span>{`Code ${PROMO_CODE} applied at checkout`}</span>
                  <button
                    type="button"
                    onClick={copyPromoCode}
                    className="min-h-[32px] px-2.5 rounded-md border border-[#c5a059]/40 bg-[#1a1a22] text-[#d8ba7f] text-[11px] font-sans font-medium cursor-pointer"
                  >
                    {promoCopied ? 'Copied' : 'Copy'}
                  </button>
                </div>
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
                      {(() => {
                        const validPrice = Number.isFinite(plan.price_cents) && plan.price_cents > 0;
                        const isOwnedPlan = Boolean(hasActivePlan) && currentTier === plan.tier;
                        const discountedCents = validPrice ? promoDiscountedPriceCents(plan.price_cents) : 0;
                        const showDiscount = promoActive && validPrice && !isOwnedPlan;
                        if (!showDiscount) {
                          return (
                            <div className="flex items-baseline gap-1">
                              <span className="text-3xl font-tabular font-bold text-[#f5f2ec]">
                                {formatPrice(plan.price_cents)}
                              </span>
                            </div>
                          );
                        }
                        return (
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-tabular text-[#858076] line-through">
                                {formatPrice(plan.price_cents)}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-sans font-bold bg-[#c5a059] text-[#09090b]">
                                {`${PROMO_PERCENT}% off`}
                              </span>
                            </div>
                            <div className="flex items-baseline gap-1">
                              <span className="text-3xl font-tabular font-bold text-[#f5e3b3]">
                                {formatPrice(discountedCents)}
                              </span>
                            </div>
                            <span className="text-[11px] font-sans text-[#6ee7b7]">
                              {`Save ${formatMoney(plan.price_cents - discountedCents)}`}
                            </span>
                          </div>
                        );
                      })()}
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
        <WhopEmbedErrorBoundary onError={() => { window.open(embed.fallbackUrl, '_blank', 'noopener,noreferrer'); closeEmbed(); }}>
          <React.Suspense fallback={
            <div className="fixed inset-0 z-[80] bg-[#0c0c0e] flex flex-col items-center justify-center gap-3 text-[#a8a398]">
              <Loader2 className="w-6 h-6 animate-spin text-[#c5a059]" />
              <p className="text-xs font-sans">Loading secure checkout…</p>
            </div>
          }>
            <WhopCheckoutSheet
              checkoutConfigurationId={embed.configId}
              fallbackUrl={embed.fallbackUrl}
              planLabel={embed.tierName}
              onClose={closeEmbed}
              onComplete={() => { setEmbedPhase('processing'); startPoll(); }}
              onLoadingChange={(loading) => { if (!loading) setEmbedPhase(prev => prev === 'loading' ? 'ready' : prev); }}
            />
          </React.Suspense>
        </WhopEmbedErrorBoundary>
      )}
      {embed && (embedPhase === 'processing' || embedPhase === 'success' || embedPhase === 'timeout') && (
        <div className="fixed inset-0 z-[85] bg-[#0c0c0e]/95 flex items-center justify-center p-4">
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
            {embedPhase === 'timeout' && (
              <>
                <p className="text-sm font-sans text-[#ede8df] mb-1">Payment received, your credits will appear shortly.</p>
                <p className="text-[11px] text-[#858076] mb-4">This can take a few seconds while our payment provider confirms.</p>
                <button type="button" onClick={closeEmbed} className="w-full min-h-[44px] rounded-lg bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-sm font-sans font-semibold cursor-pointer">Done</button>
              </>
            )}
          </div>
        </div>
      )}
    </div>


  );
};
