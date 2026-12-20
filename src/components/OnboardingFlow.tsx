import React, { useEffect, useState } from 'react';
import { Music, Piano, Library, Check } from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { BRAND } from '../config/brand';

export interface OnboardingFlowProps {
  isOpen?: boolean;
  onClose?: () => void;
  user?: User | null;
  /** Opens pricing/checkout for the free-trial subscription. */
  onStartTrial?: () => void;
  /** Exact lowest plan price label (e.g. "$9.00/month") for disclosure. */
  trialPriceLabel?: string;
}

export const OnboardingFlow: React.FC<OnboardingFlowProps> = ({
  isOpen = true,
  onClose,
  user,
  onStartTrial,
  trialPriceLabel,
}) => {
  const [isDismissed, setIsDismissed] = useState(false);
  const [fetchedPriceLabel, setFetchedPriceLabel] = useState<string | undefined>(undefined);

  // Resolve the exact from-price for disclosure when the parent hasn't supplied it.
  useEffect(() => {
    if (trialPriceLabel || fetchedPriceLabel) return;
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase
          .from('billing_plans')
          .select('price_cents')
          .eq('active', true);
        if (!cancelled && !error && Array.isArray(data) && data.length > 0) {
          const minCents = Math.min(...data.map((r: any) => r.price_cents).filter((v: any) => typeof v === 'number'));
          if (Number.isFinite(minCents)) {
            setFetchedPriceLabel(`$${(minCents / 100).toFixed(2)}/month`);
          }
        }
      } catch (_) {}
    })();
    return () => { cancelled = true; };
  }, [trialPriceLabel, fetchedPriceLabel]);

  const resolvedPriceLabel = trialPriceLabel || fetchedPriceLabel;

  if (!isOpen || isDismissed) {
    return null;
  }

  const markDone = (userId?: string) => {
    if (userId) {
      try {
        localStorage.setItem(`aura_onboarding_done_${userId}`, '1');
      } catch (_) {}
    }

    (async () => {
      try {
        const { error } = await supabase.auth.updateUser({
          data: { onboarding_done: true },
        });
        if (error) {
          throw error;
        }
      } catch (_) {
        if (userId) {
          try {
            localStorage.setItem(`aura_onboarding_done_${userId}`, '1');
          } catch (_) {}
        }
      }
    })();
  };

  const handleGetStarted = () => {
    markDone(user?.id);
    setIsDismissed(true);
    onClose?.();
  };

  const handleStartTrial = () => {
    markDone(user?.id);
    setIsDismissed(true);
    if (onStartTrial) {
      onStartTrial();
    } else {
      onClose?.();
    }
  };

  const trialOfferLines = [
    '3 days free',
    '7 song transcriptions included',
    'Up to 1 minute per song',
    'Card required. No charge today.',
  ];

  const highlights = [
    {
      icon: <Music className="w-5 h-5 text-[#c5a059] shrink-0" />,
      title: 'Turn any song into MIDI',
      text: `Upload a recording and ${BRAND.appName} detects every note into a playable score.`,
    },
    {
      icon: <Piano className="w-5 h-5 text-[#c5a059] shrink-0" />,
      title: 'Play it in the Studio',
      text: 'Watch the notes fall onto the keys. Slow it down, change the key, and practice along.',
    },
    {
      icon: <Library className="w-5 h-5 text-[#c5a059] shrink-0" />,
      title: 'Keep every MIDI',
      text: 'Your transcriptions stay saved in your account so you can open or export them anytime.',
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Welcome to ${BRAND.appName}`}
      className="fixed inset-0 z-[60] bg-[#09090b] flex flex-col justify-between p-6 sm:p-8 md:p-12 overflow-y-auto animate-fadeIn motion-reduce:animate-none"
    >
      {/* Top Brand Header */}
      <div className="w-full max-w-xl mx-auto flex items-center justify-center sm:justify-start">
        <span className="font-editorial text-lg tracking-wide text-[#f5f2ec] font-normal italic select-none">
          {BRAND.appName}
        </span>
      </div>

      {/* Main Welcome Content */}
      <div className="w-full max-w-xl mx-auto my-auto py-8 flex flex-col items-center text-center">
        <div className="w-16 h-16 rounded-2xl bg-[#c5a059]/10 border border-[#c5a059]/20 flex items-center justify-center mb-6 shadow-[0_0_30px_rgba(197,160,89,0.12)]">
          <Piano className="w-8 h-8 text-[#c5a059]" />
        </div>

        <h2 className="font-editorial text-2xl sm:text-3xl text-[#f5f2ec] font-normal tracking-wide mb-3">
          Bring your music to life.
        </h2>

        <p className="font-sans text-sm sm:text-base text-[#c9c4b9] leading-relaxed max-w-md mb-6">
          Turn your favorite songs into notes and chords. Learn, explore and play music with {BRAND.appName}.
        </p>

        <div className="w-full max-w-md flex flex-col gap-1.5 text-left mb-6 rounded-xl bg-[#c5a059]/10 border border-[#c5a059]/25 p-4">
          {trialOfferLines.map((line) => (
            <div key={line} className="flex items-center gap-2.5 text-sm text-[#f5f2ec]">
              <Check className="w-4 h-4 text-[#c5a059] shrink-0" />
              <span>{line}</span>
            </div>
          ))}
        </div>

        <div className="w-full max-w-md flex flex-col gap-3 text-left">
          {highlights.map((item) => (
            <div
              key={item.title}
              className="flex items-start gap-3.5 p-3.5 rounded-xl bg-[#111114] border border-white/[0.06]"
            >
              <div className="w-9 h-9 rounded-lg bg-[#c5a059]/10 border border-[#c5a059]/20 flex items-center justify-center shrink-0">
                {item.icon}
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="font-sans text-sm font-medium text-[#f5f2ec]">
                  {item.title}
                </span>
                <span className="font-sans text-xs text-[#a8a398] leading-relaxed">
                  {item.text}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Primary trial CTA + disclosure + secondary skip */}
      <div className="w-full max-w-xs mx-auto flex flex-col items-center pb-2">
        <button
          type="button"
          onClick={handleStartTrial}
          className="min-h-[44px] w-full px-6 py-3 bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] font-sans font-semibold text-sm rounded-md shadow cursor-pointer transition-all flex items-center justify-center active:scale-[0.98]"
        >
          Start my free trial
        </button>
        <p className="font-sans text-[11px] text-[#a8a398] leading-relaxed text-center mt-3">
          {resolvedPriceLabel
            ? `Your subscription will automatically renew at ${resolvedPriceLabel} after your 3-day free trial unless you cancel before then. No charge today.`
            : 'Your subscription will automatically begin at your selected plan’s regular price after your 3-day free trial unless you cancel before then. The exact price is shown before checkout. No charge today.'}
        </p>
        <button
          type="button"
          onClick={handleGetStarted}
          className="mt-2 text-[12px] font-sans text-[#787369] hover:text-[#a8a398] cursor-pointer min-h-[36px]"
        >
          Continue without trial
        </button>
      </div>
    </div>
  );
};
