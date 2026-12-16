import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Loader2, ArrowLeft } from 'lucide-react';
import { PROMO_CODE, PROMO_END } from '../lib/promo';

interface WhopCheckoutSheetProps {
  /** Existing Whop checkout configuration (ch_…), created server-side by create-checkout. */
  checkoutConfigurationId: string;
  /** Called when the embed fails to load (script/network/element error). The parent shows
   *  an in-sheet error with a Try again button; this component never navigates away. */
  onLoadFailed?: () => void;
  planLabel?: string;
  /** Signed-in user's email, prefilled into the Whop form (buyer can still edit it). */
  buyerEmail?: string;
  onClose: () => void;
  /** Fires when Whop reports completion. Fulfillment must come from webhooks, never this callback. */
  onComplete: () => void;
  onLoadingChange?: (loading: boolean) => void;
  /** Parent-rendered status card (processing/success/timeout/error) shown inside the sheet,
   *  below the fixed header. Rendered here so stacking stays above the Whop frame. */
  overlay?: React.ReactNode;
}

const WHOP_ELEMENTS_SCRIPT = 'https://cdn.whop.com/elements/amber/elements.js';
const WHOP_SCRIPT_ID = 'whop-elements-script';

/** After the Whop iframe is in the DOM, consider the form ready even if no callback fired. */
const SOFT_READY_MS = 6000;
/** After this long genuinely loading, surface "Still loading…" with a Try again button. */
const STILL_LOADING_MS = 15000;

function loadWhopScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.getElementById(WHOP_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      if ((window as any).WhopElements) resolve();
      else {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error('whop script error')), { once: true });
      }
      return;
    }
    const script = document.createElement('script');
    script.id = WHOP_SCRIPT_ID;
    script.src = WHOP_ELEMENTS_SCRIPT;
    script.async = true;
    script.setAttribute('data-whop-elements', '');
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('whop script failed to load'));
    document.head.appendChild(script);
  });
}

/**
 * Embedded Whop checkout sheet (vanilla Elements loader), portaled to <body> so it is a true
 * full-viewport layer above everything (the Pricing screen's transform animation would other-
 * wise become its containing block). The Whop script is injected lazily only when this sheet
 * mounts — nothing Whop-related loads at app start or in the player. Unmount destroys the handle.
 * Credits/plans still come only from the existing webhooks (see PricingScreen polling).
 */
export const WhopCheckoutSheet: React.FC<WhopCheckoutSheetProps> = ({
  checkoutConfigurationId,
  planLabel,
  buyerEmail,
  onClose,
  onComplete,
  onLoadingChange,
  onLoadFailed,
  overlay,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<any>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [stillLoading, setStillLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const failedRef = useRef(false);
  const readyRef = useRef(false);
  const closedRef = useRef(false);

  const fail = () => {
    if (failedRef.current) return;
    failedRef.current = true;
    setLoadFailed(true);
    onLoadFailed?.();
  };

  const markReady = () => {
    if (readyRef.current) return;
    readyRef.current = true;
    setReady(true);
    setStillLoading(false);
  };

  // Close via UI buttons: pop our history entry (popstate handler performs the actual close).
  const closeViaHistory = () => {
    if (closedRef.current) return;
    closedRef.current = true;
    if (typeof window !== 'undefined' && (window.history.state as any)?.whopSheet) {
      window.history.back();
    } else {
      onClose();
    }
  };

  // History integration: push an entry on open; browser back / gesture pops it and closes the sheet.
  useEffect(() => {
    try { window.history.pushState({ whopSheet: true }, ''); } catch {}
    const onPop = () => { closedRef.current = true; onClose(); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lock body scroll while open and start scrolled to the top.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (contentRef.current) contentRef.current.scrollTop = 0;
    return () => { document.body.style.overflow = prevOverflow; };
  }, []);

  useEffect(() => {
    let alive = true;
    let created: any = null;
    let observer: MutationObserver | null = null;
    let softTimer: ReturnType<typeof setTimeout> | null = null;
    let stillTimer: ReturnType<typeof setTimeout> | null = null;

    (async () => {
      try {
        await loadWhopScript();
        if (!alive || !mountRef.current) return;
        const WhopElements = (window as any).WhopElements;
        if (typeof WhopElements !== 'function') throw new Error('WhopElements global missing');
        const checkout = WhopElements().checkout.create({
          checkoutConfiguration: checkoutConfigurationId,
          promoCode: PROMO_CODE && Date.now() < Date.parse(PROMO_END) ? PROMO_CODE : undefined,
          returnUrl: `${window.location.origin}/?checkout=success`,
          appearance: {
            classes: {
              'whop-Checkout': { backgroundColor: '#141419', color: '#f5f2ec', borderRadius: '12px' },
              'whop-CheckoutPayButton': { backgroundColor: '#c5a059', color: '#09090b', fontWeight: '700' },
              'whop-CheckoutSummaryHead': { color: '#ede8df' },
              'whop-CheckoutItem': { color: '#ede8df' },
              'whop-CheckoutTotal': { color: '#f5f2ec' },
            },
          },
          onComplete: () => onComplete(),
          onLoadingChange: (loading: boolean) => {
            if (!loading) markReady();
            onLoadingChange?.(loading);
          },
        });
        created = checkout;
        handleRef.current = checkout;
        const element = checkout.create('checkout', {
          buyerEmail: buyerEmail || undefined,
          onError: () => fail(),
          onReady: () => markReady(),
        });
        element.mount(mountRef.current);

        // Ready fallback: once Whop's iframe is in the DOM, its load event (or a short grace
        // period) counts as ready even if no callback signal arrives.
        observer = new MutationObserver(() => {
          const iframe = mountRef.current?.querySelector('iframe');
          if (!iframe) return;
          observer?.disconnect();
          iframe.addEventListener('load', () => markReady(), { once: true });
          if ((iframe as HTMLIFrameElement).contentWindow) {
            softTimer = setTimeout(() => markReady(), SOFT_READY_MS);
          }
        });
        if (mountRef.current) observer.observe(mountRef.current, { childList: true, subtree: true });
      } catch (err) {
        console.warn('[WhopCheckoutSheet] embed failed:', err);
        if (alive) { setLoadFailed(true); fail(); }
      }
    })();
    stillTimer = setTimeout(() => { if (alive && !readyRef.current) setStillLoading(true); }, STILL_LOADING_MS);
    return () => {
      alive = false;
      if (softTimer) clearTimeout(softTimer);
      if (stillTimer) clearTimeout(stillTimer);
      observer?.disconnect();
      try { created?.destroy?.(); } catch {}
      handleRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkoutConfigurationId, attempt]);

  const retry = () => {
    failedRef.current = false;
    readyRef.current = false;
    setLoadFailed(false);
    setReady(false);
    setStillLoading(false);
    setAttempt(a => a + 1);
  };

  const sheet = (
    <div
      className="fixed inset-0 z-[80] flex flex-col bg-[#0c0c0e]"
      style={{ height: '100dvh' }}
      role="dialog"
      aria-modal="true"
      aria-label="Checkout"
    >
      <div
        className="flex items-center justify-between gap-2 px-3 pb-3 border-b border-white/[0.08] bg-[#0c0c0e] shrink-0"
        style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 12px)' }}
      >
        <button
          type="button"
          onClick={closeViaHistory}
          aria-label="Back"
          className="shrink-0 flex items-center gap-1 min-h-[44px] min-w-[44px] px-3 rounded-full border border-white/[0.12] bg-[#16161a] text-[#d8ba7f] hover:text-[#f5e3b3] cursor-pointer text-sm font-sans font-medium"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>
        <div className="min-w-0 text-center">
          <p className="text-sm font-sans font-semibold text-[#f5f2ec] truncate">{planLabel || 'Checkout'}</p>
        </div>
        <button
          type="button"
          onClick={closeViaHistory}
          aria-label="Close checkout"
          className="shrink-0 flex items-center justify-center w-11 h-11 rounded-full border border-white/[0.12] bg-[#16161a] text-[#a8a398] hover:text-[#f5f2ec] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div
        ref={contentRef}
        className="flex-1 overflow-y-auto overscroll-contain relative"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div ref={mountRef} className="min-h-[420px] w-full max-w-full overflow-x-hidden" />
        {!ready && !loadFailed && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-[#a8a398] pointer-events-none">
            <Loader2 className="w-6 h-6 animate-spin text-[#c5a059]" />
            {stillLoading ? (
              <>
                <p className="text-xs font-sans">Still loading…</p>
                <button
                  type="button"
                  onClick={retry}
                  className="pointer-events-auto min-h-[44px] px-4 rounded-lg bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-xs font-sans font-semibold cursor-pointer"
                >
                  Try again
                </button>
              </>
            ) : (
              <p className="text-xs font-sans">Loading secure checkout…</p>
            )}
          </div>
        )}
        {loadFailed && !overlay && (
          <div className="flex flex-col items-center justify-center gap-3 py-16 px-6 text-center">
            <p className="text-sm text-[#a8a398]">The checkout couldn't load. Please try again.</p>
          </div>
        )}
        {overlay}
      </div>
    </div>
  );

  return createPortal(sheet, document.body);
};
