import React, { useRef, useState, useEffect, useCallback } from 'react';
import { useReducedMotion } from 'framer-motion';
import {
  Music,
  Gauge,
  ArrowUpDown,
  Layers,
  Library,
  Play,
  RotateCcw,
  ChevronDown,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { BRAND } from '../config/brand';
import { FadeIn } from './landing/FadeIn';
import { Magnet } from './landing/Magnet';
import { GoldButton } from './landing/GoldButton';
import { AnimatedText } from './landing/AnimatedText';
import { LegalScreen, LegalDocSlug } from './LegalScreen';

export interface LandingPageProps {
  onSignUp: () => void;
  onLogIn: () => void;
}

interface BillingPlanItem {
  tier: string;
  name: string;
  price_cents: number;
  monthly_credits: number;
  max_clip_seconds?: number | null;
  sort_order: number;
}

const ROW_1_TILES = [
  { title: 'Falling notes', icon: Music },
  { title: 'Slow it down', icon: Gauge },
  { title: 'Change the key', icon: ArrowUpDown },
  { title: 'Isolate the parts', icon: Layers },
  { title: 'Your song library', icon: Library },
  { title: 'Play along', icon: Play },
];

const ROW_2_TILES = [
  { title: 'Pop', icon: Music },
  { title: 'Gospel', icon: Music },
  { title: 'Jazz', icon: Music },
  { title: 'R&B', icon: Music },
  { title: 'Afrobeats', icon: Music },
  { title: 'Classical', icon: Music },
  { title: 'Worship', icon: Music },
  { title: 'Film scores', icon: Music },
];

const HOW_IT_WORKS_ITEMS = [
  {
    num: '01',
    name: 'Upload the song',
    desc: 'Drop in any recording from your phone or computer. A few moments later it is ready to play.',
  },
  {
    num: '02',
    name: 'Watch the notes fall',
    desc: 'Every note lands on a keyboard exactly when it should be played, so you always know what comes next.',
  },
  {
    num: '03',
    name: 'Slow it down',
    desc: 'Practice at any speed without changing the pitch. Start at a crawl and build up.',
  },
  {
    num: '04',
    name: 'Change the key',
    desc: 'Move the song to a key that fits your voice or your hands.',
  },
  {
    num: '05',
    name: 'Isolate the parts',
    desc: 'Mute the drums, keep the chords. Turn any instrument on or off until you hear only what you need.',
  },
];

// 14 falling notes for the hero animation
interface HeroNoteDef {
  id: number;
  leftPercent: number;
  widthPx: number;
  heightPx: number;
  delaySec: number;
  targetKeyType: 'white' | 'black';
  targetKeyIndex: number;
  isStaticPreview?: boolean;
}

const HERO_NOTES: HeroNoteDef[] = [
  { id: 1, leftPercent: 3.57, widthPx: 14, heightPx: 44, delaySec: -0.6, targetKeyType: 'white', targetKeyIndex: 0, isStaticPreview: true },
  { id: 2, leftPercent: 17.85, widthPx: 14, heightPx: 56, delaySec: -1.8, targetKeyType: 'white', targetKeyIndex: 2, isStaticPreview: true },
  { id: 3, leftPercent: 32.14, widthPx: 14, heightPx: 38, delaySec: -3.1, targetKeyType: 'white', targetKeyIndex: 4 },
  { id: 4, leftPercent: 39.28, widthPx: 14, heightPx: 62, delaySec: -4.4, targetKeyType: 'white', targetKeyIndex: 5 },
  { id: 5, leftPercent: 53.57, widthPx: 14, heightPx: 40, delaySec: -5.7, targetKeyType: 'white', targetKeyIndex: 7, isStaticPreview: true },
  { id: 6, leftPercent: 60.71, widthPx: 14, heightPx: 52, delaySec: -6.9, targetKeyType: 'white', targetKeyIndex: 8 },
  { id: 7, leftPercent: 75.00, widthPx: 14, heightPx: 42, delaySec: -8.2, targetKeyType: 'white', targetKeyIndex: 10 },
  { id: 8, leftPercent: 82.14, widthPx: 14, heightPx: 66, delaySec: -9.5, targetKeyType: 'white', targetKeyIndex: 11 },
  { id: 9, leftPercent: 96.42, widthPx: 14, heightPx: 46, delaySec: -10.8, targetKeyType: 'white', targetKeyIndex: 13 },
  { id: 10, leftPercent: 14.28, widthPx: 10, heightPx: 48, delaySec: -2.3, targetKeyType: 'black', targetKeyIndex: 1 },
  { id: 11, leftPercent: 28.57, widthPx: 10, heightPx: 36, delaySec: -5.0, targetKeyType: 'black', targetKeyIndex: 2 },
  { id: 12, leftPercent: 42.85, widthPx: 10, heightPx: 54, delaySec: -7.5, targetKeyType: 'black', targetKeyIndex: 4 },
  { id: 13, leftPercent: 57.14, widthPx: 10, heightPx: 44, delaySec: -10.1, targetKeyType: 'black', targetKeyIndex: 5 },
  { id: 14, leftPercent: 85.71, widthPx: 10, heightPx: 58, delaySec: -11.3, targetKeyType: 'black', targetKeyIndex: 8 },
];

const FAQ_ITEMS = [
  {
    q: 'Do I need to read sheet music?',
    a: 'No. You follow the notes falling onto a keyboard.',
  },
  {
    q: 'Which songs work best?',
    a: 'Clear recordings with the instruments up front. Busy or noisy mixes can contain mistakes, so treat the result as a strong starting point.',
  },
  {
    q: 'Do you keep my audio?',
    a: 'No. We keep only the finished MIDI file in your library, not the original recording.',
  },
  {
    q: 'Can I use any song?',
    a: 'Upload only music you own or have permission to use.',
  },
  {
    q: 'What is a credit?',
    a: '2 credits = 1 second of audio. Each plan also has a maximum length per song, shown on its card.',
  },
  {
    q: 'Can I cancel?',
    a: 'Any time, from the menu. You keep your plan until the end of the period you paid for.',
  },
  {
    q: 'Does it work on my phone?',
    a: 'Yes. It is built for phones first.',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({ onSignUp, onLogIn }) => {
  const heroRef = useRef<HTMLElement>(null);
  const footerRef = useRef<HTMLElement>(null);
  const marqueeRef = useRef<HTMLDivElement>(null);
  const shouldReduceMotion = useReducedMotion();

  // Mobile sticky bottom CTA state
  const [showMobileCta, setShowMobileCta] = useState(false);

  // Pricing State
  const [plans, setPlans] = useState<BillingPlanItem[]>([]);
  const [isPlansLoading, setIsPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState<string | null>(null);

  // Legal Modal
  const [legalSlug, setLegalSlug] = useState<LegalDocSlug | null>(null);

  // Fetch Pricing Plans
  const fetchPlans = useCallback(async () => {
    setIsPlansLoading(true);
    setPlansError(null);
    try {
      const { data, error } = await supabase
        .from('billing_plans')
        .select('tier, name, price_cents, monthly_credits, max_clip_seconds, sort_order')
        .eq('active', true)
        .order('sort_order');

      if (error) throw error;
      setPlans(data || []);
    } catch {
      setPlansError('Plans are unavailable right now.');
    } finally {
      setIsPlansLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPlans();
  }, [fetchPlans]);

  // Mobile CTA IntersectionObserver: show after hero, hide when footer visible
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let isHeroPast = false;
    let isFooterVisible = false;

    const updateCtaVisibility = () => {
      setShowMobileCta(isHeroPast && !isFooterVisible);
    };

    const heroObserver = new IntersectionObserver(
      ([entry]) => {
        isHeroPast = !entry.isIntersecting && entry.boundingClientRect.top < 0;
        updateCtaVisibility();
      },
      { threshold: 0 }
    );

    const footerObserver = new IntersectionObserver(
      ([entry]) => {
        isFooterVisible = entry.isIntersecting;
        updateCtaVisibility();
      },
      { threshold: 0 }
    );

    if (heroRef.current) heroObserver.observe(heroRef.current);
    if (footerRef.current) footerObserver.observe(footerRef.current);

    return () => {
      heroObserver.disconnect();
      footerObserver.disconnect();
    };
  }, []);

  const formatPrice = (priceCents: number) => {
    const dollars = priceCents / 100;
    const priceStr = dollars % 1 === 0 ? `$${dollars}` : `$${dollars.toFixed(2)}`;
    return `${priceStr}/month`;
  };

  const formatDuration = (seconds?: number | null): string => {
    if (!seconds || seconds <= 0) return '';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const handleNavScroll = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Marquee triplets
  const row1Triple = [...ROW_1_TILES, ...ROW_1_TILES, ...ROW_1_TILES];
  const row2Triple = [...ROW_2_TILES, ...ROW_2_TILES, ...ROW_2_TILES];

  // 14 white keys indices (0..13)
  const whiteKeyIndices = Array.from({ length: 14 }, (_, i) => i);
  // 10 black key offsets
  const blackKeyXs = [
    16, 40, 88, 112, 136, // Octave 1
    184, 208, 256, 280, 304, // Octave 2
  ];

  const currentYear = new Date().getFullYear();

  return (
    <div
      className="bg-[#0C0C0C] text-[#D7E2EA] overflow-x-clip min-h-screen selection:bg-[#c5a059]/20 selection:text-[#f4f0e6]"
      style={{ fontFamily: "'Kanit', sans-serif" }}
    >
      {/* 1. HERO SECTION */}
      <section
        ref={heroRef}
        className="h-[100svh] flex flex-col justify-start overflow-x-clip relative px-6 md:px-10"
      >
        {/* Navbar */}
        <FadeIn delay={0} y={-20} className="w-full z-20">
          <nav className="flex items-center justify-between uppercase tracking-wider text-[#D7E2EA] text-sm md:text-lg lg:text-[1.4rem] pt-6 md:pt-8">
            <button
              type="button"
              onClick={() => handleNavScroll('how-it-works')}
              className="min-h-[44px] px-2 py-2 hover:opacity-70 transition-opacity cursor-pointer focus:outline-none"
            >
              How it works
            </button>
            <button
              type="button"
              onClick={() => handleNavScroll('who-its-for')}
              className="min-h-[44px] px-2 py-2 hover:opacity-70 transition-opacity cursor-pointer focus:outline-none"
            >
              Who it's for
            </button>
            <button
              type="button"
              onClick={() => handleNavScroll('pricing')}
              className="min-h-[44px] px-2 py-2 hover:opacity-70 transition-opacity cursor-pointer focus:outline-none"
            >
              Pricing
            </button>
            <button
              type="button"
              onClick={() => handleNavScroll('faq')}
              className="min-h-[44px] px-2 py-2 hover:opacity-70 transition-opacity cursor-pointer focus:outline-none"
            >
              FAQ
            </button>
            <button
              type="button"
              onClick={onLogIn}
              className="min-h-[44px] px-2 py-2 hover:opacity-70 transition-opacity cursor-pointer focus:outline-none"
            >
              Log in
            </button>
          </nav>
        </FadeIn>

        {/* Hero Heading directly below navbar */}
        <div className="relative z-20 flex flex-col items-center justify-center mt-1 sm:mt-2 select-none pointer-events-none w-full">
          <FadeIn delay={0.15} y={40} className="w-full flex justify-center">
            <h1 className="hero-heading font-black uppercase tracking-tight leading-none whitespace-nowrap w-full text-center text-[12.5vw] sm:text-[13vw] md:text-[13vw] lg:text-[12.8vw] xl:text-[12.5vw] 2xl:text-[12vw] px-2">
              {BRAND.appName}
            </h1>
          </FadeIn>
        </div>

        {/* Center Visual: Pure CSS/SVG Hero Animation (14 falling notes + 12s loop) */}
        <div className="absolute left-1/2 -translate-x-1/2 z-10 w-[280px] sm:w-[360px] md:w-[440px] lg:w-[520px] top-1/2 -translate-y-1/2 sm:top-auto sm:translate-y-0 sm:bottom-0 pointer-events-none sm:pointer-events-auto hero-panel-responsive">
          <Magnet padding={150} strength={3}>
            <FadeIn delay={0.6} y={30}>
              <div className="w-full h-[320px] sm:h-[400px] md:h-[460px] lg:h-[520px] rounded-t-3xl sm:rounded-t-[32px] rounded-b-2xl bg-[#111114] border border-[rgba(215,226,234,0.12)] shadow-[0_24px_60px_rgba(0,0,0,0.85)] flex flex-col justify-end p-3 sm:p-5 relative overflow-hidden backdrop-blur-md">
                {/* Subtle studio glow */}
                <div className="absolute top-8 left-1/2 -translate-x-1/2 w-48 h-48 bg-[#c5a059]/10 rounded-full blur-3xl pointer-events-none" />

                {/* Upper Falling Notes Container (height 100% above keyboard) */}
                <div className="absolute inset-x-3 sm:inset-x-5 top-0 bottom-[84px] overflow-hidden pointer-events-none">
                  {HERO_NOTES.map((note) => {
                    const animationStyle: React.CSSProperties = shouldReduceMotion
                      ? {
                          transform: note.isStaticPreview ? 'translateY(0)' : 'translateY(-120%)',
                          opacity: note.isStaticPreview ? 1 : 0,
                        }
                      : {
                          animation: 'heroNoteFall 12s linear infinite',
                          animationDelay: `${note.delaySec}s`,
                          willChange: 'transform, opacity',
                        };

                    return (
                      <div
                        key={note.id}
                        style={{
                          position: 'absolute',
                          top: 0,
                          bottom: 0,
                          left: `${note.leftPercent}%`,
                          width: `${note.widthPx}px`,
                          transform: 'translateX(-50%)',
                          ...animationStyle,
                        }}
                      >
                        <div
                          style={{
                            position: 'absolute',
                            bottom: 0,
                            width: '100%',
                            height: `${note.heightPx}px`,
                            borderRadius: '9999px',
                            background: 'linear-gradient(180deg, #e8d49a 0%, #c5a059 100%)',
                            boxShadow: '0 0 12px rgba(197, 160, 89, 0.55)',
                          }}
                        />
                      </div>
                    );
                  })}
                </div>

                {/* 2-Octave Keyboard SVG at the bottom with matching key light overlays */}
                <div className="w-full pt-4 relative z-10">
                  <svg
                    viewBox="0 0 336 84"
                    className="w-full h-auto drop-shadow-lg"
                    xmlns="http://www.w3.org/2000/svg"
                    aria-label="2-octave piano keyboard"
                    role="img"
                  >
                    {/* White keys base */}
                    {whiteKeyIndices.map((idx) => (
                      <rect
                        key={`wk-${idx}`}
                        x={idx * 24 + 0.5}
                        y={2}
                        width={23}
                        height={80}
                        rx={2.5}
                        fill="#EDE8DF"
                        stroke="#0C0C0C"
                        strokeWidth="1.2"
                      />
                    ))}

                    {/* White keys gold lighting overlays (tied to notes delay) */}
                    {whiteKeyIndices.map((idx) => {
                      const matchedNote = HERO_NOTES.find(
                        (n) => n.targetKeyType === 'white' && n.targetKeyIndex === idx
                      );
                      const isLitInStillFrame = Boolean(shouldReduceMotion && matchedNote?.isStaticPreview);

                      return (
                        <rect
                          key={`wk-light-${idx}`}
                          x={idx * 24 + 0.5}
                          y={2}
                          width={23}
                          height={80}
                          rx={2.5}
                          fill="#c5a059"
                          fillOpacity={isLitInStillFrame ? 0.75 : 0.8}
                          style={
                            shouldReduceMotion
                              ? { opacity: isLitInStillFrame ? 1 : 0 }
                              : matchedNote
                              ? {
                                  animation: 'heroKeyLight 12s linear infinite',
                                  animationDelay: `${matchedNote.delaySec}s`,
                                  willChange: 'opacity',
                                }
                              : { opacity: 0 }
                          }
                          pointerEvents="none"
                        />
                      );
                    })}

                    {/* Black keys base */}
                    {blackKeyXs.map((x, idx) => (
                      <rect
                        key={`bk-${idx}`}
                        x={x}
                        y={2}
                        width={14}
                        height={50}
                        rx={2}
                        fill="#16161A"
                        stroke="#0C0C0C"
                        strokeWidth="1.2"
                      />
                    ))}

                    {/* Black keys gold lighting overlays */}
                    {blackKeyXs.map((x, idx) => {
                      const matchedNote = HERO_NOTES.find(
                        (n) => n.targetKeyType === 'black' && n.targetKeyIndex === idx
                      );

                      return (
                        <rect
                          key={`bk-light-${idx}`}
                          x={x}
                          y={2}
                          width={14}
                          height={50}
                          rx={2}
                          fill="#e8d49a"
                          fillOpacity={0.9}
                          style={
                            shouldReduceMotion
                              ? { opacity: 0 }
                              : matchedNote
                              ? {
                                  animation: 'heroKeyLight 12s linear infinite',
                                  animationDelay: `${matchedNote.delaySec}s`,
                                  willChange: 'opacity',
                                }
                              : { opacity: 0 }
                          }
                          pointerEvents="none"
                        />
                      );
                    })}
                  </svg>
                </div>
              </div>
            </FadeIn>
          </Magnet>
        </div>

        {/* Bottom Bar */}
        <div className="flex justify-between items-end pb-7 sm:pb-8 md:pb-10 relative z-20 w-full mt-auto">
          <FadeIn delay={0.35} y={20}>
            <p
              className="text-[#D7E2EA] font-light uppercase tracking-wide leading-snug max-w-[160px] sm:max-w-[220px] md:max-w-[260px]"
              style={{ fontSize: 'clamp(0.75rem, 1.4vw, 1.5rem)' }}
            >
              Hear a song you love. See every note. Play it tonight.
            </p>
          </FadeIn>

          <FadeIn delay={0.5} y={20}>
            <GoldButton onClick={onSignUp}>Start learning</GoldButton>
          </FadeIn>
        </div>
      </section>

      {/* 2. NEWS-BAR TICKER SECTION */}
      <section
        className="bg-[#0C0C0C] border-y border-white/10 overflow-hidden relative select-none py-0"
        style={{
          maskImage: 'linear-gradient(to right, transparent, black 8%, black 92%, transparent)',
          WebkitMaskImage: 'linear-gradient(to right, transparent, black 8%, black 92%, transparent)',
        }}
        aria-label="Features and genres ticker"
      >
        {/* Row 1: Features (Continuous CSS scroll forward) */}
        <div className="h-[52px] sm:h-[56px] border-b border-white/10 flex items-center overflow-hidden">
          <div className="flex shrink-0 ticker-track-forward">
            {row1Triple.map((tile, i) => {
              const Icon = tile.icon;
              return (
                <div key={`t1-${i}`} className="inline-flex items-center gap-3 px-6 shrink-0">
                  <Icon className="w-4 h-4 text-[#c5a059] shrink-0" />
                  <span className="text-sm sm:text-base uppercase font-medium tracking-[0.2em] text-[#D7E2EA] whitespace-nowrap">
                    {tile.title}
                  </span>
                  <span className="w-1.5 h-1.5 rotate-45 bg-[#c5a059] shrink-0 opacity-80 ml-3" aria-hidden="true" />
                </div>
              );
            })}
          </div>
        </div>

        {/* Row 2: Genres (Continuous CSS scroll reverse, 60% text opacity) */}
        <div className="h-[52px] sm:h-[56px] flex items-center overflow-hidden">
          <div className="flex shrink-0 ticker-track-reverse">
            {row2Triple.map((tile, i) => {
              const Icon = tile.icon;
              return (
                <div key={`t2-${i}`} className="inline-flex items-center gap-3 px-6 shrink-0">
                  <Icon className="w-4 h-4 text-[#c5a059] shrink-0 opacity-80" />
                  <span className="text-sm sm:text-base uppercase font-medium tracking-[0.2em] text-[#D7E2EA] opacity-60 whitespace-nowrap">
                    {tile.title}
                  </span>
                  <span className="w-1.5 h-1.5 rotate-45 bg-[#c5a059] shrink-0 opacity-60 ml-3" aria-hidden="true" />
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* PROBLEM SECTION */}
      <section className="min-h-screen relative z-10 flex flex-col items-center justify-center px-5 sm:px-8 md:px-10 py-20 sm:py-28 text-center overflow-hidden">
        {/* Decorative corner shape 1: Eighth Note (top-left) */}
        <div className="absolute top-[4%] left-[2%] sm:left-[5%] md:left-[8%] w-[100px] sm:w-[140px] md:w-[200px] pointer-events-none z-0">
          <FadeIn x={-80} delay={0.1} duration={0.9}>
            <svg viewBox="0 0 100 120" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-auto opacity-35" aria-hidden="true">
              <path d="M40 90 A18 14 30 1 1 24 74 A18 14 30 1 1 40 90 Z" stroke="#c5a059" strokeWidth="2.5" fill="none" />
              <path d="M38 78 L38 22 C55 22 75 14 82 4 C80 25 72 45 40 45" stroke="#BBCCD7" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
              <circle cx="30" cy="80" r="3" fill="#c5a059" />
            </svg>
          </FadeIn>
        </div>

        {/* Decorative corner shape 2: Small Keyboard (top-right) */}
        <div className="absolute top-[4%] right-[2%] sm:right-[5%] md:right-[8%] w-[100px] sm:w-[140px] md:w-[200px] pointer-events-none z-0">
          <FadeIn x={80} delay={0.15} duration={0.9}>
            <svg viewBox="0 0 120 70" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-auto opacity-35" aria-hidden="true">
              <rect x="5" y="5" width="110" height="60" rx="6" stroke="#BBCCD7" strokeWidth="2" />
              <line x1="25" y1="5" x2="25" y2="65" stroke="#BBCCD7" strokeWidth="1.5" />
              <line x1="45" y1="5" x2="45" y2="65" stroke="#BBCCD7" strokeWidth="1.5" />
              <line x1="65" y1="5" x2="65" y2="65" stroke="#BBCCD7" strokeWidth="1.5" />
              <line x1="85" y1="5" x2="85" y2="65" stroke="#BBCCD7" strokeWidth="1.5" />
              <line x1="105" y1="5" x2="105" y2="65" stroke="#BBCCD7" strokeWidth="1.5" />
              <rect x="18" y="5" width="14" height="36" rx="2" fill="#c5a059" fillOpacity="0.8" stroke="#0C0C0C" strokeWidth="1" />
              <rect x="58" y="5" width="14" height="36" rx="2" fill="#c5a059" fillOpacity="0.8" stroke="#0C0C0C" strokeWidth="1" />
              <rect x="78" y="5" width="14" height="36" rx="2" fill="#c5a059" fillOpacity="0.8" stroke="#0C0C0C" strokeWidth="1" />
            </svg>
          </FadeIn>
        </div>

        {/* Decorative corner shape 3: Treble Clef (bottom-left) */}
        <div className="absolute bottom-[8%] left-[2%] sm:left-[5%] md:left-[8%] w-[100px] sm:w-[140px] md:w-[200px] pointer-events-none z-0 hidden sm:block">
          <FadeIn x={-80} delay={0.25} duration={0.9}>
            <svg viewBox="0 0 100 160" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-auto opacity-30" aria-hidden="true">
              <path
                d="M52 145 C48 152 40 152 38 144 C36 136 44 130 50 134 C54 136 53 144 50 144 L50 20 C50 10 62 10 64 22 C66 42 32 60 32 88 C32 110 56 122 68 106 C80 88 64 68 46 68 C34 68 28 80 34 94 C42 108 64 104 66 84 C68 62 48 50 50 24"
                stroke="#c5a059"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <line x1="10" y1="55" x2="90" y2="55" stroke="#BBCCD7" strokeWidth="1" strokeDasharray="3 3" opacity="0.6" />
              <line x1="10" y1="75" x2="90" y2="75" stroke="#BBCCD7" strokeWidth="1" strokeDasharray="3 3" opacity="0.6" />
              <line x1="10" y1="95" x2="90" y2="95" stroke="#BBCCD7" strokeWidth="1" strokeDasharray="3 3" opacity="0.6" />
            </svg>
          </FadeIn>
        </div>

        {/* Decorative corner shape 4: Waveform (bottom-right) */}
        <div className="absolute bottom-[8%] right-[2%] sm:right-[5%] md:right-[8%] w-[100px] sm:w-[140px] md:w-[200px] pointer-events-none z-0 hidden sm:block">
          <FadeIn x={80} delay={0.3} duration={0.9}>
            <svg viewBox="0 0 140 70" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-auto opacity-30" aria-hidden="true">
              <path
                d="M5 35 Q15 5 25 35 T45 35 T65 5 T85 65 T105 35 T125 15 T135 35"
                stroke="#BBCCD7"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M5 35 Q15 20 25 35 T45 50 T65 20 T85 50 T105 35 T125 25 T135 35"
                stroke="#c5a059"
                strokeWidth="2"
                strokeLinecap="round"
                opacity="0.8"
              />
              <circle cx="85" cy="65" r="3" fill="#c5a059" />
            </svg>
          </FadeIn>
        </div>

        {/* Central Content */}
        <div className="relative z-10 max-w-3xl mx-auto flex flex-col items-center">
          <FadeIn y={30} delay={0.1}>
            <h2
              className="hero-heading font-black uppercase tracking-tight leading-none text-center"
              style={{ fontSize: 'clamp(2.75rem, 8vw, 120px)' }}
            >
              The song is in your head.
            </h2>
          </FadeIn>

          <div className="h-10 sm:h-14 md:h-16" aria-hidden="true" />

          <AnimatedText
            text={`You hear a song you love and you want to play it. But there is no sheet music. The chords fly by too fast to catch by ear. The tutorial plays it in the wrong key. ${BRAND.appName} listens for you, shows every note on a keyboard and lets you slow it down until it clicks.`}
            className="text-[#D7E2EA] font-medium text-center leading-relaxed max-w-[560px]"
            style={{ fontSize: 'clamp(1rem, 2vw, 1.35rem)' }}
          />

          <div className="h-16 sm:h-20 md:h-24" aria-hidden="true" />

          <FadeIn y={20} delay={0.2}>
            <GoldButton onClick={onSignUp}>Start learning</GoldButton>
          </FadeIn>
        </div>
      </section>

      {/* 2. HOW IT WORKS SECTION (#111114 background with soft gold glow) */}
      <section
        id="how-it-works"
        className="relative z-20 -mt-10 sm:-mt-12 md:-mt-14 bg-[#111114] rounded-t-[40px] sm:rounded-t-[50px] md:rounded-t-[60px] px-5 sm:px-8 md:px-10 py-20 sm:py-24 md:py-32 overflow-hidden text-[#ede8df]"
      >
        {/* Soft gold radial glow in top right */}
        <div
          className="absolute -top-24 -right-24 w-96 h-96 rounded-full pointer-events-none"
          style={{ background: 'radial-gradient(circle, rgba(197, 160, 89, 0.08) 0%, transparent 70%)' }}
          aria-hidden="true"
        />

        <div className="max-w-5xl mx-auto relative z-10">
          <FadeIn y={30} delay={0.1}>
            <h2
              className="hero-heading font-black uppercase text-center tracking-tight leading-none mb-16 sm:mb-20 md:mb-28"
              style={{ fontSize: 'clamp(3rem, 12vw, 160px)' }}
            >
              How it works
            </h2>
          </FadeIn>

          <div className="border-t border-[rgba(237,232,223,0.10)]">
            {HOW_IT_WORKS_ITEMS.map((item, index) => (
              <FadeIn key={item.num} delay={index * 0.1} y={20}>
                <div className="py-8 sm:py-10 md:py-12 border-b border-[rgba(237,232,223,0.10)] flex flex-col sm:flex-row sm:items-baseline gap-4 sm:gap-8 md:gap-14">
                  <span
                    className="font-black select-none leading-none shrink-0 w-24 sm:w-36 md:w-48"
                    style={{
                      fontSize: 'clamp(3rem, 10vw, 140px)',
                      background: 'linear-gradient(180deg, #e8d49a 0%, #7a5a1e 100%)',
                      WebkitBackgroundClip: 'text',
                      WebkitTextFillColor: 'transparent',
                    }}
                  >
                    {item.num}
                  </span>
                  <div className="flex-1">
                    <h3
                      className="font-medium uppercase text-[#ede8df] mb-2 sm:mb-3 leading-snug"
                      style={{ fontSize: 'clamp(1rem, 2.2vw, 2.1rem)' }}
                    >
                      {item.name}
                    </h3>
                    <p
                      className="font-light leading-relaxed max-w-2xl text-[#D7E2EA] opacity-60"
                      style={{ fontSize: 'clamp(0.85rem, 1.6vw, 1.25rem)' }}
                    >
                      {item.desc}
                    </p>
                  </div>
                </div>
              </FadeIn>
            ))}
          </div>
        </div>
      </section>

      {/* 3. WHO IT'S FOR SECTION */}
      <section
        id="who-its-for"
        className="relative z-10 -mt-10 sm:-mt-12 md:-mt-14 bg-[#0C0C0C] rounded-t-[40px] sm:rounded-t-[50px] md:rounded-t-[60px] px-5 sm:px-8 md:px-10 pt-24 sm:pt-32 pb-28 sm:pb-36"
      >
        <div className="max-w-4xl mx-auto flex flex-col items-center text-center">
          <FadeIn y={30} delay={0.1}>
            <h2
              className="hero-heading font-black uppercase tracking-tight leading-none text-center mb-10 sm:mb-14 md:mb-16"
              style={{ fontSize: 'clamp(3rem, 12vw, 160px)' }}
            >
              Made for players
            </h2>
          </FadeIn>

          <AnimatedText
            text={`${BRAND.appName} is made for keyboardists who learn by ear. For the self-taught player tired of rewinding the same four seconds. For worship teams who need Sunday's songs in the right key. For students and teachers who want to turn any song into a lesson. If you have ever heard a song you love and wished you could just see the notes, this is for you.`}
            className="text-[#D7E2EA] font-medium text-center leading-relaxed max-w-[760px]"
            style={{ fontSize: 'clamp(1.2rem, 3vw, 2.2rem)' }}
          />
        </div>
      </section>

      {/* 4. PRICING SECTION */}
      <section id="pricing" className="bg-[#0C0C0C] py-24 sm:py-32 px-5 sm:px-8 md:px-10 border-t border-white/[0.04]">
        <div className="max-w-6xl mx-auto">
          <FadeIn y={30} delay={0.1}>
            <div className="text-center max-w-2xl mx-auto mb-16 sm:mb-20">
              <h2
                className="hero-heading font-black uppercase tracking-tight leading-none mb-4"
                style={{ fontSize: 'clamp(3rem, 12vw, 160px)' }}
              >
                Pricing
              </h2>
              <p className="text-[#D7E2EA] font-normal text-sm sm:text-base leading-relaxed opacity-80">
                2 credits = 1 second of audio.
              </p>
            </div>
          </FadeIn>

          {isPlansLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6 animate-pulse">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-80 rounded-3xl bg-[#111114] border border-white/[0.06] p-6 flex flex-col justify-between">
                  <div className="space-y-4">
                    <div className="h-6 w-24 bg-white/[0.06] rounded" />
                    <div className="h-10 w-36 bg-white/[0.08] rounded" />
                    <div className="h-4 w-40 bg-white/[0.04] rounded" />
                  </div>
                  <div className="h-12 w-full bg-white/[0.06] rounded-full" />
                </div>
              ))}
            </div>
          ) : plansError ? (
            <div className="py-12 flex flex-col items-center justify-center text-center gap-4 max-w-md mx-auto">
              <p className="text-sm text-[#D7E2EA] opacity-80">
                {plansError}
              </p>
              <button
                type="button"
                onClick={fetchPlans}
                className="min-h-[44px] px-5 py-2.5 bg-[#141418] hover:bg-[#1f1f26] border border-white/[0.08] text-[#EDE8DF] hover:text-white text-xs font-sans rounded-md transition-colors cursor-pointer flex items-center gap-2"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#c5a059]" />
                <span>Retry</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
              {plans.map((plan) => {
                const isPopular = plan.tier === 'plus';

                return (
                  <div
                    key={plan.tier}
                    className={`p-6 sm:p-7 rounded-3xl bg-[#111114] border flex flex-col justify-between transition-all relative ${
                      isPopular
                        ? 'border-[#c5a059] shadow-[0_0_28px_rgba(197,160,89,0.12)]'
                        : 'border-[rgba(215,226,234,0.12)]'
                    }`}
                  >
                    {isPopular && (
                      <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#c5a059] text-[#0C0C0C] shadow-sm">
                        Most popular
                      </span>
                    )}

                    <div className="flex flex-col gap-5">
                      <div>
                        <h3 className="uppercase font-bold text-xl sm:text-2xl text-[#D7E2EA]">
                          {plan.name}
                        </h3>
                        <p className="font-editorial text-3xl sm:text-4xl text-[#c5a059] mt-1.5">
                          {formatPrice(plan.price_cents)}
                        </p>
                      </div>

                      <div className="space-y-1.5 pt-4 border-t border-white/[0.06] text-xs font-sans text-[#D7E2EA]/80">
                        <p className="font-medium text-[#D7E2EA]">
                          {plan.monthly_credits.toLocaleString()} credits
                        </p>
                        <p className="text-[#787369]">
                          About {Math.floor(plan.monthly_credits / 60)} minutes of audio
                        </p>
                        {plan.max_clip_seconds ? (
                          <p className="text-[#787369]">
                            Up to {formatDuration(plan.max_clip_seconds)} per song
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <div className="mt-8">
                      <GoldButton onClick={onSignUp} className="w-full">
                        Get started
                      </GoldButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <p className="text-xs text-[#787369] font-sans text-center mt-10">
            Unused credits reset each month. Cancel anytime.
          </p>
        </div>
      </section>

      {/* 5. FAQ SECTION */}
      <section id="faq" className="bg-[#0C0C0C] py-24 sm:py-32 px-5 sm:px-8 md:px-10 border-t border-white/[0.04]">
        <div className="max-w-3xl mx-auto">
          <FadeIn y={30} delay={0.1}>
            <h2
              className="hero-heading font-black uppercase tracking-tight leading-none text-center mb-16 sm:mb-20"
              style={{ fontSize: 'clamp(3rem, 12vw, 160px)' }}
            >
              Questions
            </h2>
          </FadeIn>

          <div className="space-y-3">
            {FAQ_ITEMS.map((item, idx) => (
              <details
                key={idx}
                className="group border border-white/[0.08] rounded-xl bg-[#111114] overflow-hidden transition-colors"
              >
                <summary className="min-h-[44px] flex items-center justify-between px-5 py-4 cursor-pointer text-sm sm:text-base font-medium text-[#D7E2EA] hover:text-[#c5a059] transition-colors list-none select-none">
                  <span>{item.q}</span>
                  <ChevronDown className="w-4 h-4 text-[#c5a059] group-open:rotate-180 transition-transform shrink-0 ml-3" />
                </summary>
                <div className="px-5 pb-5 pt-1 text-xs sm:text-sm text-[#D7E2EA]/70 leading-relaxed border-t border-white/[0.04]">
                  {item.a}
                </div>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* 6. FINAL CTA */}
      <section className="py-24 sm:py-32 px-5 sm:px-8 text-center border-t border-white/[0.04]">
        <div className="max-w-3xl mx-auto flex flex-col items-center gap-8">
          <FadeIn y={20} delay={0.1}>
            <h2
              className="hero-heading font-black uppercase tracking-tight leading-none text-center"
              style={{ fontSize: 'clamp(2.5rem, 7vw, 90px)' }}
            >
              Your next song starts here.
            </h2>
          </FadeIn>

          <FadeIn y={20} delay={0.2}>
            <GoldButton onClick={onSignUp}>Start learning</GoldButton>
          </FadeIn>
        </div>
      </section>

      {/* 7. FOOTER */}
      <footer
        ref={footerRef}
        className="py-10 px-6 md:px-10 bg-[#0C0C0C] border-t border-white/[0.08] text-xs font-sans text-[#787369]"
      >
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-6">
          <p>© {currentYear} {BRAND.appName}</p>

          <div className="flex flex-wrap items-center justify-center gap-6">
            <button
              type="button"
              onClick={() => setLegalSlug('terms')}
              className="min-h-[44px] py-2 text-[#787369] hover:text-[#EDE8DF] transition-colors cursor-pointer"
            >
              Terms
            </button>
            <button
              type="button"
              onClick={() => setLegalSlug('privacy')}
              className="min-h-[44px] py-2 text-[#787369] hover:text-[#EDE8DF] transition-colors cursor-pointer"
            >
              Privacy
            </button>
            <button
              type="button"
              onClick={() => setLegalSlug('refunds')}
              className="min-h-[44px] py-2 text-[#787369] hover:text-[#EDE8DF] transition-colors cursor-pointer"
            >
              Refunds
            </button>
            <a
              href={`mailto:${BRAND.supportEmail}`}
              className="min-h-[44px] py-2 text-[#787369] hover:text-[#EDE8DF] transition-colors inline-flex items-center"
            >
              {BRAND.supportEmail}
            </a>
          </div>
        </div>
      </footer>

      {/* 8. MOBILE STICKY BOTTOM BAR (below sm only, respects safe area, hidden when footer visible) */}
      {showMobileCta && (
        <div className="sm:hidden fixed bottom-0 inset-x-0 z-50 bg-[#0C0C0C]/95 backdrop-blur-md border-t border-white/[0.08] px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] flex justify-center animate-fadeIn">
          <GoldButton onClick={onSignUp} className="w-full">
            Start learning
          </GoldButton>
        </div>
      )}

      {/* Standalone LegalScreen instance */}
      <LegalScreen
        isOpen={legalSlug !== null}
        initialSlug={legalSlug || 'terms'}
        onClose={() => setLegalSlug(null)}
      />
    </div>
  );
};

export default LandingPage;
