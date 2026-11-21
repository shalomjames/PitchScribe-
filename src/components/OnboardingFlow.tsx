import React, { useState } from 'react';
import { Music, Piano, Library } from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { BRAND } from '../config/brand';

export interface OnboardingFlowProps {
  isOpen?: boolean;
  onClose?: () => void;
  user?: User | null;
}

export const OnboardingFlow: React.FC<OnboardingFlowProps> = ({
  isOpen = true,
  onClose,
  user,
}) => {
  const [isDismissed, setIsDismissed] = useState(false);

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
          Welcome to {BRAND.appName}
        </h2>

        <p className="font-sans text-sm sm:text-base text-[#c9c4b9] leading-relaxed max-w-md mb-8">
          Turn your music into playable piano notes and explore the studio at your own pace.
        </p>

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

      {/* Single Call to Action */}
      <div className="w-full max-w-xs mx-auto flex flex-col items-center pb-2">
        <button
          type="button"
          onClick={handleGetStarted}
          className="min-h-[44px] w-full px-6 py-3 bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] font-sans font-semibold text-sm rounded-md shadow cursor-pointer transition-all flex items-center justify-center active:scale-[0.98]"
        >
          Get Started for Free
        </button>
      </div>
    </div>
  );
};
