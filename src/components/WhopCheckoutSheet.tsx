import React, { useEffect, useRef, useState } from 'react';
import { X, Loader2 } from 'lucide-react';
import { PROMO_CODE, PROMO_END } from '../lib/promo';

interface WhopCheckoutSheetProps {
  /** Existing Whop checkout configuration (ch_…), created server-side by create-checkout. */
  checkoutConfigurationId: string;
  /** Hosted-checkout URL used only if the embed fails to load (old redirect flow). */
  fallbackUrl: string;
  planLabel?: string;
  onClose: () => void;
  /** Fires when Whop reports completion. Fulfillment must come from webhooks, never this callback. */
  onComplete: () => void;
  onLoadingChange?: (loading: boolean) => void;
  /** Fires when the embed fails and the hosted redirect fallback is used. */
  onFallbackRedirect?: () => void;
}

const WHOP_ELEMENTS_SCRIPT = 'https://cdn.whop.com/elements/amber/elements.js';
const WHOP_SCRIPT_ID = 'whop-elements-script';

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
 * Embedded Whop checkout sheet (vanilla Elements loader). The Whop script is injected lazily
 * only when this sheet mounts — nothing Whop-related loads at app start or in the player.
 * The checkout session credential never leaves Whop's element; credits/plans still come only
 * from the existing webhooks (see PricingScreen polling). Unmount destroys the handle.
 */
export const WhopCheckoutSheet: React.FC<WhopCheckoutSheetProps> = ({
  checkoutConfigurationId,
  fallbackUrl,
  planLabel,
  onClose,
  onComplete,
  onLoadingChange,
  onFallbackRedirect,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<any>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const fellBackRef = useRef(false);
  const readyRef = useRef(false);

  const fallback = () => {
    if (fellBackRef.current) return;
    fellBackRef.current = true;
    onFallbackRedirect?.();
    try { window.open(fallbackUrl, '_blank', 'noopener,noreferrer'); } catch {}
    onClose();
  };

  useEffect(() => {
    let alive = true;
    let created: any = null;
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
            if (!loading) readyRef.current = true;
            onLoadingChange?.(loading);
          },
        });
        created = checkout;
        handleRef.current = checkout;
        const element = checkout.create('checkout', {
          onError: () => fallback(),
        });
        element.mount(mountRef.current);
      } catch (err) {
        console.warn('[WhopCheckoutSheet] embed failed, falling back to redirect:', err);
        if (alive) { setLoadFailed(true); fallback(); }
      }
    })();
    const readyTimer = setTimeout(() => { if (alive && !readyRef.current) fallback(); }, 15000);
    return () => {
      alive = false;
      clearTimeout(readyTimer);
      try { created?.destroy?.(); } catch {}
      handleRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkoutConfigurationId]);

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-[#0c0c0e]" role="dialog" aria-modal="true" aria-label="Checkout">
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08] bg-[#0c0c0e] shrink-0">
        <div className="min-w-0">
          <p className="text-sm font-sans font-semibold text-[#f5f2ec] truncate">Secure checkout</p>
          {planLabel && <p className="text-[11px] text-[#858076] truncate">{planLabel}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close checkout"
          className="shrink-0 flex items-center justify-center w-10 h-10 rounded-full border border-white/[0.12] bg-[#16161a] text-[#a8a398] hover:text-[#f5f2ec] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain">
        <div ref={mountRef} className="min-h-[420px]" />
        {!loadFailed && (
          <div className="flex items-center justify-center gap-2 py-4 text-[#a8a398]">
            <Loader2 className="w-4 h-4 animate-spin text-[#c5a059]" />
            <p className="text-xs font-sans">Loading secure checkout…</p>
          </div>
        )}
        {loadFailed && (
          <div className="flex flex-col items-center justify-center gap-3 py-16 px-6 text-center">
            <p className="text-sm text-[#a8a398]">The embedded checkout couldn't load. Opening the secure checkout page instead…</p>
          </div>
        )}
      </div>
    </div>
  );
};
