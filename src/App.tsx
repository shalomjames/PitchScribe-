import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense } from 'react';
import { 
  Play, 
  Pause, 
  RotateCcw, 
  Upload, 
  Music, 
  Sliders, 
  Volume2, 
  VolumeX, 
  Plus, 
  Minus, 
  Activity, 
  CheckCircle, 
  CheckCircle2,
  Keyboard, 
  FileMusic, 
  ArrowRight, 
  Eye, 
  SlidersHorizontal,
  Hand,
  Loader2,
  Sparkles,
  Menu,
  X,
  Check,
  AlertCircle,
  Cpu,
  Server,
  Layers,
  FileAudio,
  FileVideo,
  Terminal,
  RefreshCw,
  Info,
  Clock,
  Target,
  SkipForward,
  SkipBack,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Waves,
  Gauge,
  Download,
  CreditCard,
  Library,
  LogOut,
  Settings,
  FileText,
  Scissors,
  Trash2,
  ExternalLink,
  Maximize2,
  Minimize2,
  RectangleHorizontal,
  RectangleVertical
} from 'lucide-react';
import { SAMPLE_SONGS, Song, MIDINote } from './data/sampleSongs';
import { parseMIDIFile } from './utils/midiParser';
import { 
  synthInstance, 
  InstrumentType, 
  midiToNoteName, 
  CalibrationPresetId, 
  CALIBRATION_PRESETS 
} from './utils/audioSynth';
import { synchronizedPlayer } from './utils/synchronizedPlayer';
import { 
  NormalizedTranscription, 
  NormalizedTrack, 
  NormalizedNote, 
  NormalizedChord, 
  TranscriptionProgress, 
  ServerConfigResponse,
  normalizedNotesToMIDINotes
} from './types/transcription';
import { 
  checkMireloServerConfig, 
  transcribeAudioWithMirelo, 
  resumeMireloJob,
  transcribeSampleAudio, 
  convertTranscriptionToSong,
  getPreferredTrackIds,
  cleanJobId,
  cancelTranscription
} from './utils/mireloClient';
import { 
  createSyncVerificationSuite
} from './utils/audioWavGenerator';
import { createMIDIFileBuffer } from './utils/midiEncoder';
import type { Session } from '@supabase/supabase-js';
import { supabase, isLocalTestMode } from './lib/supabase';
import type { LegalDocSlug } from './components/LegalScreen';
import { authFetch } from './lib/authFetch';
import { apiUrl } from './config';
import { BRAND } from './config/brand';
import { SheetMusicViewer } from './components/SheetMusicViewer';
import { PianoHandsOverlay, type HandsEngineMode, type HandsLabMetrics } from './components/PianoHandsOverlay';
import { CompactPlanCard, type BillingPlanRow } from './components/PlanCards';
import { trackEvent } from './lib/analytics';
import {
  PROMO_PERCENT,
  PROMO_CODE,
  PROMO_CHECKOUT_URL,
  PROMO_DISMISS_KEY,
  PROMO_DISMISS_MS,
  isPromoRunning,
  promoEndLabel,
  promoDiscountedPriceCents,
  formatMoney,
} from './lib/promo';
import { HandsLabPanel } from './components/HandsLabPanel';
import { LiveSheetMusicStrip } from './components/LiveSheetMusicStrip';
import type { FingeringEngineMode } from './hands/handthesiaAdapter';
import type { HandSize } from './hands/spec';
import type { BenchmarkSequence } from './hands/reference/types';

const AuthScreen = React.lazy(() => import('./components/AuthScreen').then(m => ({ default: m.AuthScreen })));
const ResetPasswordScreen = React.lazy(() => import('./components/ResetPasswordScreen').then(m => ({ default: m.ResetPasswordScreen })));
const LandingPage = React.lazy(() => import('./components/LandingPage'));
const PricingScreen = React.lazy(() => import('./components/PricingScreen').then(m => ({ default: m.PricingScreen })));
import { OnboardingFlow } from './components/OnboardingFlow';
const ManagePlanScreen = React.lazy(() => import('./components/ManagePlanScreen').then(m => ({ default: m.ManagePlanScreen })));
const LegalScreen = React.lazy(() => import('./components/LegalScreen').then(m => ({ default: m.LegalScreen })));

export interface LibraryMidiItem {
  songId?: string; // songs.id from database
  jobId: string;
  sourceName: string;
  cleanTitle: string;
  audioSeconds: number;
  noteCount: number;
  tempoBpm: number | null;
  completedAt: string;
  storagePath: string;
  sizeBytes: number;
  hasOriginalAudio?: boolean;
  sheetMusicPdfUrl?: string | null;
  musicXmlUrl?: string | null;
  settings?: any;
}

function formatAudioDuration(seconds: number): string {
  if (!seconds || isNaN(seconds) || seconds <= 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatCompletedDate(isoString?: string): string {
  if (!isoString) return '';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
    });
  } catch {
    return '';
  }
}

// Visual themes refined for quiet, sophisticated piano studio aesthetics
function formatSecondsToMSS(totalSeconds: number): string {
  if (isNaN(totalSeconds) || totalSeconds < 0) return '0:00';
  const m = Math.floor(totalSeconds / 60);
  const s = Math.floor(totalSeconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function parseMSSToSeconds(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (trimmed.includes(':')) {
    const parts = trimmed.split(':');
    if (parts.length === 2) {
      const m = parseInt(parts[0], 10);
      const s = parseFloat(parts[1]);
      if (!isNaN(m) && !isNaN(s) && m >= 0 && s >= 0) {
        return m * 60 + s;
      }
    }
  } else {
    const s = parseFloat(trimmed);
    if (!isNaN(s) && s >= 0) {
      return s;
    }
  }
  return null;
}

interface Theme {
  name: string;
  id: string;
  primary: string;          // Main falling note color (or bass/left-hand in dual themes)
  secondary: string;        // Active strike note color
  glow: string;             // Active glow
  treblePrimary?: string;   // Optional treble/right-hand falling note color
  trebleSecondary?: string; // Optional treble/right-hand active strike color
  trebleGlow?: string;      // Optional treble/right-hand active glow
  labelColor?: string;      // Note name label color inside falling bars
  // Optional presentation extensions (absent = Champagne Gold behavior, unchanged):
  noteStyle?: 'solid' | 'neon'; // 'neon' = transparent fill + bright outline (no shadowBlur)
  noteFillTint?: string;        // rgba fill for neon notes (bass)
  trebleNoteFillTint?: string;  // rgba fill for neon treble notes
  bgTop?: string;               // waterfall background gradient stops (pre-rendered via cached gradient)
  bgMid?: string;
  bgBottom?: string;
  dustColor?: string;           // ambient dust tint prefix, e.g. 'rgba(190,214,255,'
  stars?: boolean;              // pre-rendered static starfield blit
  rain?: boolean;               // cheap pooled falling streaks
  particleRate?: number;        // spawn-rate multiplier (default 1)
  particleSpeed?: number;       // particle vy multiplier (default 1)
  horizonColor?: string;        // playhead horizon line color
}

// Hands default-on threshold: songs with at most this many instruments (the count shown in the
// song header, parsed from activeSong.composer) show 3D hands by default; above it, hands start
// hidden (notes are typically too many for two hands) with a "Show hands anyway" toggle.
const HANDS_MAX_INSTRUMENTS_DEFAULT_ON = 2;

// While hands are visible in Hands & Score, the keyboard is locked to this view (hands are
// sized/placed for the full 5-octave keyboard). The user's saved choice is never overwritten.
const HANDS_KEYBOARD_VIEW = '5-octave';

// Keyboard height multiplier while hands are visible in Hands & Score (0.88 = 12% shorter).
const KEYBOARD_HEIGHT_SCALE_WITH_HANDS = 0.88;

const VISUAL_THEMES: Theme[] = [
  // Default theme — rendered exactly as before (solid notes, smoky background).
  { name: 'Champagne Gold', id: 'champagne', primary: '#d8ba7f', secondary: '#f7f2e7', glow: 'rgba(216, 186, 127, 0.4)', labelColor: '#161005' },
  {
    name: 'Midnight Neon', id: 'midnight-neon',
    primary: '#ff9e45', secondary: '#ffd9a8', glow: 'rgba(255, 158, 69, 0.5)',
    treblePrimary: '#c4b5fd', trebleSecondary: '#e9d5ff', trebleGlow: 'rgba(196, 181, 253, 0.55)',
    labelColor: '#ffffff',
    noteStyle: 'neon',
    noteFillTint: 'rgba(255, 158, 69, 0.10)', trebleNoteFillTint: 'rgba(196, 181, 253, 0.10)',
    bgTop: '#020617', bgMid: '#0a1836', bgBottom: '#132c52',
    dustColor: 'rgba(190, 214, 255,', stars: true, particleRate: 0.7, particleSpeed: 0.55,
    horizonColor: 'rgba(216, 180, 254, 0.95)',
  },
  {
    name: 'Ember Rain', id: 'ember-rain',
    primary: '#f5c542', secondary: '#ffedb0', glow: 'rgba(245, 197, 66, 0.5)',
    labelColor: '#201300',
    noteStyle: 'solid',
    bgTop: '#050505', bgMid: '#0d0b09', bgBottom: '#1a130a',
    dustColor: 'rgba(255, 220, 150,', rain: true, particleRate: 1.15, particleSpeed: 1.0,
    horizonColor: 'rgba(255, 224, 138, 0.95)',
  },
];

const SHARP_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const DEFAULT_NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

function getAccidentalPreference(baseKey: string | undefined, transposeSemitones: number): 'sharp' | 'flat' | 'mixed' {
  if (!baseKey) return 'mixed';
  const raw = baseKey.trim();
  const noteIndexMap: Record<string, number> = {
    'c': 0, 'b#': 0,
    'c#': 1, 'db': 1, 'c♯': 1, 'd♭': 1,
    'd': 2,
    'd#': 3, 'eb': 3, 'd♯': 3, 'e♭': 3,
    'e': 4, 'fb': 4,
    'f': 5, 'e#': 5,
    'f#': 6, 'gb': 6, 'f♯': 6, 'g♭': 6,
    'g': 7,
    'g#': 8, 'ab': 8, 'g♯': 8, 'a♭': 8,
    'a': 9,
    'a#': 10, 'bb': 10, 'a♯': 10, 'b♭': 10,
    'b': 11, 'cb': 11,
  };
  const match = raw.match(/^([A-Ga-g][#b♯♭]?)(.*)$/);
  if (!match) return 'mixed';
  const root = match[1].toLowerCase();
  const suffix = match[2].toLowerCase();
  const isMinor = suffix.includes('min') || (suffix.startsWith('m') && !suffix.startsWith('maj'));
  const baseIndex = noteIndexMap[root] ?? 0;
  const targetIndex = ((baseIndex + transposeSemitones) % 12 + 12) % 12;
  const majorIndex = isMinor ? (targetIndex + 3) % 12 : targetIndex;
  if ([7, 2, 9, 4, 11].includes(majorIndex)) return 'sharp';
  if ([5, 10, 3, 8, 1].includes(majorIndex)) return 'flat';
  if (majorIndex === 6) return (raw.includes('b') || raw.includes('♭')) ? 'flat' : 'sharp';
  return 'mixed';
}

function midiToCleanNoteName(midi: number, preference: 'sharp' | 'flat' | 'mixed' = 'mixed'): string {
  const idx = ((midi % 12) + 12) % 12;
  if (preference === 'sharp') return SHARP_NOTE_NAMES[idx] || 'C';
  if (preference === 'flat') return FLAT_NOTE_NAMES[idx] || 'C';
  return DEFAULT_NOTE_NAMES[idx] || 'C';
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
}

export interface PianoKeyInfo {
  note: number;
  isBlack: boolean;
  label: string;
  whiteIndex: number;
}

// Isolated & memoized concert piano keyboard to prevent 60fps re-renders of the entire App on every note strike
const PianoKeyboard = React.memo(function PianoKeyboard({
  keysLayout,
  numWhiteKeys,
  showNoteLabels,
  onKeyMouseDown,
  onKeyMouseUp,
  subscribeToActiveKeys,
  trackRef,
  themeId,
  isFullscreen = false,
  isHorizontal = false,
  isHandsMode = false,
  handsVisible = false,
  handsOverlay = null,
}: {
  keysLayout: PianoKeyInfo[];
  numWhiteKeys: number;
  showNoteLabels: boolean;
  onKeyMouseDown: (pitch: number) => void;
  onKeyMouseUp: (pitch: number) => void;
  subscribeToActiveKeys?: (cb: (keys: Set<number>) => void) => () => void;
  trackRef?: React.RefObject<HTMLDivElement | null>;
  themeId?: string;
  isFullscreen?: boolean;
  isHorizontal?: boolean;
  isHandsMode?: boolean;
  handsVisible?: boolean;
  handsOverlay?: React.ReactNode;
}) {
  const [activeVisualKeys, setActiveVisualKeys] = useState<Set<number>>(new Set());
  const isDualColorTheme = themeId === 'emerald-cobalt';
  const isMidnightTheme = themeId === 'midnight-neon';
  const isEmberTheme = themeId === 'ember-rain';

  useEffect(() => {
    if (!subscribeToActiveKeys) return;
    return subscribeToActiveKeys(setActiveVisualKeys);
  }, [subscribeToActiveKeys]);

  return (
    <div
      style={{ '--kb-scale': isHandsMode && handsVisible ? KEYBOARD_HEIGHT_SCALE_WITH_HANDS : 1 } as React.CSSProperties}
      className={`player-keyboard relative w-full ${isHandsMode ? 'bg-[#101116] overflow-visible z-20' : 'bg-[#0a0a0c] overflow-hidden'} select-none touch-manipulation border-b border-white/[0.05] shrink-0 ${
        isHandsMode
          ? isFullscreen
            ? isHorizontal
              ? 'h-[calc(var(--kb-scale,1)*clamp(104px,24%,158px))]'
              : 'h-[calc(var(--kb-scale,1)*clamp(116px,23%,172px))]'
            : 'h-[calc(var(--kb-scale,1)*138px)] sm:h-[calc(var(--kb-scale,1)*156px)] md:h-[calc(var(--kb-scale,1)*172px)]'
          : isFullscreen
            ? isHorizontal
              ? 'h-[clamp(86px,27%,156px)]'
              : 'h-[clamp(96px,24%,176px)]'
            : 'h-32 md:h-38'
      }`}
    >
      <div className="relative h-full w-full overflow-hidden">
        <div ref={trackRef} className="relative h-full w-full flex will-change-transform">
          {/* White Keys */}
          {keysLayout.map((key) => {
            if (key.isBlack) return null;

            const isActive = activeVisualKeys.has(key.note);
            const isTreble = key.note >= 60;
            const isC = key.label.startsWith('C');

            const activeWhiteClass = isMidnightTheme
              ? 'bg-gradient-to-b from-[#f5efff] via-[#e9d5ff] to-[#c4b5fd] border-b-[2px] border-[#a78bfa] shadow-[0_0_24px_rgba(196,141,255,0.9),inset_0_-4px_12px_rgba(255,255,255,0.9)] translate-y-[1px] z-10'
              : isEmberTheme
              ? 'bg-gradient-to-b from-[#fffbe8] via-[#ffe9a8] to-[#f5c542] border-b-[2px] border-[#d9a521] shadow-[0_0_24px_rgba(245,197,66,0.9),inset_0_-4px_12px_rgba(255,240,200,0.9)] translate-y-[1px] z-10'
              : isHandsMode
              ? 'bg-gradient-to-b from-[#ffffff] via-[#ffffff] to-[#e6ecf5] border-b-[2px] border-[#cbd5e1] shadow-[0_0_24px_rgba(255,255,255,0.9),inset_0_-4px_12px_rgba(255,255,255,0.9)] translate-y-[1px] z-10'
              : isDualColorTheme
                ? isTreble
                  ? 'bg-gradient-to-b from-[#dbeafe] via-[#6da6ff] to-[#357cf6] border-b-[2px] border-[#1d4ed8] shadow-[0_0_12px_rgba(53,124,246,0.45)] translate-y-[1px]'
                  : 'bg-gradient-to-b from-[#d1fae5] via-[#5be4a0] to-[#2ab873] border-b-[2px] border-[#15804d] shadow-[0_0_12px_rgba(42,184,115,0.45)] translate-y-[1px]'
                : 'bg-gradient-to-b from-[#fbf4e4] via-[#eedbb6] to-[#d8ba7f] border-b-[2px] border-[#a9884a] warm-key-glow translate-y-[1px]';

            const inactiveWhiteClass = isHandsMode
              ? 'bg-gradient-to-b from-[#cfd1d7] via-[#c3c5cc] to-[#adafb8] text-[#454852] active:from-[#e2e4ea] active:to-[#c7c9d2] border-b-[4px] border-[#82848e]'
              : 'bg-gradient-to-b from-[#faf8f5] via-[#f4efe5] to-[#e4ded2] text-[#8a857b] active:from-[#ede9df] active:to-[#dcd6c8] border-b-[4px] border-[#c0bbae90]';

            const activeWhiteTextClass = isHandsMode
              ? 'text-[#111318] font-semibold'
              : isDualColorTheme
                ? isTreble
                  ? 'text-[#0b1f47] font-semibold'
                  : 'text-[#052e1b] font-semibold'
                : 'text-[#382b14] font-semibold';

            return (
              <button
                key={key.note}
                onMouseDown={() => onKeyMouseDown(key.note)}
                onMouseUp={() => onKeyMouseUp(key.note)}
                onMouseLeave={() => onKeyMouseUp(key.note)}
                onTouchStart={() => onKeyMouseDown(key.note)}
                onTouchEnd={() => onKeyMouseUp(key.note)}
                style={{ width: `${100 / numWhiteKeys}%` }}
                className={`h-full shrink-0 border-r-[1.5px] border-[#161619] last:border-r-0 flex flex-col justify-end pb-2.5 text-[9px] md:text-[10px] font-sans select-none cursor-pointer relative transition-colors duration-75 ${
                  isActive ? activeWhiteClass : inactiveWhiteClass
                }`}
              >
                {((showNoteLabels && (isC || numWhiteKeys < 20)) || (isHandsMode && isC)) && (
                  <span className={`w-full text-center text-[8px] sm:text-[10px] tracking-tighter leading-none whitespace-nowrap ${
                    isActive ? activeWhiteTextClass : (isHandsMode ? 'text-[#2b2d35] font-medium' : 'text-[#8c867c]')
                  }`}>
                    {key.label}
                  </span>
                )}
              </button>
            );
          })}

          {/* Black Keys */}
          {keysLayout.map((key) => {
            if (!key.isBlack) return null;

            const isActive = activeVisualKeys.has(key.note);
            const isTreble = key.note >= 60;
            const colWidthPercent = 100 / numWhiteKeys;
            
            const leftOffset = (key.whiteIndex + 0.64) * colWidthPercent;
            const keyWidth = colWidthPercent * 0.72;

            const activeBlackClass = isMidnightTheme
              ? 'bg-gradient-to-b from-[#e9d5ff] via-[#d8b4fe] to-[#a855f7] text-[#2e1065] border-b-[2px] border-[#c084fc] shadow-[0_0_20px_rgba(217,70,239,0.85)] translate-y-[1px]'
              : isEmberTheme
              ? 'bg-gradient-to-b from-[#ffe3ec] via-[#ffb3c8] to-[#f472b6] text-[#500724] border-b-[2px] border-[#fb7185] shadow-[0_0_20px_rgba(244,114,182,0.85)] translate-y-[1px]'
              : isHandsMode
              ? 'bg-gradient-to-b from-[#ffffff] via-[#e2e6f0] to-[#b5bccb] text-[#111318] border-b-[2px] border-[#ffffff] shadow-[0_0_20px_rgba(255,255,255,0.85)] translate-y-[1px]'
              : isDualColorTheme
                ? isTreble
                  ? 'bg-gradient-to-b from-[#4f8ff9] via-[#2b65cc] to-[#1a3e85] text-[#eff6ff] border-b-[2px] border-[#60a5fa] shadow-[0_0_12px_rgba(53,124,246,0.5)] translate-y-[1px]'
                  : 'bg-gradient-to-b from-[#34cc82] via-[#1f935a] to-[#125a37] text-[#ecfdf5] border-b-[2px] border-[#4ade80] shadow-[0_0_12px_rgba(42,184,115,0.5)] translate-y-[1px]'
                : 'bg-gradient-to-b from-[#5c4923] via-[#3d3016] to-[#241c0b] text-[#eedcb7] border-b-[2px] border-[#8a6e33] shadow-[0_0_10px_rgba(216,186,127,0.3)] translate-y-[1px]';

            const activeBlackTextClass = isHandsMode ? 'text-[#111318]' : (isDualColorTheme ? 'text-[#ffffff]' : 'text-[#f2dfc0]');

            return (
              <button
                key={key.note}
                onMouseDown={() => onKeyMouseDown(key.note)}
                onMouseUp={() => onKeyMouseUp(key.note)}
                onMouseLeave={() => onKeyMouseUp(key.note)}
                onTouchStart={() => onKeyMouseDown(key.note)}
                onTouchEnd={() => onKeyMouseUp(key.note)}
                style={{ 
                  left: `${leftOffset}%`, 
                  width: `${keyWidth}%` 
                }}
                className={`h-[62%] absolute z-20 flex flex-col justify-end pb-1.5 text-[8px] font-sans text-center select-none cursor-pointer rounded-b-[3px] border-x border-[#09090b] transition-colors duration-75 ${
                  isActive 
                    ? activeBlackClass
                    : 'bg-gradient-to-b from-[#222226] via-[#18181b] to-[#101012] text-[#6b675e] border-t border-white/[0.08] border-b-[4px] border-[#060608] shadow-lg active:border-b-[2px]'
                }`}
              >
                {showNoteLabels && numWhiteKeys < 20 && !isHandsMode && (
                  <span className={`w-full text-center scale-90 tracking-tighter truncate leading-none ${
                    isActive ? activeBlackTextClass : ''
                  }`}>
                    {key.label}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      {handsOverlay}
    </div>
  );
});

const LibrarySongRow = React.memo(function LibrarySongRow({
  item,
  isThisRowWorking,
  workingAction,
  isAnyRowWorking,
  isConfirmingDelete,
  rowErrorMessage,
  onOpen,
  onDownload,
  onDelete,
  onStartConfirmDelete,
  onCancelConfirmDelete,
}: {
  item: LibraryMidiItem;
  isThisRowWorking: boolean;
  workingAction: 'open' | 'download' | 'delete' | null;
  isAnyRowWorking: boolean;
  isConfirmingDelete: boolean;
  rowErrorMessage: string | null;
  onOpen: (item: LibraryMidiItem) => void;
  onDownload: (item: LibraryMidiItem) => void;
  onDelete: (item: LibraryMidiItem) => void;
  onStartConfirmDelete: (jobId: string) => void;
  onCancelConfirmDelete: () => void;
}) {
  const parts: string[] = [];
  if (item.noteCount) parts.push(`${item.noteCount} notes`);
  if (item.tempoBpm) parts.push(`${item.tempoBpm} BPM`);
  parts.push(formatAudioDuration(item.audioSeconds));
  parts.push(item.hasOriginalAudio ? 'Audio + MIDI' : 'MIDI Only');
  const dateStr = formatCompletedDate(item.completedAt);
  if (dateStr) parts.push(dateStr);

  return (
    <div className="py-3 px-1 min-h-[44px] flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors rounded">
      <div className="flex flex-col gap-1 min-w-0 flex-1">
        <span className="font-editorial text-base text-[#ede8df] truncate" title={item.cleanTitle}>
          {item.cleanTitle}
        </span>
        <span className="text-xs text-[#787369] font-sans tabular-nums">
          {parts.join(' · ')}
        </span>
        {rowErrorMessage && (
          <p className="text-xs text-[#e06c75] font-sans mt-0.5">
            {rowErrorMessage}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => onOpen(item)}
          disabled={isAnyRowWorking}
          className="flex-1 sm:flex-initial min-h-[44px] px-3.5 py-2 bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-xs font-sans font-semibold rounded shadow transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
        >
          {isThisRowWorking && workingAction === 'open' ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Opening...</span>
            </>
          ) : (
            <>
              <span>Open in Studio</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => onDownload(item)}
          disabled={isAnyRowWorking}
          className="flex-1 sm:flex-initial min-h-[44px] px-3 py-2 bg-[#1a1a22] hover:bg-[#252532] border border-white/[0.08] text-[#ede8df] hover:text-[#f5f2ec] text-xs font-sans font-medium rounded transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
          title="Download MIDI (.mid file)"
        >
          {isThisRowWorking && workingAction === 'download' ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Downloading...</span>
            </>
          ) : (
            <>
              <Download className="w-3.5 h-3.5 text-[#c5a059]" />
              <span>Download MIDI</span>
            </>
          )}
        </button>

        {isConfirmingDelete ? (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onDelete(item)}
              disabled={isAnyRowWorking}
              className="min-h-[44px] px-3 py-2 bg-[#c45258] hover:bg-[#d8646a] text-white text-xs font-sans font-semibold rounded transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              Confirm Delete
            </button>
            <button
              type="button"
              onClick={onCancelConfirmDelete}
              disabled={isAnyRowWorking}
              className="min-h-[44px] px-2.5 py-2 bg-[#1a1a22] hover:bg-[#252532] border border-white/[0.08] text-[#a8a398] hover:text-[#ede8df] text-xs font-sans rounded transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onStartConfirmDelete(item.jobId)}
            disabled={isAnyRowWorking}
            className="min-h-[44px] px-3 py-2 bg-[#1a1a22] hover:bg-[#2a181c] border border-white/[0.08] hover:border-[#c45258]/40 text-[#8a857b] hover:text-[#e06c75] text-xs font-sans rounded transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center shrink-0"
            title="Delete song permanently (removes R2 audio & MIDI)"
            aria-label={`Delete ${item.cleanTitle}`}
          >
            {isThisRowWorking && workingAction === 'delete' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#e06c75]" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>
    </div>
  );
});

const isRhythmTrack = (track: { name?: string; notes?: any[] }): boolean => {
  if (!track) return false;
  const name = (track.name || '').toLowerCase();
  if (name.includes('drum') || name.includes('percussion')) {
    return true;
  }
  const notes = track.notes || [];
  if (notes.length > 0) {
    const ch9Count = notes.filter(n => n.channel === 9).length;
    if (ch9Count > notes.length / 2) {
      return true;
    }
  }
  return false;
};

const getDefaultTrackIds = (tracks?: { id: string; name?: string; notes?: { channel?: number }[] }[]): string[] => {
  if (!tracks || tracks.length === 0) return [];
  const nonRhythmic = tracks.filter(t => !isRhythmTrack(t)).map(t => t.id);
  if (nonRhythmic.length === 0) {
    return tracks.map(t => t.id);
  }
  return nonRhythmic;
};

interface ManagePlanErrorBoundaryProps {
  onClose?: () => void;
  children: React.ReactNode;
}

interface ManagePlanErrorBoundaryState {
  hasError: boolean;
}

class ManagePlanErrorBoundary extends React.Component<
  ManagePlanErrorBoundaryProps,
  ManagePlanErrorBoundaryState
> {
  constructor(props: ManagePlanErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any) {
    console.error('[ManagePlanScreen ErrorBoundary caught error]:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[56] bg-[#09090b] text-[#ede8df] flex flex-col items-center justify-center p-6 text-center"
        >
          <div className="bg-[#111114] border border-white/[0.08] rounded-xl p-8 max-w-sm w-full flex flex-col items-center gap-4 shadow-xl">
            <p className="text-base text-[#d8a8ad] font-sans">
              Something went wrong.
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false });
                this.props.onClose?.();
              }}
              className="min-h-[44px] px-6 py-2.5 bg-[#1a1a22] hover:bg-[#252532] border border-white/[0.1] text-[#ede8df] hover:text-[#f5f2ec] text-xs font-sans rounded-md transition-all cursor-pointer flex items-center justify-center"
            >
              Close
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default function App() {
  // Navigation
  const [activeTab, setActiveTab] = useState<'player' | 'transcriber'>('player');
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  // Authentication State
  const [session, setSession] = useState<Session | null>(() =>
    isLocalTestMode
      ? ({
          access_token: 'local-test-token',
          token_type: 'bearer',
          user: {
            id: 'local-test-user',
            email: 'local@test.invalid',
            created_at: '2020-01-01T00:00:00.000Z',
            user_metadata: {},
            app_metadata: {},
            aud: 'authenticated',
          },
        } as unknown as Session)
      : null
  );
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  useEffect(() => {
    if (isLocalTestMode) {
      setIsAuthLoading(false);
      return;
    }
    let isMounted = true;
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (isMounted) {
        setSession(session);
        setIsAuthLoading(false);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (isMounted) {
        if (event === 'PASSWORD_RECOVERY') {
          setIsResetPasswordRoute(true);
        }
        setSession(session);
        setIsAuthLoading(false);
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  // Player State
  const [songs, setSongs] = useState<Song[]>(SAMPLE_SONGS);
  const [selectedSongId, setSelectedSongId] = useState<string>(SAMPLE_SONGS[0]?.id || '');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [tempoScale, setTempoScale] = useState(1.0);
  const [transpose, setTranspose] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  // Independent Sub-Bus Volumes for Synchronized Playback
  const [originalAudioVolume, setOriginalAudioVolume] = useState(1.0);  // Default 100% original recording volume
  const [midiVolume, setMidiVolume] = useState(0.3);                    // Default 30% transcribed MIDI volume
  const [isOriginalAudioMuted, setIsOriginalAudioMuted] = useState(false);
  const [isMidiMuted, setIsMidiMuted] = useState(false);
  const [syncMode, setSyncMode] = useState<'sync' | 'midi-only'>('sync');
  const [playerViewMode, setPlayerViewMode] = useState<'notes' | 'sheet-music' | 'hands-score'>('hands-score');
  const [isMixerOpen, setIsMixerOpen] = useState(false);
  const [isStepInspectionOpen, setIsStepInspectionOpen] = useState(false);
  const [isAdvancedAcousticsOpen, setIsAdvancedAcousticsOpen] = useState(false);
  const [instrument, setInstrument] = useState<InstrumentType>('grand');
  const [secondaryInstrument, setSecondaryInstrument] = useState<InstrumentType | null>(null);
  const [layerBalance, setLayerBalance] = useState<number>(0.5); // 0 = 100% primary, 1 = 100% secondary, 0.5 = 50/50 balance
  const [sustain, setSustain] = useState<boolean>(false);
  const [release, setRelease] = useState<number>(1.0);
  const [reverbWet, setReverbWet] = useState<number>(0.20); // 20% wet calibrated default
  const [reverbDry, setReverbDry] = useState<number>(1.00); // 100% dry default
  const [preDelayMs, setPreDelayMs] = useState<number>(20);  // 20ms pre-delay default
  const [calibrationEnabled, setCalibrationEnabled] = useState<boolean>(true); // A/B test: true = Calibrated, false = Bypass
  const [calibrationPreset, setCalibrationPreset] = useState<CalibrationPresetId>('natural');
  const [midiKeyboardCurve, setMidiKeyboardCurve] = useState<boolean>(false);
  const [lastDynamicEvent, setLastDynamicEvent] = useState<{
    noteName: string;
    rawVelocity: number;
    outputVelocity: number;
    layer: 'soft' | 'medium' | 'hard';
  } | null>(null);
  const [isLoadingSamples, setIsLoadingSamples] = useState<boolean>(false);
  const [isPreparingPlayback, setIsPreparingPlayback] = useState<boolean>(false);
  const [loadingInstrument, setLoadingInstrument] = useState<string>('grand');
  const [activeTheme, setActiveTheme] = useState<Theme>(VISUAL_THEMES[0]); // Default: Champagne Gold
  
  // Piano view configurations ('smart' = auto-zoom around active chords, 'auto' fits song range, 'standard' = 5-octave)
  const [keyboardRange, setKeyboardRange] = useState<'smart' | 'auto' | 'standard' | '5-octave'>('smart');
  const [showNoteLabels, setShowNoteLabels] = useState(true);
  const [showHandTargetMarkers, setShowHandTargetMarkers] = useState(false);
  const [handsFingeringEngine, setHandsFingeringEngine] = useState<FingeringEngineMode>('handthesia');
  const [handsEngineMode, setHandsEngineMode] = useState<HandsEngineMode>('mhr-etude');
  // null = follow the per-song default (HANDS_MAX_INSTRUMENTS_DEFAULT_ON); boolean = user's choice.
  const [handsUserOverride, setHandsUserOverride] = useState<boolean | null>(null);
  const [handsPanelOpen, setHandsPanelOpen] = useState(false);
  const [handSize, setHandSize] = useState<HandSize>('medium');
  const [isHandsLabOpen, setIsHandsLabOpen] = useState(false);
  const [activeBenchmarkId, setActiveBenchmarkId] = useState<string | null>(null);
  const [handsLabMetrics, setHandsLabMetrics] = useState<HandsLabMetrics | null>(null);
  const [waterfallSpeed, setWaterfallSpeed] = useState(0.11); // Pixels per MS (compact duration bars & ample lookahead)

  // A/B Looping
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [loopEnabled, setLoopEnabled] = useState(true);

  // MIDI input status
  const [midiConnected, setMidiConnected] = useState(false);

  // File loading/parsing status
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Mirelo Audio-to-MIDI Pro Server Transcription States
  const [serverConfig, setServerConfig] = useState<ServerConfigResponse | null>(null);
  // Transcription engine selector (staging testing): honoured by the server
  // only when ALLOW_PROVIDER_OVERRIDE=true; defaults to the server's provider.
  const [transcriptionProvider, setTranscriptionProvider] = useState<'mirelo' | 'dettato'>(
    () => (localStorage.getItem('ps_transcription_provider') === 'dettato' ? 'dettato' : 'mirelo')
  );
  const handleTranscriptionProviderChange = (provider: 'mirelo' | 'dettato') => {
    setTranscriptionProvider(provider);
    localStorage.setItem('ps_transcription_provider', provider);
  };
  const [isCheckingConfig, setIsCheckingConfig] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [transcribeFile, setTranscribeFile] = useState<{ file: File; name: string; size: string; durationSec: number | null; audioUrl?: string; isVideo?: boolean } | null>(null);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeElapsedSeconds, setTranscribeElapsedSeconds] = useState(0);
  const [transcribeProgress, setTranscribeProgress] = useState<TranscriptionProgress | null>(null);

  const [isMultiTrackBannerDismissed, setIsMultiTrackBannerDismissed] = useState(false);

  // Count-up timer for active transcription processing (starts at 0:00, increments every second)
  useEffect(() => {
    let intervalId: any = null;
    if (isTranscribing) {
      setTranscribeElapsedSeconds(0);
      setIsMultiTrackBannerDismissed(false);
      intervalId = setInterval(() => {
        setTranscribeElapsedSeconds(prev => prev + 1);
      }, 1000);
    } else {
      setTranscribeElapsedSeconds(0);
    }
    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [isTranscribing]);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [transcribeErrorCode, setTranscribeErrorCode] = useState<string | null>(null);
  const [transcribeNotice, setTranscribeNotice] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const transcribeAbortControllerRef = useRef<AbortController | null>(null);
  const [userClipLimits, setUserClipLimits] = useState<{ maxClipSeconds: number; tier: string; hasActivePlan?: boolean; trialRemaining?: number | null; trialEndsAt?: string | null }>({
    maxClipSeconds: 60,
    tier: 'free',
    hasActivePlan: false,
  });
  const [limitsResolvedUserId, setLimitsResolvedUserId] = useState<string | null>(null);
  // Active card-backed trial (server-set tier from /api/me/limits): transcription
  // is authorized by the trial entitlement, NOT by the paid credit balance
  // (which is legitimately 0 for trial users). All credit gates skip trial users.
  const isTrialUser = userClipLimits.tier === 'trial';
  const [isTrimmingActive, setIsTrimmingActive] = useState(false);
  const [trimStartStr, setTrimStartStr] = useState('0:00');
  const [trimEndStr, setTrimEndStr] = useState('1:00');
  const [isProcessingTrim, setIsProcessingTrim] = useState(false);
  const [activeTranscription, setActiveTranscription] = useState<NormalizedTranscription | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [manualJobIdInput, setManualJobIdInput] = useState<string>('');
  const [selectedTrackIds, setSelectedTrackIds] = useState<string[]>([]);
  const [isTracksExpandedMobile, setIsTracksExpandedMobile] = useState(false);
  const [transcriptionHistory, setTranscriptionHistory] = useState<NormalizedTranscription[]>([]);

  // "Your MIDIs" Library State
  const [libraryItems, setLibraryItems] = useState<LibraryMidiItem[]>([]);
  const [isLibraryLoading, setIsLibraryLoading] = useState(false);
  const [loadedLibraryUserId, setLoadedLibraryUserId] = useState<string | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [workingJobId, setWorkingJobId] = useState<string | null>(null);
  const [workingAction, setWorkingAction] = useState<'open' | 'download' | 'delete' | null>(null);
  const [confirmDeleteJobId, setConfirmDeleteJobId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ jobId: string; message: string } | null>(null);

  // Credit Balance & Pricing State
  const [creditBalance, setCreditBalance] = useState<number | null>(null);
  const creditBalanceRef = useRef<number | null>(null);
  const fetchUserLimitsRef = useRef<() => Promise<void>>(async () => {});
  const userClipLimitsRef = useRef(userClipLimits);
  const [isCreditBalanceLoading, setIsCreditBalanceLoading] = useState(false);
  const [isPricingOpen, setIsPricingOpen] = useState(false);
  const [pricingSource, setPricingSource] = useState<string>('unknown');
  const openPricing = (source: string) => {
    setPricingSource(source);
    setIsPricingOpen(true);
  };
  const [paymentReturn, setPaymentReturn] = useState<'processing' | 'success' | 'timeout' | 'failed' | null>(null);
  const [billingPlans, setBillingPlans] = useState<BillingPlanRow[] | null>(null);
  const billingPlansPromiseRef = useRef<Promise<BillingPlanRow[]> | null>(null);
  const [creditsPrompt, setCreditsPrompt] = useState<{ kind: 'out' | 'finished' | 'clip'; durationSec?: number } | null>(null);
  const [showTabCreditsCard, setShowTabCreditsCard] = useState(false);
  const [pendingCheckoutTier, setPendingCheckoutTier] = useState<string | null>(null);
  const [promoDismissedUntil, setPromoDismissedUntil] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem(PROMO_DISMISS_KEY) || 0);
      return Number.isFinite(v) ? v : 0;
    } catch { return 0; }
  });
  const [isManagePlanOpen, setIsManagePlanOpen] = useState(false);
  const [isLegalOpen, setIsLegalOpen] = useState(false);
  const [legalSlug, setLegalSlug] = useState<LegalDocSlug>('terms');
  const [authView, setAuthView] = useState<'landing' | 'login' | 'signup' | 'forgot'>('landing');
  const [isResetPasswordRoute, setIsResetPasswordRoute] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const pathname = window.location.pathname;
      const hash = window.location.hash;
      const search = window.location.search;
      return (
        pathname === '/reset-password' ||
        pathname.startsWith('/reset-password') ||
        hash.includes('type=recovery') ||
        search.includes('type=recovery')
      );
    }
    return false;
  });
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const showOnboarding = Boolean(
    session?.user &&
    !onboardingDismissed &&
    loadedLibraryUserId === session.user.id &&
    !isLibraryLoading &&
    !isTranscribing &&
    !transcribeProgress &&
    !selectedSongId &&
    songs.length === 0 &&
    libraryItems.length === 0 &&
    !isPricingOpen &&
    !userClipLimits.hasActivePlan &&
    session.user.user_metadata?.onboarding_done !== true &&
    (typeof window !== 'undefined' && localStorage.getItem(`aura_onboarding_done_${session.user.id}`) !== '1')
  );
  const [isDebugMode, setIsDebugMode] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      return params.get('debug') === '1' || window.location.hash.includes('debug');
    }
    return false;
  });
  const [diagnosticLogs, setDiagnosticLogs] = useState<Array<{ id: string; time: string; type: 'info' | 'success' | 'warn' | 'error'; message: string }>>([
    {
      id: 'init-1',
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      type: 'info',
      message: 'Mirelo Audio-to-MIDI Pro client initialized. Single authoritative audio.currentTime clock active.'
    }
  ]);

  // References & Direct DOM elements
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDropRef = useRef<HTMLDivElement | null>(null);
  const currentTimeMsRef = useRef<number>(0);

  // High-frequency direct DOM refs for buttery 60fps playback without React re-renders
  const timelineProgressRef = useRef<HTMLDivElement | null>(null);
  const timelineThumbRef = useRef<HTMLDivElement | null>(null);
  const scrubberInputRef = useRef<HTMLInputElement | null>(null);
  const timelineTimeTextRef = useRef<HTMLSpanElement | null>(null);
  const statusTimeTextRef = useRef<HTMLSpanElement | null>(null);
  const statusSecondsTextRef = useRef<HTMLSpanElement | null>(null);
  const headerChordTextRef = useRef<HTMLSpanElement | null>(null);
  const statusChordTextRef = useRef<HTMLSpanElement | null>(null);
  const statusActiveCountRef = useRef<HTMLSpanElement | null>(null);
  const statusActiveNotesListRef = useRef<HTMLSpanElement | null>(null);
  const lastDisplayedChordRef = useRef<string>('—');
  const lastDisplayedNotesKeyRef = useRef<string>('');
  const playerViewModeRef = useRef<'notes' | 'sheet-music' | 'hands-score'>(playerViewMode);
  playerViewModeRef.current = playerViewMode;
  const osmdCursorSyncRef = useRef<((timeMs: number) => void) | null>(null);
  const [isPlayerFullscreen, setIsPlayerFullscreen] = useState(false);
  const [isPlayerHorizontal, setIsPlayerHorizontal] = useState(false);
  const [isViewportPortrait, setIsViewportPortrait] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );
  const [isFullscreenControlsVisible, setIsFullscreenControlsVisible] = useState(false);
  const [showFullscreenHint, setShowFullscreenHint] = useState(false);
  const playerConsoleRef = useRef<HTMLDivElement | null>(null);
  const fullscreenHideTimerRef = useRef<number | null>(null);
  const lastFullscreenOverlayShownAtRef = useRef<number>(0);

  const isCssRotatedLandscape = isPlayerFullscreen && isPlayerHorizontal && isViewportPortrait;

  useEffect(() => {
    const updateOrientation = () => {
      setIsViewportPortrait(window.innerHeight > window.innerWidth);
    };
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);
    return () => {
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
    };
  }, []);

  const unlockScreenOrientation = useCallback(() => {
    try {
      const orientationApi = screen?.orientation as { unlock?: () => void } | undefined;
      orientationApi?.unlock?.();
    } catch {
      // Ignore unsupported orientation unlock
    }
  }, []);

  const tryLockLandscapeOrientation = useCallback(async () => {
    try {
      const orientationApi = screen?.orientation as { lock?: (orientation: string) => Promise<void> } | undefined;
      if (orientationApi && typeof orientationApi.lock === 'function') {
        await orientationApi.lock('landscape');
      }
    } catch {
      // iOS & non-fullscreen or embedded frames ignore lock(); CSS 90deg horizontal rotation takes over seamlessly.
    }
  }, []);

  const clearFullscreenHideTimer = useCallback(() => {
    if (fullscreenHideTimerRef.current !== null) {
      window.clearTimeout(fullscreenHideTimerRef.current);
      fullscreenHideTimerRef.current = null;
    }
  }, []);

  const scheduleFullscreenAutoHide = useCallback(() => {
    clearFullscreenHideTimer();
    if (!isPlayerFullscreen || !isPlaying || isMixerOpen) return;
    fullscreenHideTimerRef.current = window.setTimeout(() => {
      setIsFullscreenControlsVisible(false);
      fullscreenHideTimerRef.current = null;
    }, 3500);
  }, [clearFullscreenHideTimer, isPlayerFullscreen, isPlaying, isMixerOpen]);

  const bumpFullscreenOverlayTimer = useCallback(() => {
    if (!isPlayerFullscreen) return;
    scheduleFullscreenAutoHide();
  }, [isPlayerFullscreen, scheduleFullscreenAutoHide]);

  const handleFullscreenBoardTap = useCallback(() => {
    if (!isPlayerFullscreen) return;
    const now = Date.now();
    if (!isFullscreenControlsVisible) {
      lastFullscreenOverlayShownAtRef.current = now;
      setIsFullscreenControlsVisible(true);
      setShowFullscreenHint(false);
    } else if (now - lastFullscreenOverlayShownAtRef.current > 350) {
      clearFullscreenHideTimer();
      setIsFullscreenControlsVisible(false);
    }
  }, [isPlayerFullscreen, isFullscreenControlsVisible, clearFullscreenHideTimer]);

  const handleFullscreenBoardDoubleTap = useCallback(() => {
    if (!isPlayerFullscreen) return;
    lastFullscreenOverlayShownAtRef.current = Date.now();
    setIsFullscreenControlsVisible(true);
    setShowFullscreenHint(false);
  }, [isPlayerFullscreen]);

  const togglePlayerFullscreen = useCallback(async () => {
    const next = !isPlayerFullscreen;
    setIsPlayerFullscreen(next);
    if (next) {
      setIsFullscreenControlsVisible(false);
      setShowFullscreenHint(true);
    } else {
      clearFullscreenHideTimer();
      setIsPlayerHorizontal(false);
      setIsFullscreenControlsVisible(false);
      setShowFullscreenHint(false);
      unlockScreenOrientation();
    }
    try {
      const el = playerConsoleRef.current;
      if (next) {
        if (el && typeof el.requestFullscreen === 'function' && !document.fullscreenElement) {
          await el.requestFullscreen();
        }
      } else {
        if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
          await document.exitFullscreen();
        }
      }
    } catch {
      // Browser or embedded iframe may block native requestFullscreen; fixed full-viewport theater overlay remains active.
    }
  }, [isPlayerFullscreen, clearFullscreenHideTimer, unlockScreenOrientation]);

  const togglePlayerHorizontal = useCallback(async () => {
    if (!isPlayerFullscreen) {
      setIsPlayerFullscreen(true);
      setIsPlayerHorizontal(true);
      setIsFullscreenControlsVisible(false);
      setShowFullscreenHint(true);
      try {
        const el = playerConsoleRef.current;
        if (el && typeof el.requestFullscreen === 'function' && !document.fullscreenElement) {
          await el.requestFullscreen();
        }
      } catch {
        // Fallback to fixed viewport
      }
      await tryLockLandscapeOrientation();
      return;
    }

    const nextHorizontal = !isPlayerHorizontal;
    setIsPlayerHorizontal(nextHorizontal);
    if (nextHorizontal) {
      await tryLockLandscapeOrientation();
    } else {
      unlockScreenOrientation();
    }
  }, [isPlayerFullscreen, isPlayerHorizontal, tryLockLandscapeOrientation, unlockScreenOrientation]);

  useEffect(() => {
    if (activeTab !== 'player' && isPlayerFullscreen) {
      setIsPlayerFullscreen(false);
      setIsPlayerHorizontal(false);
      setIsFullscreenControlsVisible(false);
      setShowFullscreenHint(false);
      clearFullscreenHideTimer();
      unlockScreenOrientation();
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    }
  }, [activeTab, isPlayerFullscreen, clearFullscreenHideTimer, unlockScreenOrientation]);

  useEffect(() => {
    if (!isPlayerFullscreen || !showFullscreenHint) return;
    const hintTimer = window.setTimeout(() => {
      setShowFullscreenHint(false);
    }, 2400);
    return () => window.clearTimeout(hintTimer);
  }, [isPlayerFullscreen, showFullscreenHint]);

  useEffect(() => {
    if (isPlayerFullscreen && isFullscreenControlsVisible) {
      scheduleFullscreenAutoHide();
    } else {
      clearFullscreenHideTimer();
    }
    return () => clearFullscreenHideTimer();
  }, [isPlayerFullscreen, isFullscreenControlsVisible, isPlaying, isMixerOpen, scheduleFullscreenAutoHide, clearFullscreenHideTimer]);

  useEffect(() => {
    if (!isPlayerFullscreen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsPlayerFullscreen(false);
        setIsPlayerHorizontal(false);
        setIsFullscreenControlsVisible(false);
        setShowFullscreenHint(false);
        unlockScreenOrientation();
      }
    };
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) {
        setIsPlayerFullscreen(false);
        setIsPlayerHorizontal(false);
        setIsFullscreenControlsVisible(false);
        setShowFullscreenHint(false);
        unlockScreenOrientation();
      }
    };

    window.addEventListener('keydown', handleEsc);
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleEsc);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, [isPlayerFullscreen, unlockScreenOrientation]);

  useEffect(() => {
    shouldSnapCameraRef.current = true;
    const rafId = requestAnimationFrame(() => {
      renderTriggerRef.current?.();
    });
    return () => cancelAnimationFrame(rafId);
  }, [isPlayerFullscreen, isPlayerHorizontal, isViewportPortrait]);

  useEffect(() => {
    if (playerViewMode === 'notes' || playerViewMode === 'hands-score') {
      shouldSnapCameraRef.current = true;
      renderTriggerRef.current?.();
    } else if (playerViewMode === 'sheet-music') {
      osmdCursorSyncRef.current?.(currentTimeMsRef.current);
    }
  }, [playerViewMode]);
  const keyboardTrackRef = useRef<HTMLDivElement | null>(null);
  const cameraViewportRef = useRef<{ startCol: number; spanCols: number }>({ startCol: 0, spanCols: 36 });
  const shouldSnapCameraRef = useRef<boolean>(true);
  const lastActiveVisualKeysRef = useRef<Set<number>>(new Set());
  const renderTriggerRef = useRef<(() => void) | null>(null);
  const lastScrollAtRef = useRef<number>(0);

  // Sync ref with currentTimeMs state only when not playing to prevent resetting the clock backwards
  useEffect(() => {
    if (!isPlaying) {
      currentTimeMsRef.current = currentTimeMs;
      if (scrubberInputRef.current) {
        scrubberInputRef.current.value = String(Math.round(currentTimeMs));
      }
    }
  }, [currentTimeMs, isPlaying]);

  // Authoritative Audio Duration
  const [audioDurationSec, setAudioDurationSec] = useState<number | null>(null);

  // Mirelo MIDI File Debug State
  interface MidiDebugInfo {
    loaded: boolean;
    midiUrl: string | null;
    fileSize: number | null;
    numTracks: number;
    totalNotes: number;
    durationMs: number;
    ppq: number;
    tempo: number;
    trackNames: string[];
    firstNote: MIDINote | null;
    lastNote: MIDINote | null;
  }
  const [midiDebugInfo, setMidiDebugInfo] = useState<MidiDebugInfo | null>(null);

  const hasAutoRestoredSongRef = useRef<string | null>(null);
  const sessionUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    sessionUserIdRef.current = session?.user?.id || null;
  }, [session?.user?.id]);

  // Active song object
  const activeSong: Song | null = (selectedSongId ? songs.find(s => s.id === selectedSongId) : null) || songs[0] || null;

  const songsRef = useRef<Song[]>(songs);
  const activeSongRef = useRef<Song | null>(activeSong);
  const isTranscribingRef = useRef<boolean>(isTranscribing);
  songsRef.current = songs;
  activeSongRef.current = activeSong;
  isTranscribingRef.current = isTranscribing;

  // Reset the hands on/off choice when a different song loads (choice persists across view switches)
  useEffect(() => {
    setHandsUserOverride(null);
    setHandsPanelOpen(false);
  }, [selectedSongId]);

  // Reset selectedTrackIds every time a new song loads, so toggles never carry over
  const prevSelectedSongIdRef = useRef<string>(selectedSongId);
  useEffect(() => {
    if (prevSelectedSongIdRef.current !== selectedSongId) {
      prevSelectedSongIdRef.current = selectedSongId;
      if (activeSong && activeSong.tracks && activeSong.tracks.length > 0) {
        setSelectedTrackIds(getDefaultTrackIds(activeSong.tracks));
      } else {
        setSelectedTrackIds([]);
      }
    }
  }, [selectedSongId, activeSong]);

  // Authoritative duration: Derived directly from MIDI song metadata or note events
  const effectiveDurationMs = useMemo(() => {
    if (!activeSong) return 30000;
    if (activeSong.durationMs && activeSong.durationMs > 0) {
      return activeSong.durationMs;
    }
    return Math.max(1000, activeSong.notes && activeSong.notes.length > 0 ? activeSong.notes[activeSong.notes.length - 1].time + 2000 : 30000);
  }, [activeSong]);

  // Instrument count exactly as shown in the song header (activeSong.composer starts with
  // "<n> Instrument(s)" for imported/transcribed songs; absent count = single instrument).
  const instrumentCount = useMemo(() => {
    const m = /^\s*(\d+)\s+Instruments?\b/.exec(activeSong?.composer ?? '');
    if (m) return Math.max(1, parseInt(m[1], 10));
    // No count in the header string: fall back to tracks that actually carry notes.
    const noteTracks = activeSong?.tracks?.filter((t) => t.notes && t.notes.length > 0).length ?? 0;
    return Math.max(1, noteTracks);
  }, [activeSong]);
  const handsDefaultOn = instrumentCount <= HANDS_MAX_INSTRUMENTS_DEFAULT_ON;
  const handsVisible = handsUserOverride ?? handsDefaultOn;
  const handsKeyboardForced = playerViewMode === 'hands-score' && handsVisible;
  const effectiveKeyboardRange = handsKeyboardForced ? HANDS_KEYBOARD_VIEW : keyboardRange;
  const promoNowMs = Date.now();
  const promoRunning = isPromoRunning(promoNowMs);
  const promoEligible = !userClipLimits.hasActivePlan;
  const showPromoBar = promoRunning && promoEligible && promoNowMs >= promoDismissedUntil && !isPlayerFullscreen;
  const openPromoCheckout = () => {
    setCreditsPrompt(null);
    if (PROMO_CHECKOUT_URL) {
      window.open(PROMO_CHECKOUT_URL, '_blank', 'noopener,noreferrer');
    } else {
      openPricing('sale_banner');
    }
  };
  const ensureBillingPlans = useCallback(async (): Promise<BillingPlanRow[]> => {
    if (billingPlans && billingPlans.length > 0) return billingPlans;
    if (billingPlansPromiseRef.current) return billingPlansPromiseRef.current;
    billingPlansPromiseRef.current = (async () => {
      try {
        const { data, error } = await supabase
          .from('billing_plans')
          .select('tier, name, price_cents, monthly_credits, max_clip_seconds, sort_order, active')
          .eq('active', true)
          .order('sort_order', { ascending: true });
        if (error) throw error;
        const rows = (data || []) as BillingPlanRow[];
        setBillingPlans(rows);
        return rows;
      } catch {
        return [];
      }
    })();
    return billingPlansPromiseRef.current;
  }, [billingPlans]);

  const canAutoShowCreditsPrompt = (trigger: 'finished' | 'tab'): boolean => {
    try {
      if (sessionStorage.getItem(`credits_prompt_${trigger}_shown`) === '1') return false;
      const until = Number(localStorage.getItem(`credits_prompt_${trigger}_until`) || 0);
      return Date.now() >= until;
    } catch { return true; }
  };
  const markCreditsPromptShown = (trigger: 'finished' | 'tab') => {
    try {
      sessionStorage.setItem(`credits_prompt_${trigger}_shown`, '1');
      localStorage.setItem(`credits_prompt_${trigger}_until`, String(Date.now() + 24 * 60 * 60 * 1000));
    } catch {}
  };

  const maybeShowFinishedCreditsPrompt = useCallback(async () => {
    const bal = await fetchCreditBalanceRef.current();
    if (!isTrialUser && bal === 0 && canAutoShowCreditsPrompt('finished')) {
      setTimeout(() => {
        if (canAutoShowCreditsPrompt('finished')) {
          markCreditsPromptShown('finished');
          showCreditsPrompt({ kind: 'finished' });
        }
      }, 2000);
    }
  }, [isTrialUser]);

  useEffect(() => {
    if (creditsPrompt) void ensureBillingPlans();
  }, [creditsPrompt, ensureBillingPlans]);

  useEffect(() => {
    if (activeTab !== 'transcriber' || isCreditBalanceLoading) return;
    if (isTrialUser) return;
    if (creditBalance === 0 && canAutoShowCreditsPrompt('tab')) {
      markCreditsPromptShown('tab');
      setShowTabCreditsCard(true);
      trackEvent('credits_prompt_shown', { trigger: 'transcribe_tab', sale_active: isPromoRunning() });
      void ensureBillingPlans();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, creditBalance, isCreditBalanceLoading]);

  const promptTriggerOf = (kind: 'out' | 'finished' | 'clip'): string =>
    kind === 'finished' ? 'last_credit' : kind === 'clip' ? 'clip_limit' : 'upload_gate';

  const showCreditsPrompt = (prompt: { kind: 'out' | 'finished' | 'clip'; durationSec?: number }) => {
    setCreditsPrompt(prompt);
    trackEvent('credits_prompt_shown', { trigger: promptTriggerOf(prompt.kind), sale_active: isPromoRunning() });
  };

  const dismissCreditsPrompt = () => {
    if (creditsPrompt) {
      trackEvent('credits_prompt_dismissed', { trigger: promptTriggerOf(creditsPrompt.kind) });
    }
    setCreditsPrompt(null);
  };

  const oneCreditNotedRef = useRef(false);
  useEffect(() => {
    if (creditBalance === 1 && !oneCreditNotedRef.current) {
      oneCreditNotedRef.current = true;
      trackEvent('credits_prompt_shown', { trigger: 'one_credit_left', sale_active: isPromoRunning() });
    }
  }, [creditBalance]);

  const headerPillNotedRef = useRef(false);
  useEffect(() => {
    if (session && creditBalance === 0 && !headerPillNotedRef.current) {
      headerPillNotedRef.current = true;
      trackEvent('credits_prompt_shown', { trigger: 'header_pill', sale_active: isPromoRunning() });
    }
  }, [session, creditBalance]);

  const openCheckoutForTier = (tier: string) => {
    if (creditsPrompt) {
      trackEvent('credits_plan_tapped', { tier, trigger: promptTriggerOf(creditsPrompt.kind), sale_active: isPromoRunning() });
    }
    setCreditsPrompt(null);
    setPendingCheckoutTier(tier);
    openPricing('credits_modal');
  };

  const dismissPromoBar = () => {
    const until = Date.now() + PROMO_DISMISS_MS;
    setPromoDismissedUntil(until);
    try { localStorage.setItem(PROMO_DISMISS_KEY, String(until)); } catch {}
  };
  // Small hand-icon button (same pattern/style as the Mixer settings button): badge dot when hands
  // are off; tap opens a small panel (explanation only when the song defaults hands off) and tap
  // again / tap outside closes it. Closed = nothing rendered over keyboard or notes.
  const handsSettingsControl = (
    <div className="relative">
      <button
        type="button"
        onClick={() => setHandsPanelOpen(prev => !prev)}
        aria-label="Hands settings"
        aria-expanded={handsPanelOpen}
        title="Hands settings"
        className={`relative min-h-[36px] min-w-[36px] px-2 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
          handsPanelOpen
            ? 'bg-[#c5a059]/15 border-[#c5a059]/40 text-[#d8ba7f]'
            : 'bg-[#16161a] border-white/[0.08] text-[#a8a398] hover:text-[#f5f2ec] hover:border-white/[0.16]'
        }`}
      >
        <Hand className="w-4 h-4" />
        {!handsVisible && (
          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-amber-400 border border-[#0c0c0e]" />
        )}
      </button>
      {handsPanelOpen && (
        <>
          <button
            type="button"
            aria-hidden="true"
            tabIndex={-1}
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setHandsPanelOpen(false)}
          />
          <div className="absolute right-0 bottom-full mb-2 z-50 w-64 rounded-xl border border-white/[0.08] bg-[#141419] p-3 shadow-2xl">
            {!handsDefaultOn && (
              <p className="text-[11px] leading-snug text-[#a8a398] mb-2.5">
                Hands are off for songs with more than {HANDS_MAX_INSTRUMENTS_DEFAULT_ON} instruments, because there are more notes than two hands can play.
              </p>
            )}
            <label className="flex items-center justify-between gap-2 text-xs text-[#ede8df] cursor-pointer">
              <span>{handsDefaultOn ? 'Show hands' : 'Show hands anyway (may look unrealistic)'}</span>
              <input
                type="checkbox"
                checked={handsVisible}
                onChange={(e) => setHandsUserOverride(e.target.checked)}
                className="accent-[#c5a059] h-4 w-4 cursor-pointer shrink-0"
              />
            </label>
          </div>
        </>
      )}
    </div>
  );
  // Rule diagnostics (also exposed for automated checks): received count must match the header.
  useEffect(() => {
    const info = {
      songId: selectedSongId,
      composer: activeSong?.composer ?? null,
      headerCount: /^\s*(\d+)\s+Instruments?\b/.exec(activeSong?.composer ?? '')?.[1] ?? null,
      instrumentCount,
      noteBearingTracks: activeSong?.tracks?.filter((t) => t.notes && t.notes.length > 0).length ?? 0,
      totalTracks: activeSong?.tracks?.length ?? 0,
      handsDefaultOn,
      handsUserOverride,
      handsVisible,
      threshold: HANDS_MAX_INSTRUMENTS_DEFAULT_ON,
    };
    console.info('[HandsRule]', JSON.stringify(info));
    (window as unknown as { __handsRule?: typeof info }).__handsRule = info;
  }, [selectedSongId, activeSong, instrumentCount, handsDefaultOn, handsUserOverride, handsVisible]);

  // Derive track-filtered MIDI note events (untransposed) so SynchronizedAudioPlayer handles transposition losslessly once
  const rawActiveNotes = useMemo<MIDINote[]>(() => {
    if (!activeSong) return [];
    let raw: MIDINote[] = [];
    if (activeSong.tracks && activeSong.tracks.length > 0 && selectedTrackIds.length > 0) {
      const hasMatchingTrack = activeSong.tracks.some(t => selectedTrackIds.includes(t.id));
      if (hasMatchingTrack) {
        raw = activeSong.tracks
          .filter(t => selectedTrackIds.includes(t.id))
          .flatMap(t => t.notes || [])
          .filter(n => n.note >= 0 && n.note <= 127 && n.duration > 0);
      }
    }

    if (raw.length === 0) {
      raw = activeSong.notes || [];
    }

    return [...raw].sort((a, b) => a.time - b.time);
  }, [activeSong, selectedTrackIds]);

  // Keep SynchronizedAudioPlayer synced with active song and track selections
  useEffect(() => {
    if (!activeSong) return;
    const syncId = activeSong.songDbId || activeSong.jobId || activeSong.id;
    const currentPlayerSongId = synchronizedPlayer.getCurrentSongId();

    // If songDbId was just backfilled onto an active jobId session, promote the ID without resetting audio
    if (activeSong.jobId && activeSong.songDbId && currentPlayerSongId === activeSong.jobId) {
      synchronizedPlayer.promoteSongId(activeSong.jobId, activeSong.songDbId);
      synchronizedPlayer.setMidiNotes(rawActiveNotes, effectiveDurationMs / 1000);
      return;
    }

    if (currentPlayerSongId !== syncId) {
      synchronizedPlayer.loadSong({
        songId: syncId,
        audioUrl: activeSong.audioUrl,
        midiNotes: rawActiveNotes,
        durationSec: effectiveDurationMs / 1000,
        initialSettings: activeSong.settings,
      }).catch((err) => {
        console.warn('[SynchronizedPlayer] loadSong effect notice:', err?.message);
      });
    } else {
      synchronizedPlayer.setMidiNotes(rawActiveNotes, effectiveDurationMs / 1000);
    }
  }, [activeSong, rawActiveNotes, effectiveDurationMs]);

  // Derive transposed MIDI note events sorted chronologically for visual waterfall rendering
  const activeNotes = useMemo<MIDINote[]>(() => {
    if (transpose === 0) return rawActiveNotes;
    return rawActiveNotes.map(note => ({
      ...note,
      note: Math.max(21, Math.min(108, note.note + transpose))
    }));
  }, [rawActiveNotes, transpose]);

  // Precalculate max note duration for bounded visible search window
  const maxNoteDuration = useMemo(() => {
    let maxDur = 1000;
    for (let i = 0; i < activeNotes.length; i++) {
      if (activeNotes[i].duration > maxDur) maxDur = activeNotes[i].duration;
    }
    return Math.min(15000, maxDur);
  }, [activeNotes]);

  const allChords = useMemo(() => {
    return activeSong?.chords || activeTranscription?.chords || [];
  }, [activeSong?.chords, activeTranscription?.chords]);

  const currentlyActiveNotes = useMemo(() => {
    if (activeNotes.length === 0) return [];
    const curTime = currentTimeMs;
    const result: MIDINote[] = [];
    let low = 0, high = activeNotes.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (activeNotes[mid].time < curTime - maxNoteDuration) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < activeNotes.length; i++) {
      const n = activeNotes[i];
      if (n.time > curTime) break;
      if (curTime < n.time + n.duration) {
        result.push(n);
      }
    }
    return result;
  }, [activeNotes, currentTimeMs, maxNoteDuration]);

  const currentlyActiveChord = useMemo(() => {
    return allChords.find(c => currentTimeMs >= c.time && currentTimeMs < (c.time + c.duration)) || null;
  }, [allChords, currentTimeMs]);

  const timelineNoteTicks = useMemo(() => {
    if (activeNotes.length === 0 || activeNotes.length >= 500) return [];
    const dur = effectiveDurationMs || 1;
    return activeNotes.slice(0, 150).map((n) => Math.min(100, Math.max(0, (n.time / dur) * 100)));
  }, [activeNotes, effectiveDurationMs]);

  const timelineChordTicks = useMemo(() => {
    if (allChords.length === 0) return [];
    const dur = effectiveDurationMs || 1;
    return allChords.map((c) => ({
      leftPct: Math.min(100, Math.max(0, (c.time / dur) * 100)),
      title: `Chord: ${c.chord} at ${(c.time / 1000).toFixed(2)}s`,
    }));
  }, [allChords, effectiveDurationMs]);

  // Handle parsing & loading real binary .mid file
  const handleParseAndLoadMidiFile = async (midiUrlToUse?: string) => {
    const url = midiUrlToUse || activeSong?.rawMidiUrl || activeTranscription?.rawMidiUrl;
    addDiagnosticLog('info', '[MIDI Pipeline] Fetching and parsing binary .mid file...');

    try {
      let arrayBuffer: ArrayBuffer;
      const filename = activeSong?.title || 'Transcription';

      if (url) {
        addDiagnosticLog('info', `[MIDI Pipeline] Downloading binary MIDI from URL: ${url}`);
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status} fetching .mid file from ${url}`);
        arrayBuffer = await res.arrayBuffer();

        const uint8 = new Uint8Array(arrayBuffer);
        const isMThd = uint8.length >= 14 && uint8[0] === 0x4D && uint8[1] === 0x54 && uint8[2] === 0x68 && uint8[3] === 0x64;
        if (!isMThd) {
          throw new Error('Downloaded file is not a valid Standard MIDI File (expected header signature "MThd").');
        }
      } else if (activeSong && activeSong.notes.length > 0) {
        addDiagnosticLog('info', '[MIDI Pipeline] Encoding standard Format 0 binary MIDI buffer from current score...');
        arrayBuffer = createMIDIFileBuffer(activeSong.notes, activeSong.bpm, activeSong.title);
      } else {
        throw new Error('No score loaded to parse or encode MIDI.');
      }

      const parsed = parseMIDIFile(arrayBuffer, filename);
      addDiagnosticLog('success', `[MIDI Pipeline] Successfully parsed .mid file! ${parsed.notes.length} notes, ${parsed.numTracks} tracks, ${parsed.ppq} PPQ, ${parsed.fileSize} bytes.`);

      const firstNote = parsed.notes.length > 0 ? parsed.notes[0] : null;
      const lastNote = parsed.notes.length > 0 ? parsed.notes[parsed.notes.length - 1] : null;

      const debugData: MidiDebugInfo = {
        loaded: true,
        midiUrl: url || 'Internal Binary MIDI Buffer',
        fileSize: parsed.fileSize,
        numTracks: parsed.numTracks,
        totalNotes: parsed.notes.length,
        durationMs: parsed.durationMs,
        ppq: parsed.ppq,
        tempo: parsed.bpm,
        trackNames: parsed.trackNames,
        firstNote,
        lastNote,
      };
      setMidiDebugInfo(debugData);

      const newSong: Song = {
        id: `mirelo-midi-${Date.now()}`,
        title: `Parsed MIDI — ${parsed.title}`,
        composer: `${parsed.numTracks} ${parsed.numTracks === 1 ? 'Instrument' : 'Instruments'} · MIDI Score`,
        difficulty: parsed.notes.length > 200 ? 'Advanced' : 'Intermediate',
        genre: 'Imported Score',
        durationMs: parsed.durationMs,
        notes: parsed.notes,
        bpm: parsed.bpm,
        tracks: parsed.tracks.map(t => ({
          id: t.id,
          name: t.name,
          instrument: t.instrument,
          notes: t.notes,
        })),
        rawMidiUrl: url,
      };

      setSongs(prev => [newSong, ...prev.filter(s => s.id !== newSong.id)]);
      setSelectedSongId(newSong.id);
      setCurrentTimeMs(0);
      currentTimeMsRef.current = 0;
      setIsPlaying(false);
      notesScheduledTracker.current.clear();
      synthInstance.silenceAll();

      addDiagnosticLog('success', `[MIDI Pipeline] Loaded parsed .mid score into player! Built-in MIDI sounds ready.`);
    } catch (err: any) {
      addDiagnosticLog('error', `[MIDI Pipeline Error] ${err.message}`);
      alert("Couldn't open your MIDI. Please try again.");
    }
  };

  const handleOpenMireloMidiInStudio = async (targetJobId?: string) => {
    const jobId = targetJobId || activeTranscription?.metadata?.jobId || activeJobId;
    if (!jobId) {
      alert("No active transcription found.");
      return;
    }

    const title = activeTranscription?.title || 'Transcribed Audio';
    addDiagnosticLog('info', `[Mirelo MIDI Import] Downloading exact binary .mid file from /api/transcribe/midi-file/${jobId}...`);

    try {
      const res = await authFetch(`/api/transcribe/midi-file/${encodeURIComponent(jobId)}`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: Failed to retrieve binary .mid file from server`);
      }

      let arrayBuffer = await res.arrayBuffer();
      addDiagnosticLog('success', `[Mirelo MIDI Import] Downloaded ${arrayBuffer.byteLength} bytes. Verifying MIDI header signature...`);

      const uint8 = new Uint8Array(arrayBuffer);
      const isMThd = uint8.length >= 14 && uint8[0] === 0x4D && uint8[1] === 0x54 && uint8[2] === 0x68 && uint8[3] === 0x64;

      if (!isMThd) {
        addDiagnosticLog('warn', `[Mirelo MIDI Import] Invalid MIDI signature in response. Rebuilding valid standard Format 0 .mid binary from transcription notes...`);
        const clientNotes = activeTranscription?.notes || [];
        if (clientNotes.length > 0) {
          const midiNotes = normalizedNotesToMIDINotes(clientNotes);
          arrayBuffer = createMIDIFileBuffer(midiNotes, activeTranscription?.tempo || 120, title);
        } else {
          throw new Error('Retrieved invalid MIDI file signature and no notes are loaded to rebuild fallback.');
        }
      }

      const parsed = parseMIDIFile(arrayBuffer, `${title}.mid`);
      addDiagnosticLog('success', `[Mirelo MIDI Import] Existing MIDI parser successfully parsed file! ${parsed.notes.length} notes, ${parsed.numTracks} tracks, ${parsed.ppq} PPQ, duration ${(parsed.durationMs / 1000).toFixed(2)}s.`);

      const newSong: Song = {
        id: `transcribed-${jobId}-${Date.now()}`,
        title: parsed.title && parsed.title !== 'transcription' ? parsed.title : (title !== 'Transcribed Audio' ? title : 'Transcribed Audio'),
        composer: `${parsed.numTracks || 1} ${parsed.numTracks === 1 ? 'Instrument' : 'Instruments'} · Audio to MIDI`,
        difficulty: parsed.notes.length > 200 ? 'Advanced' : 'Intermediate',
        genre: 'Transcribed Score',
        durationMs: parsed.durationMs,
        notes: parsed.notes,
        bpm: parsed.bpm,
        tracks: parsed.tracks.map(t => ({
          id: t.id,
          name: t.name,
          instrument: t.instrument,
          notes: t.notes,
        })),
        rawMidiUrl: `/api/transcribe/midi-file/${jobId}`,
      };

      if (newSong.tracks && newSong.tracks.length > 0) {
        setSelectedTrackIds(getDefaultTrackIds(newSong.tracks));
      }

      setSongs(prev => [newSong, ...prev.filter(s => s.id !== newSong.id)]);
      setSelectedSongId(newSong.id);
      setActiveTab('player');
      setCurrentTimeMs(0);
      currentTimeMsRef.current = 0;
      setIsPlaying(false);
      notesScheduledTracker.current.clear();
      synthInstance.silenceAll();

      addDiagnosticLog('success', `[Mirelo MIDI Import] Successfully loaded Mirelo .mid file into Falling-Note Player!`);
    } catch (err: any) {
      addDiagnosticLog('error', `[Mirelo MIDI Import Error] ${err.message}`);
      alert("Couldn't open your MIDI. Please try again.");
    }
  };

  const handleDownloadMireloMidiDirect = async (targetJobId?: string) => {
    const rawId = targetJobId || activeTranscription?.metadata?.jobId || activeJobId;
    const jobId = cleanJobId(rawId);
    if (!jobId) {
      alert("No active transcription found.");
      return;
    }

    try {
      addDiagnosticLog('info', `[Mirelo MIDI Download] Fetching binary MIDI stream from /api/transcribe/download-midi?jobId=${jobId}...`);
      const url = `/api/transcribe/download-midi?jobId=${encodeURIComponent(jobId)}`;
      const res = await authFetch(url);
      
      if (!res.ok) {
        let errText = '';
        try {
          const jsonErr = await res.json();
          errText = jsonErr.error || JSON.stringify(jsonErr);
        } catch (_) {
          errText = await res.text();
        }
        throw new Error(`HTTP ${res.status}: ${errText}`);
      }

      const blob = await res.blob();
      const arrayBuffer = await blob.arrayBuffer();
      const uint8 = new Uint8Array(arrayBuffer);

      // Verify MThd binary header signature
      const isMThd = uint8.length >= 4 && uint8[0] === 0x4D && uint8[1] === 0x54 && uint8[2] === 0x68 && uint8[3] === 0x64;
      if (!isMThd) {
        const preview = new TextDecoder().decode(uint8.subarray(0, 100));
        throw new Error(`Invalid binary header signature: expected "MThd" (0x4D 0x54 0x68 0x64), received "${preview.slice(0, 20)}"`);
      }

      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      const cleanTitle = (activeTranscription?.title || activeSong?.title || '')
        .replace(/[/\\:*?"<>|]/g, '')
        .trim();
      const downloadName = cleanTitle ? `${cleanTitle}.mid` : 'Transcription.mid';
      link.download = downloadName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);

      addDiagnosticLog('success', `[Mirelo MIDI Download] Validated binary MThd signature (${arrayBuffer.byteLength} bytes). Download started: ${downloadName}`);
    } catch (err: any) {
      addDiagnosticLog('error', `[Mirelo MIDI Download Error] ${err.message}`);
      alert("Couldn't download your MIDI. Please try again.");
    }
  };

  const handleDownloadMidiFile = async () => {
    if (!activeSong) return;
    try {
      let arrayBuffer: ArrayBuffer;
      const filename = `${activeSong.title.replace(/[^a-zA-Z0-9_-]/g, '_')}.mid`;

      if (activeSong.rawMidiUrl) {
        const res = await fetch(activeSong.rawMidiUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status} downloading MIDI`);
        arrayBuffer = await res.arrayBuffer();
      } else {
        arrayBuffer = createMIDIFileBuffer(activeSong.notes, activeSong.bpm, activeSong.title);
      }

      const blob = new Blob([arrayBuffer], { type: 'audio/midi' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);

      addDiagnosticLog('success', `[MIDI Download] Saved ${filename} (${arrayBuffer.byteLength} bytes)`);
    } catch (err: any) {
      addDiagnosticLog('error', `[MIDI Download Error] ${err.message}`);
    }
  };

  // Step & Jump Inspection Handlers
  const handleStepForward100ms = () => {
    const newMs = Math.min(effectiveDurationMs, currentTimeMsRef.current + 100);
    setCurrentTimeMs(newMs);
    currentTimeMsRef.current = newMs;
    notesScheduledTracker.current.clear();
    synthInstance.silenceAll();
    if (renderTriggerRef.current) renderTriggerRef.current();
  };

  const handleStepBackward100ms = () => {
    const newMs = Math.max(0, currentTimeMsRef.current - 100);
    setCurrentTimeMs(newMs);
    currentTimeMsRef.current = newMs;
    notesScheduledTracker.current.clear();
    synthInstance.silenceAll();
    if (renderTriggerRef.current) renderTriggerRef.current();
  };

  const handleJumpNextChord = () => {
    if (allChords.length === 0) return;
    const curMs = currentTimeMsRef.current;
    const target = allChords.find(c => c.time > curMs + 25);
    if (target) {
      setCurrentTimeMs(target.time);
      currentTimeMsRef.current = target.time;
      notesScheduledTracker.current.clear();
      synthInstance.silenceAll();
      if (renderTriggerRef.current) renderTriggerRef.current();
    }
  };

  const handleJumpPrevChord = () => {
    if (allChords.length === 0) return;
    const curMs = currentTimeMsRef.current;
    let targetTime = 0;
    for (let i = allChords.length - 1; i >= 0; i--) {
      if (allChords[i].time < curMs - 25) {
        targetTime = allChords[i].time;
        break;
      }
    }
    setCurrentTimeMs(targetTime);
    currentTimeMsRef.current = targetTime;
    notesScheduledTracker.current.clear();
    synthInstance.silenceAll();
    if (renderTriggerRef.current) renderTriggerRef.current();
  };

  const handleJumpNextNote = () => {
    if (activeNotes.length === 0) return;
    const curMs = currentTimeMsRef.current;
    const target = activeNotes.find(n => n.time > curMs + 15);
    if (target) {
      setCurrentTimeMs(target.time);
      currentTimeMsRef.current = target.time;
      notesScheduledTracker.current.clear();
      synthInstance.silenceAll();
      if (renderTriggerRef.current) renderTriggerRef.current();
    }
  };

  const handleJumpPrevNote = () => {
    if (activeNotes.length === 0) return;
    const curMs = currentTimeMsRef.current;
    let targetTime = 0;
    for (let i = activeNotes.length - 1; i >= 0; i--) {
      if (activeNotes[i].time < curMs - 15) {
        targetTime = activeNotes[i].time;
        break;
      }
    }
    setCurrentTimeMs(targetTime);
    currentTimeMsRef.current = targetTime;
    notesScheduledTracker.current.clear();
    synthInstance.silenceAll();
    if (renderTriggerRef.current) renderTriggerRef.current();
  };

  // Comprehensive Mirelo Experimental Diagnostic Data Structures
  const diagnosticTargetNotes = useMemo<MIDINote[]>(() => {
    if (activeNotes.length > 0) return activeNotes;
    if (activeTranscription?.notes && activeTranscription.notes.length > 0) {
      return normalizedNotesToMIDINotes(activeTranscription.notes);
    }
    return [];
  }, [activeNotes, activeTranscription]);

  const diagnosticStats = useMemo(() => {
    const notes = diagnosticTargetNotes;
    const chords = activeSong?.chords || activeTranscription?.chords || [];
    const numTracks = activeSong?.tracks?.length 
      || activeTranscription?.tracks?.length 
      || 1;
    const selectedTrack = selectedTrackIds.length > 0 
      ? selectedTrackIds.join(', ') 
      : 'All Stems / Primary Piano';
    const totalNotes = notes.length;
    const totalChords = chords.length;
    const first10 = notes.slice(0, 10);
    const last5 = notes.length > 5 ? notes.slice(-5) : notes;
    const first10Chords = chords.slice(0, 10);

    const minPitch = notes.length > 0 ? Math.min(...notes.map(n => n.note)) : 0;
    const maxPitch = notes.length > 0 ? Math.max(...notes.map(n => n.note)) : 0;
    const minStart = notes.length > 0 ? Math.min(...notes.map(n => n.time)) : 0;
    const maxStart = notes.length > 0 ? Math.max(...notes.map(n => n.time)) : 0;
    const originalAudioDurationMs = Math.round(((transcribeFile?.durationSec || audioDurationSec || 0)) * 1000);
    const mireloDurationMs = activeTranscription?.durationMs || activeSong?.durationMs || (notes.length > 0 ? maxStart + 1000 : 0);

    const isPitchRealistic = minPitch >= 21 && maxPitch <= 108;
    const isDurationRealistic = notes.every(n => n.duration >= 30 && n.duration <= 25000);
    const isSequential = notes.every((n, i) => i === 0 || n.time >= notes[i - 1].time - 50);

    return {
      numTracks,
      selectedTrack,
      totalNotes,
      totalChords,
      chords,
      first10,
      last5,
      first10Chords,
      minPitch,
      maxPitch,
      minStart,
      maxStart,
      originalAudioDurationMs,
      mireloDurationMs,
      isPitchRealistic,
      isDurationRealistic,
      isSequential,
      isRealisticPerformance: totalNotes > 0 && isPitchRealistic && isDurationRealistic && isSequential,
    };
  }, [diagnosticTargetNotes, activeSong, activeTranscription, selectedTrackIds, audioDurationSec]);

  // Keep diagnosticStats available for optional debug inspector without allocating console tables on song change

  // Experimental Test Runner States
  const [testStatus, setTestStatus] = useState<string>('Ready for test');
  const [activeTestName, setActiveTestName] = useState<'none' | 'chord' | 'mirelo-notes'>('none');

  const handleRunTestChord = async () => {
    setActiveTestName('chord');
    setTestStatus('Sounding C Major Chord (C4=60, E4=64, G4=67) for 1.0s...');
    addDiagnosticLog('info', '[Test 1: C Major Chord] Triggering MIDI notes 60, 64, 67 for 1.0s...');

    dispatchActiveVisualKeys(new Set([60, 64, 67]));

    const res = await synthInstance.playTestCMajorChord();
    setTestStatus(res.details);
    addDiagnosticLog(res.success ? 'success' : 'error', `[Test 1] ${res.details} (AudioContext: ${res.state})`);

    setTimeout(() => {
      dispatchActiveVisualKeys(new Set(activeComputerKeys.current));
      setActiveTestName('none');
    }, 1100);
  };

  const handleRunTestMireloNotes = async () => {
    const notesToTest = diagnosticStats.first10;
    if (notesToTest.length === 0) {
      setTestStatus('No notes loaded in score to play.');
      addDiagnosticLog('warn', '[Test 2] No notes loaded to play.');
      return;
    }

    setActiveTestName('mirelo-notes');
    setTestStatus(`Playing first ${notesToTest.length} Mirelo notes directly through audio engine...`);
    addDiagnosticLog('info', `[Test 2: Mirelo Notes] Scheduling first ${notesToTest.length} notes (bypassing animation & scheduler)...`);

    const res = await synthInstance.playManualNotesSequence(
      notesToTest,
      (pitch) => {
        const next = new Set(lastActiveVisualKeysRef.current);
        next.add(pitch);
        lastActiveVisualKeysRef.current = next;
        dispatchActiveVisualKeys(next);
      },
      (pitch) => {
        const next = new Set(lastActiveVisualKeysRef.current);
        next.delete(pitch);
        lastActiveVisualKeysRef.current = next;
        dispatchActiveVisualKeys(next);
      },
      () => {
        dispatchActiveVisualKeys(new Set(activeComputerKeys.current));
        setActiveTestName('none');
        setTestStatus(`Completed playback of first ${notesToTest.length} Mirelo notes.`);
        addDiagnosticLog('success', `[Test 2] Manual playback of ${notesToTest.length} notes finished.`);
      }
    );

    setTestStatus(res.details);
    addDiagnosticLog(res.success ? 'success' : 'error', `[Test 2] ${res.details}`);
  };

  const handleStopManualTest = () => {
    synthInstance.stopManualNotesSequence();
    dispatchActiveVisualKeys(new Set(activeComputerKeys.current));
    setActiveTestName('none');
    setTestStatus('Test stopped.');
    addDiagnosticLog('info', 'Manual test playback stopped.');
  };

  // Dedicated 6.0s Mirelo Audio Clock Sync Verification Test Suite (0.0s C4, 1.5s E4, 3.0s G4, 4.5s C5)
  const handleRunSyncVerificationSuite = async () => {
    addDiagnosticLog('info', '[Sync Test] Building 6.0s Clock Sync Verification Suite (Tones: 0.0s C4, 1.5s E4, 3.0s G4, 4.5s C5)...');
    try {
      const suite = await createSyncVerificationSuite();
      setSongs(prev => [suite.song, ...prev.filter(s => s.id !== suite.song.id)]);
      setSelectedSongId(suite.song.id);
      setActiveTranscription(suite.transcription);
      setSelectedTrackIds(['track-sync-primary']);
      setActiveTab('player');
      setCurrentTimeMs(0);
      setIsPlaying(false);
      dispatchActiveVisualKeys(new Set(activeComputerKeys.current));

      setTestStatus('6.0s Clock Sync Verification Suite loaded. Press Play to verify perfect timestamp alignment.');
      addDiagnosticLog('success', '[Sync Test] 6.0s Clock Sync Verification Suite loaded! Synthesizer is locked to the visual waterfall.');
    } catch (err: any) {
      addDiagnosticLog('error', `Failed to initialize sync suite: ${err.message}`);
    }
  };



  // Timing tracking refs for RAF loop
  const requestRef = useRef<number | null>(null);
  const previousTimeRef = useRef<number | null>(null);
  const lastScheduledTimeMs = useRef<number>(0);
  const notesScheduledTracker = useRef<Set<string>>(new Set());

  // Particles for canvas
  const particlesRef = useRef<Particle[]>([]);
  const gradientCacheRef = useRef<{ h: number; dpr: number; themeId: string; smoky: CanvasGradient; mono: CanvasGradient; glow: CanvasGradient } | null>(null);
  const starCacheRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const rainSeedsRef = useRef<Array<{ x: number; yOff: number; len: number; spd: number; a: number }> | null>(null);
  const ambientDustRef = useRef<Array<{ x: number; y: number; vy: number; vx: number; size: number; alpha: number }>>(
    Array.from({ length: 34 }, () => ({
      x: Math.random(),
      y: Math.random(),
      vy: 0.0005 + Math.random() * 0.001,
      vx: (Math.random() - 0.5) * 0.0004,
      size: 0.8 + Math.random() * 1.8,
      alpha: 0.22 + Math.random() * 0.55,
    }))
  );

  const instrumentRef = useRef<InstrumentType>(instrument);
  instrumentRef.current = instrument;
  const secondaryInstrumentRef = useRef<InstrumentType | null>(secondaryInstrument);
  secondaryInstrumentRef.current = secondaryInstrument;

  // Subscribe to sample loading states and unlock audio + preload current instrument on first gesture
  useEffect(() => {
    const unsubscribe = synthInstance.subscribeLoading((loading, id) => {
      setLoadingInstrument(id);
      const activeLoading =
        synthInstance.isInstrumentLoading(instrumentRef.current) ||
        (secondaryInstrumentRef.current ? synthInstance.isInstrumentLoading(secondaryInstrumentRef.current) : false);
      setIsLoadingSamples(loading ? true : activeLoading);
    });

    const unlockOnGesture = () => {
      synthInstance.unlockAudio();
      window.removeEventListener('pointerdown', unlockOnGesture);
      window.removeEventListener('keydown', unlockOnGesture);
      window.removeEventListener('touchstart', unlockOnGesture);
    };

    window.addEventListener('pointerdown', unlockOnGesture, { passive: true });
    window.addEventListener('keydown', unlockOnGesture, { passive: true });
    window.addEventListener('touchstart', unlockOnGesture, { passive: true });

    return () => {
      unsubscribe();
      window.removeEventListener('pointerdown', unlockOnGesture);
      window.removeEventListener('keydown', unlockOnGesture);
      window.removeEventListener('touchstart', unlockOnGesture);
      synchronizedPlayer.destroy();
      synthInstance.stopManualNotesSequence();
    };
  }, []);

  // Synchronize synth settings
  useEffect(() => {
    synthInstance.setVolume(isMuted ? 0 : volume);
  }, [volume, isMuted]);

  useEffect(() => {
    synthInstance.setOriginalAudioVolume(originalAudioVolume);
  }, [originalAudioVolume]);

  useEffect(() => {
    synthInstance.setMidiVolume(midiVolume);
  }, [midiVolume]);

  useEffect(() => {
    synthInstance.setOriginalAudioMuted(isOriginalAudioMuted);
  }, [isOriginalAudioMuted]);

  useEffect(() => {
    synthInstance.setMidiMuted(isMidiMuted);
  }, [isMidiMuted]);

  useEffect(() => {
    synchronizedPlayer.setSyncEnabled(syncMode === 'sync');
  }, [syncMode]);

  useEffect(() => {
    synchronizedPlayer.setTempo(tempoScale);
  }, [tempoScale]);

  useEffect(() => {
    synchronizedPlayer.setTranspose(transpose);
  }, [transpose]);

  // Transposition is applied directly at the MIDI note-event level across visualization and audio playback
  useEffect(() => {
    synthInstance.transpose = 0;
  }, []);

  useEffect(() => {
    synthInstance.setInstrument(instrument);
    setIsLoadingSamples(
      synthInstance.isInstrumentLoading(instrument) ||
        (secondaryInstrument ? synthInstance.isInstrumentLoading(secondaryInstrument) : false)
    );
  }, [instrument, secondaryInstrument]);

  useEffect(() => {
    synthInstance.setSecondaryInstrument(secondaryInstrument);
    setIsLoadingSamples(
      synthInstance.isInstrumentLoading(instrument) ||
        (secondaryInstrument ? synthInstance.isInstrumentLoading(secondaryInstrument) : false)
    );
  }, [secondaryInstrument, instrument]);

  useEffect(() => {
    synthInstance.setLayerBalance(layerBalance);
  }, [layerBalance]);

  useEffect(() => {
    synthInstance.setSustain(sustain);
  }, [sustain]);

  useEffect(() => {
    synthInstance.setRelease(release);
  }, [release]);

  useEffect(() => {
    synthInstance.setReverbWet(reverbWet);
  }, [reverbWet]);

  useEffect(() => {
    synthInstance.setReverbDry(reverbDry);
  }, [reverbDry]);

  useEffect(() => {
    synthInstance.setPreDelay(preDelayMs);
  }, [preDelayMs]);

  useEffect(() => {
    synthInstance.setCalibrationEnabled(calibrationEnabled);
  }, [calibrationEnabled]);

  // Auto-persist user settings to songs.settings JSONB in database
  useEffect(() => {
    if (!activeSong?.songDbId) return;
    const timer = setTimeout(() => {
      authFetch(`/api/songs/${activeSong.songDbId}/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          settings: {
            originalAudioVolume,
            midiVolume,
            mutedOriginal: isOriginalAudioMuted,
            mutedMidi: isMidiMuted,
            syncEnabled: syncMode === 'sync',
            transpose,
            tempoRatio: tempoScale,
          }
        })
      }).catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [activeSong?.songDbId, originalAudioVolume, midiVolume, isOriginalAudioMuted, isMidiMuted, syncMode, transpose, tempoScale]);

  useEffect(() => {
    synthInstance.setCalibrationPreset(calibrationPreset);
    const p = CALIBRATION_PRESETS[calibrationPreset];
    if (p && calibrationEnabled) {
      setReverbWet(p.reverbWet);
      setReverbDry(p.reverbDry);
      setPreDelayMs(p.preDelayMs);
      setRelease(p.releaseSec);
    }
  }, [calibrationPreset, calibrationEnabled]);

  useEffect(() => {
    synthInstance.setMidiKeyboardCurveEnabled(midiKeyboardCurve);
  }, [midiKeyboardCurve]);

  // Subscribe to dynamic softness and velocity monitor
  useEffect(() => {
    const unsubscribe = synthInstance.subscribeDynamicMonitor((ev) => {
      setLastDynamicEvent({
        noteName: ev.noteName,
        rawVelocity: ev.rawVelocity,
        outputVelocity: ev.outputVelocity,
        layer: ev.layer
      });
    });
    return unsubscribe;
  }, []);

  // Computer Keyboard Play Along mapping (Home row C4 to C5)
  const keyboardMap: { [key: string]: number } = {
    'a': 60, // C4
    'w': 61, // C#4
    's': 62, // D4
    'e': 63, // D#4
    'd': 64, // E4
    'f': 65, // F4
    't': 66, // F#4
    'g': 67, // G4
    'y': 68, // G#4
    'h': 69, // A4
    'u': 70, // A#4
    'j': 71, // B4
    'k': 72, // C5
  };

  const activeComputerKeys = useRef<Set<number>>(new Set());

  // Isolated listener hub for 88-key piano highlights - avoids triggering root App re-renders
  const visualKeyListenersRef = useRef<Set<(keys: Set<number>) => void>>(new Set());
  const subscribeToActiveKeys = useCallback((cb: (keys: Set<number>) => void) => {
    visualKeyListenersRef.current.add(cb);
    return () => {
      visualKeyListenersRef.current.delete(cb);
    };
  }, []);

  const dispatchActiveVisualKeys = useCallback((keys: Set<number>) => {
    visualKeyListenersRef.current.forEach(cb => cb(keys));
  }, []);

  const triggerKeyPress = useCallback((pitch: number) => {
    activeComputerKeys.current.add(pitch);
    const updated = new Set(activeComputerKeys.current);
    lastActiveVisualKeysRef.current = updated;
    dispatchActiveVisualKeys(updated);
    spawnImpactParticles(pitch);
    if (renderTriggerRef.current) renderTriggerRef.current();
  }, [dispatchActiveVisualKeys]);

  const triggerKeyRelease = useCallback((pitch: number) => {
    activeComputerKeys.current.delete(pitch);
    const updated = new Set(activeComputerKeys.current);
    lastActiveVisualKeysRef.current = updated;
    dispatchActiveVisualKeys(updated);
    if (renderTriggerRef.current) renderTriggerRef.current();
  }, [dispatchActiveVisualKeys]);

  // Laptop Keyboard Play Along
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e || !e.key) return;
      if (e.repeat) return;
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') return;

      // Spacebar toggles sustain pedal
      if (e.code === 'Space') {
        e.preventDefault();
        setSustain(prev => !prev);
        return;
      }

      const pitch = keyboardMap[e.key.toLowerCase()];
      if (pitch !== undefined) {
        synthInstance.startNote(pitch, 75, true);
        triggerKeyPress(pitch);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (!e || !e.key) return;
      const pitch = keyboardMap[e.key.toLowerCase()];
      if (pitch !== undefined) {
        synthInstance.stopNote(pitch);
        triggerKeyRelease(pitch);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [triggerKeyPress, triggerKeyRelease]);

  // Web MIDI API connection for physical MIDI keyboards
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.requestMIDIAccess) {
      setMidiConnected(false);
      return;
    }

    let midiAccess: any = null;
    let isSubscribed = true;

    const handleMIDIMessage = (message: any) => {
      if (!message.data || message.data.length < 2) return;
      const status = message.data[0];
      const noteNumber = message.data[1];
      const velocity = message.data.length > 2 ? message.data[2] : 0;
      const command = status & 0xf0;

      if (command === 0x90 && velocity > 0) {
        // Note ON: start sound and trigger key press visualization immediately
        synthInstance.startNote(noteNumber, velocity);
        triggerKeyPress(noteNumber);
      } else if (command === 0x80 || (command === 0x90 && velocity === 0)) {
        // Note OFF: stop sound and release key visualization
        synthInstance.stopNote(noteNumber);
        triggerKeyRelease(noteNumber);
      } else if (command === 0xb0 && noteNumber === 64) {
        // Sustain Pedal CC 64
        const isPedalDown = velocity >= 64;
        setSustain(isPedalDown);
      }
    };

    const attachListenersToInputs = (access: any) => {
      if (!access || !access.inputs) return;
      let activeInputs = 0;
      access.inputs.forEach((input: any) => {
        input.onmidimessage = handleMIDIMessage;
        if (input.state === 'connected') {
          activeInputs++;
        }
      });
      setMidiConnected(activeInputs > 0 || access.inputs.size > 0);
    };

    navigator.requestMIDIAccess()
      .then((access) => {
        if (!isSubscribed) return;
        midiAccess = access;
        attachListenersToInputs(access);

        // Pick up newly connected MIDI devices automatically
        access.onstatechange = () => {
          if (!isSubscribed) return;
          attachListenersToInputs(access);
        };
      })
      .catch(() => {
        // Fail silently if unsupported or permission is denied
        if (isSubscribed) {
          setMidiConnected(false);
        }
      });

    return () => {
      isSubscribed = false;
      if (midiAccess) {
        midiAccess.onstatechange = null;
        if (midiAccess.inputs) {
          midiAccess.inputs.forEach((input: any) => {
            input.onmidimessage = null;
          });
        }
      }
    };
  }, [triggerKeyPress, triggerKeyRelease]);

  // Keyboard range calculation based on active transposed notes
  const getPitchBounds = () => {
    const keyboardRange = effectiveKeyboardRange;
    if (activeNotes.length === 0) {
      return { min: 36, max: 96 }; // Standard 5 Octaves (C2 to C7)
    }
    
    let min = 127;
    let max = 0;
    activeNotes.forEach(n => {
      if (n.note < min) min = n.note;
      if (n.note > max) max = n.note;
    });

    if (keyboardRange === 'standard' || keyboardRange === '5-octave') {
      const startNote = Math.max(21, Math.min(36, Math.floor(min / 12) * 12));
      const endNote = Math.min(108, Math.max(96, Math.ceil(max / 12) * 12));
      return { min: startNote, max: endNote };
    }

    const startNote = Math.max(21, Math.floor(min / 12) * 12);
    const endNote = Math.min(108, Math.ceil(max / 12) * 12);
    return { min: startNote, max: endNote };
  };

  const { min: minPitch, max: maxPitch } = useMemo(() => {
    return getPitchBounds();
  }, [effectiveKeyboardRange, activeNotes]);

  // White and black key geometry map
  const getNoteLayout = (startNote: number, endNote: number) => {
    const layout: PianoKeyInfo[] = [];
    let whiteCount = 0;
    
    for (let note = startNote; note <= endNote; note++) {
      const octave = Math.floor(note / 12) - 1;
      const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
      const name = noteNames[note % 12];
      const isBlack = [1, 3, 6, 8, 10].includes(note % 12);
      
      layout.push({
        note,
        isBlack,
        label: `${name}${octave}`,
        whiteIndex: isBlack ? -1 : whiteCount
      });
      
      if (!isBlack) {
        whiteCount++;
      }
    }
    
    for (let i = 0; i < layout.length; i++) {
      if (layout[i].isBlack) {
        let prevWhiteIndex = 0;
        for (let j = i - 1; j >= 0; j--) {
          if (!layout[j].isBlack) {
            prevWhiteIndex = layout[j].whiteIndex;
            break;
          }
        }
        layout[i].whiteIndex = prevWhiteIndex;
      }
    }
    
    return { layout, whiteCount };
  };

  const { layout: keysLayout, whiteCount: numWhiteKeys } = useMemo(() => {
    return getNoteLayout(minPitch, maxPitch);
  }, [minPitch, maxPitch]);

  // High-performance O(1) pitch lookup map and precomputed lane divider indices for canvas columns
  const { keysLayoutMap, regularWhiteLaneIndices, octaveWhiteLaneIndices } = useMemo(() => {
    const map = new Map<number, PianoKeyInfo>();
    const regular: number[] = [];
    const octave: number[] = [];
    for (let i = 0; i < keysLayout.length; i++) {
      const k = keysLayout[i];
      map.set(k.note, k);
      if (!k.isBlack) {
        if (k.label.startsWith('C')) {
          octave.push(k.whiteIndex);
        } else {
          regular.push(k.whiteIndex);
        }
      }
    }
    return {
      keysLayoutMap: map,
      regularWhiteLaneIndices: regular,
      octaveWhiteLaneIndices: octave,
    };
  }, [keysLayout]);

  const getNoteColumnX = (
    pitch: number,
    canvasWidth: number,
    viewportStartCol: number = 0,
    viewportSpanCols: number = numWhiteKeys
  ) => {
    const keyInfo = keysLayoutMap.get(pitch);
    if (!keyInfo || viewportSpanCols <= 0) return { x: 0, width: 0 };

    const colWidth = canvasWidth / viewportSpanCols;

    if (keyInfo.isBlack) {
      const x = (keyInfo.whiteIndex - viewportStartCol + 0.64) * colWidth;
      const width = colWidth * 0.72;
      return { x, width };
    } else {
      const x = (keyInfo.whiteIndex - viewportStartCol) * colWidth;
      const width = colWidth;
      return { x, width };
    }
  };

  // Subtle warm amber dust motes (or luminous white mist sparks in Monochrome Glow mode)
  const spawnImpactParticles = (pitch: number) => {
    const canvas = canvasRef.current;
    const isHandsScore = playerViewModeRef.current === 'hands-score';
    const maxCount = isHandsScore ? 48 : 28;
    if (!canvas || particlesRef.current.length > maxCount) return;

    const dpr = window.devicePixelRatio || 1;
    const { startCol, spanCols } = cameraViewportRef.current;
    const { x, width } = getNoteColumnX(pitch, canvas.width, startCol, spanCols);
    const centerX = x + width / 2;
    const playheadY = canvas.height - 4 * dpr;

    if (isHandsScore) {
      for (let i = 0; i < 3; i++) {
        particlesRef.current.push({
          x: centerX + (Math.random() - 0.5) * Math.max(8, width * 0.9),
          y: playheadY - Math.random() * 4 * dpr,
          vx: (Math.random() - 0.5) * 2.4 * dpr,
          vy: (-1.4 - Math.random() * 2.5) * dpr * (activeTheme.particleSpeed ?? 1),
          size: 1.0 + Math.random() * 2.1,
          color: '#ffffff',
          alpha: 0.85,
        });
      }
      return;
    }

    const particleColor = (pitch >= 60 && activeTheme.treblePrimary) ? activeTheme.treblePrimary : activeTheme.primary;
    for (let i = 0; i < 2; i++) {
      particlesRef.current.push({
        x: centerX + (Math.random() - 0.5) * 6,
        y: playheadY + (Math.random() - 0.5) * 2,
        vx: (Math.random() - 0.5) * 1.5,
        vy: (-1.0 - Math.random() * 1.8) * (activeTheme.particleSpeed ?? 1),
        size: 1.2 + Math.random() * 1.8,
        color: particleColor,
        alpha: 0.75
      });
    }
  };

  // Dedicated Canvas Resize Observer with requestAnimationFrame decoupling
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let resizeFrameId: number | null = null;

    const updateDimensions = (width: number, height: number) => {
      if (!canvas || width <= 0 || height <= 0) return;
      const dpr = window.devicePixelRatio || 1;
      const targetWidth = Math.max(1, Math.floor(width * dpr));
      const targetHeight = Math.max(1, Math.floor(height * dpr));

      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        renderTriggerRef.current?.();
      }
    };

    updateDimensions(canvas.clientWidth, canvas.clientHeight);

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (resizeFrameId !== null) cancelAnimationFrame(resizeFrameId);
      resizeFrameId = requestAnimationFrame(() => {
        updateDimensions(width, height);
      });
    });

    observer.observe(canvas);

    // Suppress benign ResizeObserver notifications from browser window
    const errorHandler = (e: ErrorEvent) => {
      if (e.message && e.message.includes('ResizeObserver')) {
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('error', errorHandler);

    return () => {
      if (resizeFrameId !== null) cancelAnimationFrame(resizeFrameId);
      observer.disconnect();
      window.removeEventListener('error', errorHandler);
    };
  }, [activeTab, selectedSongId, songs.length, playerViewMode, isPlayerFullscreen, isPlayerHorizontal, isViewportPortrait]);

  // Main Single-Source-of-Truth Falling Notes Animation Canvas Loop (MIDI Player Engine)
  useEffect(() => {
    if (activeTab !== 'player') return;

    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const handlePassiveScroll = () => {
      lastScrollAtRef.current = performance.now();
    };
    window.addEventListener('scroll', handlePassiveScroll, { passive: true });

    let lastUiUpdatePerf = 0;

    const syncTimelineAndStatusDom = (timeMs: number) => {
      if (timelineProgressRef.current && effectiveDurationMs > 0) {
        const pct = Math.min(100, Math.max(0, (timeMs / effectiveDurationMs) * 100));
        timelineProgressRef.current.style.width = `${pct}%`;
        if (timelineThumbRef.current) {
          timelineThumbRef.current.style.left = `calc(${pct}% - 6px)`;
        }
      }
      if (scrubberInputRef.current) {
        scrubberInputRef.current.value = String(Math.round(timeMs));
      }
      const formattedTime = formatTimeWithMs(timeMs);
      if (timelineTimeTextRef.current) {
        timelineTimeTextRef.current.textContent = formattedTime;
      }
      if (statusTimeTextRef.current) {
        statusTimeTextRef.current.textContent = formattedTime;
      }
      if (statusSecondsTextRef.current) {
        statusSecondsTextRef.current.textContent = `(${(timeMs / 1000).toFixed(3)}s)`;
      }

      if (allChords.length > 0) {
        const curChord = allChords.find(c => timeMs >= c.time && timeMs < c.time + c.duration);
        const chordText = curChord ? curChord.chord : '—';
        if (chordText !== lastDisplayedChordRef.current) {
          lastDisplayedChordRef.current = chordText;
          if (statusChordTextRef.current) {
            statusChordTextRef.current.textContent = chordText;
          }
          if (headerChordTextRef.current) {
            headerChordTextRef.current.textContent = curChord ? curChord.chord : (allChords[0]?.chord || '—');
          }
        }
      } else if (lastDisplayedChordRef.current !== '—') {
        lastDisplayedChordRef.current = '—';
        if (statusChordTextRef.current) statusChordTextRef.current.textContent = '—';
        if (headerChordTextRef.current) headerChordTextRef.current.textContent = '—';
      }
    };

    const renderLoop = () => {
      const nowPerf = performance.now();
      const isActivelyScrolling = (nowPerf - lastScrollAtRef.current) < 120;
      const shouldUpdateUiThisFrame = !isPlaying || (!isActivelyScrolling && (nowPerf - lastUiUpdatePerf) >= 32);
      if (isPlaying && shouldUpdateUiThisFrame) {
        lastUiUpdatePerf = nowPerf;
      }

      let currentPlaybackTimeMs = currentTimeMsRef.current;

      if (isPlaying) {
        // Single Master Clock anchored exclusively to AudioContext.currentTime via synchronizedPlayer
        let nextTimeMs = synchronizedPlayer.getCurrentTimelineSec() * 1000;

        // A/B Looping bounds
        if (loopEnabled && loopA !== null && loopB !== null && nextTimeMs >= loopB) {
          nextTimeMs = loopA;
          synchronizedPlayer.seek(loopA / 1000);
          lastScheduledTimeMs.current = loopA;
          notesScheduledTracker.current.clear();
          synthInstance.silenceAll();
        }

        // End of song playback
        if (nextTimeMs >= effectiveDurationMs) {
          nextTimeMs = 0;
          synchronizedPlayer.pause();
          synchronizedPlayer.seek(0);
          setIsPlaying(false);
          lastScheduledTimeMs.current = 0;
          notesScheduledTracker.current.clear();
          synthInstance.silenceAll();
          setCurrentTimeMs(0);
          syncTimelineAndStatusDom(0);
          dispatchActiveVisualKeys(new Set(activeComputerKeys.current));
        } else if (shouldUpdateUiThisFrame) {
          syncTimelineAndStatusDom(nextTimeMs);
        }

        currentTimeMsRef.current = nextTimeMs;
      } else {
        previousTimeRef.current = null;
      }

      currentPlaybackTimeMs = currentTimeMsRef.current;

      const dpr = window.devicePixelRatio || 1;
      const clientW = canvas.clientWidth;
      const clientH = canvas.clientHeight;
      if (clientW > 0 && clientH > 0) {
        const expectedW = Math.max(1, Math.floor(clientW * dpr));
        const expectedH = Math.max(1, Math.floor(clientH * dpr));
        if (canvas.width !== expectedW || canvas.height !== expectedH) {
          canvas.width = expectedW;
          canvas.height = expectedH;
        }
      }

      const playheadY = canvas.height - 2 * dpr;
      const speedDpr = waterfallSpeed * dpr;
      const maxVisibleTime = currentPlaybackTimeMs + (playheadY + 20) / speedDpr;
      const minVisibleTime = currentPlaybackTimeMs - (canvas.height - playheadY + 20) / speedDpr - maxNoteDuration;

      let vLow = 0, vHigh = activeNotes.length;
      while (vLow < vHigh) {
        const mid = (vLow + vHigh) >> 1;
        if (activeNotes[mid].time < minVisibleTime) vLow = mid + 1;
        else vHigh = mid;
      }

      const notesHittingThisFrame = new Set<number>();
      const isCanvasHidden = playerViewModeRef.current === 'sheet-music' || (typeof document !== 'undefined' && document.hidden);

      if (isCanvasHidden) {
        // Sheet music view or background tab: skip expensive 2D canvas drawing while keeping key/status & OSMD cursor sync
        if (playerViewModeRef.current === 'sheet-music' && !(typeof document !== 'undefined' && document.hidden)) {
          osmdCursorSyncRef.current?.(currentPlaybackTimeMs);
        }
        if (isPlaying && shouldUpdateUiThisFrame) {
          for (let i = vLow; i < activeNotes.length; i++) {
            const note = activeNotes[i];
            if (note.time > currentPlaybackTimeMs) break;
            if (currentPlaybackTimeMs < note.time + note.duration) {
              notesHittingThisFrame.add(note.note);
            }
          }
        }
      } else {
        // --- SMART ZOOM CAMERA FRAMING ---
        let targetStartCol = 0;
        let targetSpanCols = numWhiteKeys;

        if (effectiveKeyboardRange === 'smart' && activeNotes.length > 0 && numWhiteKeys > 0) {
          const canvasCssWidth = clientW > 0 ? clientW : canvas.width / dpr;
          const isNarrowViewport = canvasCssWidth < 640;
          const minReadableCols = Math.min(numWhiteKeys, isNarrowViewport ? 11 : 16);

          let winMinWhite = Infinity;
          let winMaxWhite = -Infinity;
          let urgentMinWhite = Infinity;
          let urgentMaxWhite = -Infinity;

          const windowEndMs = currentPlaybackTimeMs + 1600;
          const urgentEndMs = currentPlaybackTimeMs + 380;

          for (let i = vLow; i < activeNotes.length; i++) {
            const note = activeNotes[i];
            if (note.time > windowEndMs) break;
            if (note.time + note.duration < currentPlaybackTimeMs - 140) continue;

            const keyInfo = keysLayoutMap.get(note.note);
            if (!keyInfo) continue;
            if (keyInfo.whiteIndex < winMinWhite) winMinWhite = keyInfo.whiteIndex;
            if (keyInfo.whiteIndex > winMaxWhite) winMaxWhite = keyInfo.whiteIndex;

            if (note.time <= urgentEndMs) {
              if (keyInfo.whiteIndex < urgentMinWhite) urgentMinWhite = keyInfo.whiteIndex;
              if (keyInfo.whiteIndex > urgentMaxWhite) urgentMaxWhite = keyInfo.whiteIndex;
            }
          }

          // During intro rests or sparse gaps, frame the next upcoming notes smoothly
          if (winMinWhite === Infinity) {
            let nextIdx = vLow;
            while (nextIdx < activeNotes.length && activeNotes[nextIdx].time + activeNotes[nextIdx].duration < currentPlaybackTimeMs) {
              nextIdx++;
            }
            if (nextIdx < activeNotes.length) {
              const firstUpcomingMs = activeNotes[nextIdx].time;
              for (let i = nextIdx; i < activeNotes.length; i++) {
                const note = activeNotes[i];
                if (note.time > firstUpcomingMs + 1200) break;
                const keyInfo = keysLayoutMap.get(note.note);
                if (!keyInfo) continue;
                if (keyInfo.whiteIndex < winMinWhite) winMinWhite = keyInfo.whiteIndex;
                if (keyInfo.whiteIndex > winMaxWhite) winMaxWhite = keyInfo.whiteIndex;
              }
            }
          }

          if (winMinWhite !== Infinity && winMaxWhite !== -Infinity) {
            const desiredLeft = Math.max(0, winMinWhite - 1.5);
            const desiredRight = Math.min(numWhiteKeys, winMaxWhite + 2.5);
            const neededSpan = desiredRight - desiredLeft;

            targetSpanCols = Math.min(numWhiteKeys, Math.max(minReadableCols, neededSpan));
            const desiredCenter = (desiredLeft + desiredRight) / 2;
            targetStartCol = Math.max(0, Math.min(numWhiteKeys - targetSpanCols, desiredCenter - targetSpanCols / 2));

            const cur = cameraViewportRef.current;
            const hasUrgentOutOfFrame =
              urgentMinWhite !== Infinity &&
              (urgentMinWhite < cur.startCol + 0.35 || urgentMaxWhite + 1 > cur.startCol + cur.spanCols - 0.35);

            if (shouldSnapCameraRef.current || !isPlaying) {
              cameraViewportRef.current = { startCol: targetStartCol, spanCols: targetSpanCols };
              shouldSnapCameraRef.current = false;
            } else {
              const easeRate = hasUrgentOutOfFrame ? 0.28 : 0.08;
              cur.startCol += (targetStartCol - cur.startCol) * easeRate;
              cur.spanCols += (targetSpanCols - cur.spanCols) * easeRate;
              if (Math.abs(targetStartCol - cur.startCol) < 0.01) cur.startCol = targetStartCol;
              if (Math.abs(targetSpanCols - cur.spanCols) < 0.01) cur.spanCols = targetSpanCols;
            }
          } else {
            cameraViewportRef.current = { startCol: 0, spanCols: Math.max(1, numWhiteKeys) };
            shouldSnapCameraRef.current = false;
          }
        } else {
          cameraViewportRef.current = { startCol: 0, spanCols: Math.max(1, numWhiteKeys) };
          shouldSnapCameraRef.current = false;
        }

        const viewportStartCol = cameraViewportRef.current.startCol;
        const viewportSpanCols = Math.max(1, cameraViewportRef.current.spanCols);

        // Lock DOM piano keyboard width and horizontal pan to the exact canvas viewport
        if (keyboardTrackRef.current && numWhiteKeys > 0) {
          const trackWidthPct = (numWhiteKeys / viewportSpanCols) * 100;
          const translatePct = -(viewportStartCol / numWhiteKeys) * 100;
          keyboardTrackRef.current.style.width = `${trackWidthPct}%`;
          keyboardTrackRef.current.style.transform = `translate3d(${translatePct}%, 0, 0)`;
        }

        const isHandsScoreMode = playerViewModeRef.current === 'hands-score';

        // --- CANVAS WATERFALL RENDERING ---
        // Gradients depend only on canvas height/dpr: build once per size, reuse every frame.
        let gc = gradientCacheRef.current;
        if (!gc || gc.h !== canvas.height || gc.dpr !== dpr || gc.themeId !== activeTheme.id) {
          const smoky = ctx.createLinearGradient(0, 0, 0, canvas.height);
          if (activeTheme.bgTop) {
            smoky.addColorStop(0, activeTheme.bgTop); smoky.addColorStop(0.55, activeTheme.bgMid || activeTheme.bgTop); smoky.addColorStop(1, activeTheme.bgBottom || activeTheme.bgMid || activeTheme.bgTop);
          } else {
            smoky.addColorStop(0, '#101216'); smoky.addColorStop(0.55, '#191b22'); smoky.addColorStop(1, '#232630');
          }
          const mono = ctx.createLinearGradient(0, playheadY - 22 * dpr, 0, canvas.height);
          mono.addColorStop(0, 'rgba(255, 255, 255, 0)'); mono.addColorStop(0.65, 'rgba(255, 255, 255, 0.12)'); mono.addColorStop(1, 'rgba(255, 255, 255, 0.55)');
          const glow = ctx.createLinearGradient(0, playheadY - 10 * dpr, 0, canvas.height);
          glow.addColorStop(0, 'rgba(210, 230, 255, 0)'); glow.addColorStop(1, 'rgba(220, 236, 255, 0.22)');
          gc = { h: canvas.height, dpr, themeId: activeTheme.id, smoky, mono, glow };
          gradientCacheRef.current = gc;
        }
        if (isHandsScoreMode) {
          ctx.fillStyle = gc.smoky;
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          // Soft ambient drifting embers/dust specks in background
          const dust = ambientDustRef.current;
          for (let di = 0; di < dust.length; di++) {
            const m = dust[di];
            m.y -= m.vy;
            m.x += m.vx;
            if (m.y < -0.02) {
              m.y = 1.02;
              m.x = Math.random();
            }
            if (m.x < 0) m.x = 1;
            if (m.x > 1) m.x = 0;
            ctx.fillStyle = activeTheme.dustColor ? `${activeTheme.dustColor}${m.alpha})` : `rgba(255, 255, 255, ${m.alpha})`;
            const sz = Math.max(1, m.size * dpr);
            ctx.fillRect(m.x * canvas.width, m.y * canvas.height, sz, sz);
          }
        } else if (activeTheme.bgTop) {
          ctx.fillStyle = gc.smoky;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        } else {
          ctx.fillStyle = '#08080a';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }

        // Theme sky dressing (cheap): pre-rendered starfield blit / pooled rain streaks.
        if (activeTheme.stars) {
          const starKey = `${canvas.width}x${canvas.height}`;
          let sc = starCacheRef.current;
          if (!sc || sc.key !== starKey) {
            const c = document.createElement('canvas');
            c.width = canvas.width; c.height = canvas.height;
            const g = c.getContext('2d');
            if (g) {
              let seed = 987654321;
              const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
              for (let i = 0; i < 90; i++) {
                g.fillStyle = `rgba(200, 220, 255, ${0.25 + rnd() * 0.55})`;
                g.beginPath(); g.arc(rnd() * canvas.width, rnd() * canvas.height, (0.6 + rnd() * 1.3) * dpr, 0, Math.PI * 2); g.fill();
              }
              for (let i = 0; i < 12; i++) {
                g.fillStyle = `rgba(170, 200, 255, ${0.10 + rnd() * 0.10})`;
                g.beginPath(); g.arc(rnd() * canvas.width, rnd() * canvas.height, (2 + rnd() * 3) * dpr, 0, Math.PI * 2); g.fill();
              }
            }
            sc = { key: starKey, canvas: c };
            starCacheRef.current = sc;
          }
          ctx.drawImage(sc.canvas, 0, 0);
        }
        if (activeTheme.rain) {
          if (!rainSeedsRef.current) {
            let seed = 246813579;
            const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
            rainSeedsRef.current = Array.from({ length: 26 }, () => ({ x: rnd(), yOff: rnd(), len: 22 + rnd() * 46, spd: 0.7 + rnd() * 0.7, a: 0.05 + rnd() * 0.13 }));
          }
          const nowMs = performance.now();
          ctx.lineWidth = Math.max(1, dpr);
          for (const s of rainSeedsRef.current) {
            const y = (((s.yOff + nowMs * 0.00022 * s.spd) % 1.15) - 0.07) * canvas.height;
            const x = s.x * canvas.width;
            ctx.strokeStyle = `rgba(255, 230, 180, ${s.a})`;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x - s.len * 0.06 * dpr, y + s.len * dpr);
            ctx.stroke();
          }
        }

        // 1. Subtle rhythmic beat grid lines (batched single stroke)
        const beatIntervalMs = (60000 / (Math.max(30, activeSong ? activeSong.bpm : 120) * tempoScale));
        const beatPx = beatIntervalMs * waterfallSpeed * dpr;
        if (beatPx > 20) {
          const beatOffset = (currentPlaybackTimeMs * waterfallSpeed * dpr) % beatPx;
          ctx.strokeStyle = isHandsScoreMode ? 'rgba(255, 255, 255, 0.028)' : 'rgba(255, 255, 255, 0.015)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let y = playheadY - beatOffset; y >= 0; y -= beatPx) {
            ctx.moveTo(0, y);
            ctx.lineTo(canvas.width, y);
          }
          ctx.stroke();
        }

        // 2. Draw subtle background vertical lane dividers (batched into 2 strokes)
        const colWidth = canvas.width / viewportSpanCols;
        ctx.lineWidth = 1;

        ctx.strokeStyle = isHandsScoreMode ? 'rgba(255, 255, 255, 0.025)' : 'rgba(255, 255, 255, 0.02)';
        ctx.beginPath();
        for (let idx = 0; idx < regularWhiteLaneIndices.length; idx++) {
          const relIdx = regularWhiteLaneIndices[idx] - viewportStartCol;
          if (relIdx < -1 || relIdx > viewportSpanCols + 1) continue;
          const x = relIdx * colWidth;
          ctx.moveTo(x, 0);
          ctx.lineTo(x, canvas.height);
        }
        ctx.stroke();

        ctx.strokeStyle = isHandsScoreMode ? 'rgba(255, 255, 255, 0.11)' : 'rgba(255, 255, 255, 0.08)';
        ctx.beginPath();
        for (let idx = 0; idx < octaveWhiteLaneIndices.length; idx++) {
          const relIdx = octaveWhiteLaneIndices[idx] - viewportStartCol;
          if (relIdx < -1 || relIdx > viewportSpanCols + 1) continue;
          const x = relIdx * colWidth;
          ctx.moveTo(x, 0);
          ctx.lineTo(x, canvas.height);
        }
        ctx.stroke();

        // 3. Sleek playhead horizon line above the keys
        const isDualTheme = activeTheme.id === 'emerald-cobalt';
        if (isHandsScoreMode) {
          ctx.fillStyle = gc.mono;
          ctx.fillRect(0, playheadY - 22 * dpr, canvas.width, canvas.height - (playheadY - 22 * dpr));
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        } else if (isDualTheme) {
          ctx.fillStyle = gc.glow;
          ctx.fillRect(0, playheadY - 10 * dpr, canvas.width, canvas.height - (playheadY - 10 * dpr));
          ctx.strokeStyle = 'rgba(232, 242, 255, 0.65)';
        } else {
          ctx.strokeStyle = 'rgba(216, 186, 127, 0.65)';
        }
        if (activeTheme.horizonColor) ctx.strokeStyle = activeTheme.horizonColor;
        ctx.lineWidth = (isHandsScoreMode ? 1.8 : 1.2) * dpr;
        ctx.beginPath();
        ctx.moveTo(0, playheadY);
        ctx.lineTo(canvas.width, playheadY);
        ctx.stroke();

        // 4. Draw clean, well-aligned rounded-rectangle notes with guaranteed bottom-anchored pitch names
        const accidentalPref = getAccidentalPreference(activeSong?.key, transpose);
        for (let i = vLow; i < activeNotes.length; i++) {
          const note = activeNotes[i];
          if (note.time > maxVisibleTime) {
            break;
          }

          const bottomY = playheadY - (note.time - currentPlaybackTimeMs) * speedDpr;
          const rawTopY = bottomY - note.duration * speedDpr;

          if (bottomY < -20 || rawTopY > canvas.height + 20) continue;

          const isActive = currentPlaybackTimeMs >= note.time && currentPlaybackTimeMs < (note.time + note.duration);

          if (isActive) {
            notesHittingThisFrame.add(note.note);
            if (isPlaying && Math.random() < (isHandsScoreMode ? 0.28 : 0.12) * (activeTheme.particleRate ?? 1)) {
              spawnImpactParticles(note.note);
            }
          }

          const keyInfo = keysLayoutMap.get(note.note);
          const { x, width } = getNoteColumnX(note.note, canvas.width, viewportStartCol, viewportSpanCols);
          if (width <= 0 || x + width < -4 || x > canvas.width + 4) continue;

          const isBlackKey = Boolean(keyInfo?.isBlack);
          const horizontalInset = isBlackKey
            ? Math.max(0.75 * dpr, width * 0.05)
            : Math.max(1.5 * dpr, width * 0.10);
          const drawX = x + horizontalInset;
          const drawWidth = Math.max(2 * dpr, width - horizontalInset * 2);

          // Duration-proportional rectangular bars with clean gap separating consecutive notes
          const rawHeight = bottomY - rawTopY;
          const separationGap = Math.min(4 * dpr, rawHeight * 0.16);
          const minCapsuleHeight = Math.max(16 * dpr, drawWidth * 0.92);
          const noteHeight = Math.max(minCapsuleHeight, rawHeight - separationGap);
          const topY = bottomY - noteHeight;

          const maxRadius = Math.max(0, Math.min(drawWidth / 2, noteHeight / 2));
          const radius = Math.max(0, Math.min(4.5 * dpr, drawWidth * 0.25, noteHeight * 0.25, maxRadius));

          const isTreble = note.note >= 60;

          if (isHandsScoreMode) {
            // Monochrome Glow Aesthetic: LH dark charcoal with white outline; RH bright luminous white
            if (isActive) {
              // Subtle wispy mist/splash aura at horizon strike
              const strikeCx = drawX + drawWidth / 2;
              const mistRadius = Math.max(18 * dpr, drawWidth * 1.4);
              const mistGrad = ctx.createRadialGradient(strikeCx, playheadY, 1 * dpr, strikeCx, playheadY, mistRadius);
              mistGrad.addColorStop(0, isTreble ? 'rgba(255, 255, 255, 0.52)' : 'rgba(255, 255, 255, 0.28)');
              mistGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.10)');
              mistGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
              ctx.fillStyle = mistGrad;
              ctx.beginPath();
              ctx.arc(strikeCx, playheadY, mistRadius, Math.PI, 0);
              ctx.fill();
            }

            const traceNotePath = () => {
              ctx.beginPath();
              if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(drawX, topY, drawWidth, noteHeight, radius);
              } else {
                ctx.rect(drawX, topY, drawWidth, noteHeight);
              }
            };
            const isChampagneTheme = activeTheme.id === 'champagne';
            const neonHands = !isChampagneTheme && activeTheme.noteStyle === 'neon';
            if (neonHands) {
              const neonColor = isTreble && activeTheme.treblePrimary ? activeTheme.treblePrimary : activeTheme.primary;
              ctx.fillStyle = isTreble && activeTheme.trebleNoteFillTint ? activeTheme.trebleNoteFillTint : (activeTheme.noteFillTint || 'rgba(255, 255, 255, 0.08)');
              traceNotePath();
              ctx.fill();
              ctx.strokeStyle = neonColor;
              ctx.globalAlpha = 0.35;
              ctx.lineWidth = 3.4 * dpr;
              traceNotePath();
              ctx.stroke();
              ctx.globalAlpha = 1;
              ctx.lineWidth = 1.5 * dpr;
              traceNotePath();
              ctx.stroke();
            } else if (!isChampagneTheme) {
              ctx.fillStyle = isActive
                ? (isTreble && activeTheme.trebleSecondary ? activeTheme.trebleSecondary : activeTheme.secondary)
                : (isTreble && activeTheme.treblePrimary ? activeTheme.treblePrimary : activeTheme.primary);
              traceNotePath();
              ctx.fill();
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
              ctx.lineWidth = Math.max(1.15, 1.2 * dpr);
              traceNotePath();
              ctx.stroke();
            } else {
            ctx.save();
            if (isTreble) {
              ctx.shadowColor = isActive ? 'rgba(255, 255, 255, 0.92)' : 'rgba(255, 255, 255, 0.55)';
              ctx.shadowBlur = (isActive ? 14 : 6) * dpr;
              ctx.fillStyle = isActive ? '#ffffff' : '#f4f6fa';
            } else {
              ctx.shadowColor = isActive ? 'rgba(255, 255, 255, 0.65)' : 'rgba(255, 255, 255, 0.24)';
              ctx.shadowBlur = (isActive ? 10 : 4) * dpr;
              ctx.fillStyle = isActive ? '#1c2029' : '#101217';
            }

            traceNotePath();
            ctx.fill();
            ctx.restore();

            ctx.strokeStyle = isTreble
              ? 'rgba(255, 255, 255, 0.98)'
              : (isActive ? 'rgba(255, 255, 255, 0.98)' : 'rgba(255, 255, 255, 0.86)');
            ctx.lineWidth = Math.max(1.15, (isTreble ? 1.0 : 1.35) * dpr);
            ctx.stroke();
            }

            // Note name anchored cleanly at bottom of bar (black ink on white RH bars, white ink on dark LH bars)
            const visibleTop = Math.max(0, topY);
            const visibleBottom = Math.min(playheadY, bottomY);
            const visibleHeight = visibleBottom - visibleTop;

            if (showNoteLabels && visibleHeight >= 6 * dpr && drawWidth >= 3.5 * dpr) {
              const noteLabel = midiToCleanNoteName(note.note, accidentalPref);
              const maxFitByWidth = noteLabel.length > 1 ? drawWidth * 0.62 : drawWidth * 0.72;
              const fontSize = Math.max(6.5 * dpr, Math.min(13.5 * dpr, maxFitByWidth, visibleHeight * 0.68));
              const labelX = drawX + drawWidth / 2;
              const bottomAnchorOffset = Math.min(visibleHeight / 2, Math.max(fontSize * 0.72, drawWidth * 0.44));
              const labelY = visibleBottom - bottomAnchorOffset;

              ctx.font = `800 ${fontSize}px 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              if (neonHands) {
                ctx.lineWidth = Math.max(1.2, 1.3 * dpr);
                ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
                ctx.strokeText(noteLabel, labelX, labelY);
                ctx.fillStyle = '#ffffff';
              } else if (!isChampagneTheme) {
                ctx.fillStyle = activeTheme.labelColor || '#ffffff';
              } else {
                ctx.fillStyle = isTreble ? '#14161d' : '#ffffff';
              }
              ctx.fillText(noteLabel, labelX, labelY);
            }
          } else {
            const noteFill = isActive
              ? (isTreble && activeTheme.trebleSecondary ? activeTheme.trebleSecondary : activeTheme.secondary)
              : (isTreble && activeTheme.treblePrimary ? activeTheme.treblePrimary : activeTheme.primary);
            const noteGlow = (isTreble && activeTheme.trebleGlow) ? activeTheme.trebleGlow : activeTheme.glow;

            if (isActive) {
              ctx.fillStyle = noteGlow;
              ctx.globalAlpha = 0.55;
              ctx.beginPath();
              if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(drawX - 2 * dpr, topY - 2 * dpr, drawWidth + 4 * dpr, noteHeight + 4 * dpr, radius + 2 * dpr);
              } else {
                ctx.rect(drawX - 2 * dpr, topY - 2 * dpr, drawWidth + 4 * dpr, noteHeight + 4 * dpr);
              }
              ctx.fill();
              ctx.globalAlpha = 1.0;
            }

            if (activeTheme.noteStyle === 'neon') {
              const neonColor = isTreble && activeTheme.treblePrimary ? activeTheme.treblePrimary : activeTheme.primary;
              ctx.fillStyle = isTreble && activeTheme.trebleNoteFillTint ? activeTheme.trebleNoteFillTint : (activeTheme.noteFillTint || 'rgba(255, 255, 255, 0.08)');
              ctx.beginPath();
              if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(drawX, topY, drawWidth, noteHeight, radius);
              } else {
                ctx.rect(drawX, topY, drawWidth, noteHeight);
              }
              ctx.fill();
              ctx.strokeStyle = neonColor;
              ctx.globalAlpha = 0.35;
              ctx.lineWidth = 3.4 * dpr;
              ctx.beginPath();
              if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(drawX, topY, drawWidth, noteHeight, radius);
              } else {
                ctx.rect(drawX, topY, drawWidth, noteHeight);
              }
              ctx.stroke();
              ctx.globalAlpha = 1;
              ctx.lineWidth = 1.5 * dpr;
              ctx.beginPath();
              if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(drawX, topY, drawWidth, noteHeight, radius);
              } else {
                ctx.rect(drawX, topY, drawWidth, noteHeight);
              }
              ctx.stroke();
            } else {
            ctx.fillStyle = noteFill;
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
              ctx.roundRect(drawX, topY, drawWidth, noteHeight, radius);
            } else {
              ctx.rect(drawX, topY, drawWidth, noteHeight);
            }
            ctx.fill();

            // Subtle crisp edge definition
            ctx.strokeStyle = isActive ? 'rgba(255, 255, 255, 0.72)' : 'rgba(255, 255, 255, 0.20)';
            ctx.lineWidth = Math.max(1, 0.85 * dpr);
            ctx.stroke();
            }

            // Bold note name (e.g. C, Bb, G) anchored cleanly at the bottom of EVERY falling note
            const visibleTop = Math.max(0, topY);
            const visibleBottom = Math.min(playheadY, bottomY);
            const visibleHeight = visibleBottom - visibleTop;

            if (showNoteLabels && visibleHeight >= 6 * dpr && drawWidth >= 3.5 * dpr) {
              const noteLabel = midiToCleanNoteName(note.note, accidentalPref);
              const maxFitByWidth = noteLabel.length > 1 ? drawWidth * 0.62 : drawWidth * 0.72;
              const fontSize = Math.max(6.5 * dpr, Math.min(13.5 * dpr, maxFitByWidth, visibleHeight * 0.68));
              const labelX = drawX + drawWidth / 2;
              const bottomAnchorOffset = Math.min(visibleHeight / 2, Math.max(fontSize * 0.72, drawWidth * 0.44));
              const labelY = visibleBottom - bottomAnchorOffset;

              ctx.font = `800 ${fontSize}px 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              if (activeTheme.labelColor === '#ffffff') {
                ctx.lineWidth = Math.max(1.2, 1.3 * dpr);
                ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
                ctx.strokeText(noteLabel, labelX, labelY);
              }
              ctx.fillStyle = activeTheme.labelColor || '#161005';
              ctx.fillText(noteLabel, labelX, labelY);
            }
          }
        }

        // 5. Update and render ambient particles
        const particles = particlesRef.current;
        if (particles.length > 0) {
          for (let i = particles.length - 1; i >= 0; i--) {
            const p = particles[i];
            p.x += p.vx;
            p.y += p.vy;
            p.vy += 0.03 * dpr;
            p.alpha -= isHandsScoreMode ? 0.032 : 0.024;

            if (p.alpha <= 0) {
              particles.splice(i, 1);
              continue;
            }

            ctx.fillStyle = p.color || activeTheme.primary;
            ctx.globalAlpha = Math.max(0, p.alpha);
            ctx.beginPath();
            const particleRadius = Math.max(0.5, (p.size || 1) * dpr);
            ctx.arc(p.x, p.y, particleRadius, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = 1.0;
        }
      }

      // Synchronize note hits with virtual visual key highlights & status readout at <=30fps and skip while scrolling
      if (isPlaying && shouldUpdateUiThisFrame) {
        const lastKeys = lastActiveVisualKeysRef.current;
        const compKeys = activeComputerKeys.current;
        let isDiff = false;
        if (lastKeys.size !== (notesHittingThisFrame.size + compKeys.size)) {
          isDiff = true;
        } else {
          for (const k of notesHittingThisFrame) {
            if (!lastKeys.has(k)) { isDiff = true; break; }
          }
          if (!isDiff) {
            for (const k of compKeys) {
              if (!lastKeys.has(k)) { isDiff = true; break; }
            }
          }
        }

        if (isDiff) {
          const merged = new Set<number>(compKeys);
          notesHittingThisFrame.forEach(n => merged.add(n));
          lastActiveVisualKeysRef.current = merged;
          dispatchActiveVisualKeys(merged);
        }

        const noteKey = Array.from(notesHittingThisFrame).join(',');
        if (noteKey !== lastDisplayedNotesKeyRef.current) {
          lastDisplayedNotesKeyRef.current = noteKey;
          if (statusActiveCountRef.current) {
            statusActiveCountRef.current.textContent = String(notesHittingThisFrame.size);
            statusActiveCountRef.current.className = `font-semibold ${notesHittingThisFrame.size > 0 ? 'text-[#a3d99b]' : 'text-[#787369]'}`;
          }
          if (statusActiveNotesListRef.current) {
            statusActiveNotesListRef.current.textContent = notesHittingThisFrame.size > 0
              ? `(${Array.from(notesHittingThisFrame).map(n => midiToNoteName(n)).join(', ')})`
              : '';
          }
        }
      }

      // Pause loop cleanly if not playing and particles are depleted
      if (!isPlaying && particlesRef.current.length === 0) {
        requestRef.current = null;
        return;
      }

      requestRef.current = requestAnimationFrame(renderLoop);
    };

    renderTriggerRef.current = () => {
      if (requestRef.current === null) {
        requestRef.current = requestAnimationFrame(renderLoop);
      }
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden && playerViewModeRef.current !== 'sheet-music') {
        renderTriggerRef.current?.();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    if (requestRef.current !== null) {
      cancelAnimationFrame(requestRef.current);
      requestRef.current = null;
    }
    requestRef.current = requestAnimationFrame(renderLoop);

    return () => {
      window.removeEventListener('scroll', handlePassiveScroll);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (requestRef.current !== null) {
        cancelAnimationFrame(requestRef.current);
        requestRef.current = null;
      }
      renderTriggerRef.current = null;
    };
  }, [activeTab, isPlaying, activeSong, activeNotes, allChords, regularWhiteLaneIndices, octaveWhiteLaneIndices, numWhiteKeys, keysLayoutMap, waterfallSpeed, activeTheme, effectiveKeyboardRange, tempoScale, transpose, loopEnabled, loopA, loopB, showNoteLabels, effectiveDurationMs, maxNoteDuration]);

  const handleSongChange = (songId: string) => {
    if (!songId.startsWith('bench-')) {
      setActiveBenchmarkId(null);
    }
    setSelectedSongId(songId);
    setTranspose(0);
    setIsPlaying(false);
    setIsPreparingPlayback(false);
    synchronizedPlayer.pause();
    synchronizedPlayer.seek(0);
    setCurrentTimeMs(0);
    currentTimeMsRef.current = 0;
    lastScheduledTimeMs.current = 0;
    notesScheduledTracker.current.clear();
    synthInstance.silenceAll();
    lastActiveVisualKeysRef.current = new Set(activeComputerKeys.current);
    dispatchActiveVisualKeys(new Set(activeComputerKeys.current));
    setLoopA(null);
    setLoopB(null);
    if (timelineProgressRef.current) timelineProgressRef.current.style.width = '0%';
    if (timelineThumbRef.current) timelineThumbRef.current.style.left = '-6px';
    if (scrubberInputRef.current) scrubberInputRef.current.value = '0';
    if (timelineTimeTextRef.current) timelineTimeTextRef.current.textContent = '0:00.000';
    if (statusTimeTextRef.current) statusTimeTextRef.current.textContent = '0:00.000';
    if (statusSecondsTextRef.current) statusSecondsTextRef.current.textContent = '(0.000s)';
    osmdCursorSyncRef.current?.(0);
    shouldSnapCameraRef.current = true;
    if (renderTriggerRef.current) renderTriggerRef.current();
  };

  const handleSelectBenchmark = (bm: BenchmarkSequence) => {
    const benchSong: Song = {
      id: bm.id,
      title: bm.title,
      composer: 'PitchScribe Hands Lab',
      difficulty: 'Intermediate',
      genre: 'Etude Benchmark',
      bpm: bm.bpm,
      durationMs: bm.durationMs,
      key: 'C Major',
      notes: bm.notes,
    };
    setSongs((prev) => [benchSong, ...prev.filter((s) => s.id !== benchSong.id)]);
    setActiveBenchmarkId(bm.id);
    handleSongChange(bm.id);
  };

  const handlePlayPause = async () => {
    // Synchronously unlock browser AudioContext on user gesture
    synthInstance.unlockAudio();

    if (isPlaying) {
      setIsPlaying(false);
      setIsPreparingPlayback(false);
      synchronizedPlayer.pause();
      lastScheduledTimeMs.current = currentTimeMsRef.current;
      notesScheduledTracker.current.clear();
      synthInstance.silenceAll();
      lastActiveVisualKeysRef.current = new Set(activeComputerKeys.current);
      dispatchActiveVisualKeys(new Set(activeComputerKeys.current));
      setCurrentTimeMs(currentTimeMsRef.current);
      if (renderTriggerRef.current) renderTriggerRef.current();
      return;
    }

    if (isPreparingPlayback || isLoadingSamples) {
      return;
    }

    // If at or near the end of the song, restart from beginning
    if (currentTimeMsRef.current >= (effectiveDurationMs - 100)) {
      currentTimeMsRef.current = 0;
      setCurrentTimeMs(0);
      lastScheduledTimeMs.current = 0;
    } else {
      lastScheduledTimeMs.current = currentTimeMsRef.current;
    }

    setUploadError(null);
    notesScheduledTracker.current.clear();
    setIsPreparingPlayback(true);
    try {
      await synchronizedPlayer.play(currentTimeMsRef.current / 1000);
      if (synchronizedPlayer.isPlaying) {
        previousTimeRef.current = performance.now();
        setIsPlaying(true);
      }
    } catch (err: any) {
      console.warn('[SynchronizedPlayer] play failed:', err?.message);
      setIsPlaying(false);
    } finally {
      setIsPreparingPlayback(false);
    }
  };

  const handleStop = () => {
    setIsPlaying(false);
    setIsPreparingPlayback(false);
    synchronizedPlayer.pause();
    synchronizedPlayer.seek(0);
    lastScheduledTimeMs.current = 0;
    notesScheduledTracker.current.clear();
    synthInstance.silenceAll();
    setCurrentTimeMs(0);
    currentTimeMsRef.current = 0;
    lastActiveVisualKeysRef.current = new Set(activeComputerKeys.current);
    dispatchActiveVisualKeys(new Set(activeComputerKeys.current));
    if (timelineProgressRef.current) timelineProgressRef.current.style.width = '0%';
    if (timelineThumbRef.current) timelineThumbRef.current.style.left = '-6px';
    if (scrubberInputRef.current) scrubberInputRef.current.value = '0';
    if (timelineTimeTextRef.current) timelineTimeTextRef.current.textContent = '0:00.000';
    if (statusTimeTextRef.current) statusTimeTextRef.current.textContent = '0:00.000';
    if (statusSecondsTextRef.current) statusSecondsTextRef.current.textContent = '(0.000s)';
    osmdCursorSyncRef.current?.(0);
    shouldSnapCameraRef.current = true;
    if (renderTriggerRef.current) renderTriggerRef.current();
  };

  const handleSeek = (timeVal: number) => {
    setCurrentTimeMs(timeVal);
    currentTimeMsRef.current = timeVal;
    synchronizedPlayer.seek(timeVal / 1000);
    lastScheduledTimeMs.current = timeVal;
    notesScheduledTracker.current.clear();
    synthInstance.silenceAll();
    if (timelineProgressRef.current && effectiveDurationMs > 0) {
      const pct = Math.min(100, Math.max(0, (timeVal / effectiveDurationMs) * 100));
      timelineProgressRef.current.style.width = `${pct}%`;
      if (timelineThumbRef.current) {
        timelineThumbRef.current.style.left = `calc(${pct}% - 6px)`;
      }
    }
    if (scrubberInputRef.current) {
      scrubberInputRef.current.value = String(Math.round(timeVal));
    }
    const formatted = formatTimeWithMs(timeVal);
    if (timelineTimeTextRef.current) timelineTimeTextRef.current.textContent = formatted;
    if (statusTimeTextRef.current) statusTimeTextRef.current.textContent = formatted;
    if (statusSecondsTextRef.current) statusSecondsTextRef.current.textContent = `(${(timeVal / 1000).toFixed(3)}s)`;
    osmdCursorSyncRef.current?.(timeVal);
    shouldSnapCameraRef.current = true;
    if (renderTriggerRef.current) renderTriggerRef.current();
  };

  const handleTransposeChange = (delta: number) => {
    setTranspose(prev => Math.max(-12, Math.min(12, prev + delta)));
  };

  const handleTransposeSet = (val: number) => {
    setTranspose(Math.max(-12, Math.min(12, val)));
  };

  const handleKeyMouseDown = useCallback((pitch: number) => {
    synthInstance.startNote(pitch, 75, true);
    triggerKeyPress(pitch);
  }, [triggerKeyPress]);

  const handleKeyMouseUp = useCallback((pitch: number) => {
    synthInstance.stopNote(pitch);
    triggerKeyRelease(pitch);
  }, [triggerKeyRelease]);

  const handleCustomMIDIUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const arrayBuffer = evt.target?.result as ArrayBuffer;
        const parsed = parseMIDIFile(arrayBuffer, file.name);

        const newSong: Song = {
          id: `custom-${Date.now()}`,
          title: parsed.title,
          composer: `${parsed.numTracks || 1} ${parsed.numTracks === 1 ? 'Instrument' : 'Instruments'} · MIDI Score`,
          difficulty: 'Intermediate',
          genre: 'User File',
          durationMs: parsed.durationMs,
          notes: parsed.notes,
          bpm: parsed.bpm,
          tracks: parsed.tracks.map(t => ({
            id: t.id,
            name: t.name,
            instrument: t.instrument,
            notes: t.notes,
          })),
        };

        setSongs(prev => [newSong, ...prev]);
        setSelectedSongId(newSong.id);
        setTranspose(0);
        setUploadError(null);
        setCurrentTimeMs(0);
        setIsPlaying(false);
      } catch (err: any) {
        setUploadError(err?.message || 'Unable to parse MIDI format. Please ensure it is a valid Standard MIDI file.');
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const formatTime = (ms: number) => {
    const totalSeconds = Math.floor(ms / 1000);
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    const mill = Math.floor((ms % 1000) / 100);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${mill}`;
  };

  const formatTimeWithMs = (ms: number) => {
    const totalSeconds = Math.max(0, ms) / 1000;
    const mins = Math.floor(totalSeconds / 60);
    const secs = Math.floor(totalSeconds % 60);
    const mill = Math.floor(Math.max(0, ms) % 1000);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${mill.toString().padStart(3, '0')}`;
  };

  const getTransposedKeyName = (baseKey: string | undefined, transposeSemitones: number): string => {
    const rawKey = (baseKey || 'C').trim();
    const chromaticSharps = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
    const chromaticFlats  = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
    const noteIndexMap: Record<string, number> = {
      'c': 0, 'b#': 0,
      'c#': 1, 'db': 1, 'c♯': 1, 'd♭': 1,
      'd': 2,
      'd#': 3, 'eb': 3, 'd♯': 3, 'e♭': 3,
      'e': 4, 'fb': 4,
      'f': 5, 'e#': 5,
      'f#': 6, 'gb': 6, 'f♯': 6, 'g♭': 6,
      'g': 7,
      'g#': 8, 'ab': 8, 'g♯': 8, 'a♭': 8,
      'a': 9,
      'a#': 10, 'bb': 10, 'a♯': 10, 'b♭': 10,
      'b': 11, 'cb': 11
    };

    const match = rawKey.match(/^([A-Ga-g][#b♯♭]?)(.*)$/);
    if (!match) {
      const targetIndex = ((0 + transposeSemitones) % 12 + 12) % 12;
      return chromaticSharps[targetIndex];
    }

    const root = match[1].toLowerCase();
    const suffix = match[2];
    const baseIndex = noteIndexMap[root] ?? 0;
    const targetIndex = ((baseIndex + transposeSemitones) % 12 + 12) % 12;
    const isFlatKey = rawKey.includes('b') || rawKey.includes('♭') || rawKey.toLowerCase().startsWith('f');
    const targetNote = isFlatKey ? chromaticFlats[targetIndex] : chromaticSharps[targetIndex];
    return `${targetNote}${suffix}`;
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    if (!isTrialUser && creditBalance === 0) {
      showCreditsPrompt({ kind: 'out' });
      return;
    }
    const file = e.dataTransfer.files?.[0];
    if (file) {
      validateAndPrepAudio(file);
    }
  };

  const addDiagnosticLog = (type: 'info' | 'success' | 'warn' | 'error', message: string) => {
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setDiagnosticLogs(prev => [
      { id: `${Date.now()}-${Math.random().toString(36).substring(2, 7)}`, time, type, message },
      ...prev.slice(0, 49)
    ]);
  };

  const getFriendlyProgressMessage = (p: TranscriptionProgress | null): string => {
    if (!p) return 'Preparing transcription...';
    if (p.stage === 'uploading') return 'Uploading audio file...';
    if (p.stage === 'submitting-job') return 'Processing audio with neural transcription...';
    if (p.stage === 'processing') return 'Analyzing instruments, harmony & polyphonic notes...';
    if (p.stage === 'complete') return 'Your MIDI score is ready!';
    if (p.stage === 'error') return 'Transcription encountered an issue.';
    const rawMsg = p.message || 'Transcribing audio...';
    return rawMsg
      .replace(/Mirelo\s*(GPU\s*cluster|pipeline|server)?/gi, 'neural audio engine')
      .replace(/ticket endpoint/gi, 'secure storage')
      .replace(/GPU cluster/gi, 'audio engine');
  };

  const formatTrackName = (name: string): string => {
    if (!name) return 'Instrument';
    return name
      .replace(/[_-]+/g, ' ')
      .trim()
      .split(/\s+/)
      .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
  };

  // Helper to cleanly activate a completed transcription in Studio using direct parseMIDIFile on binary .mid artifact
  const applyCompletedTranscription = useCallback(async (result: NormalizedTranscription, switchTab: boolean = true, explicitJobId?: string) => {
    setActiveTranscription(result);
    const preferred = getPreferredTrackIds(result.tracks);
    setSelectedTrackIds(preferred);
    setTranscriptionHistory(prev => [result, ...prev.filter(t => t.id !== result.id)]);

    const rawJobId = explicitJobId || result.metadata?.jobId;
    const jobId = cleanJobId(rawJobId);

    if (!jobId) {
      console.error('[Mirelo Direct] No valid Mirelo Job ID provided to applyCompletedTranscription');
      setTranscribeProgress(null);
      setTranscribeError("Couldn't retrieve the MIDI file for this transcription. Please try again.");
      addDiagnosticLog('error', 'Studio transition aborted: Missing valid Mirelo Job ID');
      return;
    }

    let newSong: Song;

    try {
      const midRes = await authFetch(`/api/transcribe/midi-file/${encodeURIComponent(jobId)}`);
      if (!midRes.ok) throw new Error(`HTTP ${midRes.status} fetching binary .mid file for job ${jobId}`);
      const arrayBuffer = await midRes.arrayBuffer();

      const parsed = parseMIDIFile(arrayBuffer, result.title);

      const songDbId = result.metadata?.songId;
      let resolvedAudioUrl = result.audioUrl;

      const fetchPresignedAudioUrl = async (): Promise<string | undefined> => {
        if (!songDbId) return undefined;
        try {
          const aResp = await authFetch(`/api/songs/${encodeURIComponent(songDbId)}/audio-url`);
          if (aResp.ok) {
            const aData = await aResp.json();
            if (aData.success && aData.audioUrl) {
              return aData.audioUrl;
            }
          }
        } catch (audioUrlErr: any) {
          console.warn('[PostTranscription] Presigned audio URL lookup notice:', audioUrlErr?.message);
        }
        return undefined;
      };

      if (!resolvedAudioUrl && songDbId) {
        resolvedAudioUrl = await fetchPresignedAudioUrl();
      }

      const defaultTrackIds = parsed.tracks.length > 0
        ? getDefaultTrackIds(parsed.tracks.map(t => ({ id: t.id, name: t.name, instrument: t.instrument, notes: t.notes })))
        : [];

      newSong = {
        id: songDbId ? `song-${songDbId}` : `transcribed-${jobId}-${Date.now()}`,
        songDbId: songDbId || undefined,
        title: parsed.title && parsed.title !== 'transcription' ? parsed.title : (transcribeFile?.name ? transcribeFile.name.replace(/\.[^/.]+$/, '') : 'Transcribed Audio'),
        composer: `${parsed.numTracks || 1} ${parsed.numTracks === 1 ? 'Instrument' : 'Instruments'} · Audio to MIDI`,
        difficulty: parsed.notes.length > 200 ? 'Advanced' : 'Intermediate',
        genre: 'Transcribed Score',
        durationMs: parsed.durationMs,
        notes: parsed.notes,
        bpm: parsed.bpm,
        tracks: parsed.tracks.map(t => ({
          id: t.id,
          name: t.name,
          instrument: t.instrument,
          notes: t.notes,
        })),
        rawMidiUrl: `/api/transcribe/midi-file/${jobId}`,
        sheetMusicPdfUrl: result.sheetMusicPdfUrl,
        musicXmlUrl: result.musicXmlUrl,
        audioUrl: resolvedAudioUrl,
        jobId: jobId,
      };

      if (newSong.tracks && newSong.tracks.length > 0) {
        setSelectedTrackIds(defaultTrackIds);
      }

      const initialNotesForSync = defaultTrackIds.length > 0 && newSong.tracks
        ? newSong.tracks.filter(t => defaultTrackIds.includes(t.id)).flatMap(t => t.notes)
        : newSong.notes;
      const syncId = newSong.songDbId || newSong.jobId || newSong.id;

      // Initialize synchronized player with Signalsmith Stretch + master hardware clock
      if (resolvedAudioUrl) {
        await synchronizedPlayer.loadSong({
          songId: syncId,
          audioUrl: resolvedAudioUrl,
          midiNotes: initialNotesForSync.length > 0 ? initialNotesForSync : newSong.notes,
          durationSec: newSong.durationMs / 1000,
          initialSettings: {
            originalAudioVolume: 1.0,
            midiVolume: 0.3,
            syncEnabled: true,
          }
        });

        // If local blob decoding failed (e.g. mobile video container .mov/.mp4), fall back to R2 extracted audio
        if (!synchronizedPlayer.hasLoadedAudio() && songDbId && resolvedAudioUrl.startsWith('blob:')) {
          const r2AudioUrl = await fetchPresignedAudioUrl();
          if (r2AudioUrl) {
            resolvedAudioUrl = r2AudioUrl;
            newSong.audioUrl = r2AudioUrl;
            await synchronizedPlayer.loadSong({
              songId: syncId,
              audioUrl: r2AudioUrl,
              midiNotes: initialNotesForSync.length > 0 ? initialNotesForSync : newSong.notes,
              durationSec: newSong.durationMs / 1000,
              initialSettings: {
                originalAudioVolume: 1.0,
                midiVolume: 0.3,
                syncEnabled: true,
              }
            });
          }
        }
      } else {
        await synchronizedPlayer.loadSong({
          songId: syncId,
          midiNotes: initialNotesForSync.length > 0 ? initialNotesForSync : newSong.notes,
          durationSec: newSong.durationMs / 1000,
        });
      }

      const audioLoaded = synchronizedPlayer.hasLoadedAudio();
      setSyncMode(audioLoaded ? 'sync' : 'midi-only');

      const activeUid = sessionUserIdRef.current;
      if (activeUid) {
        // Prevent the subsequent fetchLibraryMIDIs() call from running page-reload auto-restore
        hasAutoRestoredSongRef.current = activeUid;
        try {
          localStorage.setItem(`pitchscribe_active_song_${activeUid}`, songDbId || jobId);
        } catch (_) {}
      }
    } catch (err: any) {
      console.error('[Mirelo Direct] Binary fetch failed:', err.message);
      setTranscribeProgress(null);
      setTranscribeError(`Failed to load binary MIDI artifact: ${err.message}`);
      addDiagnosticLog('error', `Studio transition aborted: ${err.message}`);
      return;
    }

    // Keep synchronous refs up to date immediately before calling library refresh
    const nextSongs = [newSong, ...songsRef.current.filter(s => s.id !== newSong.id && (!newSong.jobId || s.jobId !== newSong.jobId))];
    songsRef.current = nextSongs;
    activeSongRef.current = newSong;

    setTranscribeProgress(null);
    setSongs(nextSongs);
    setSelectedSongId(newSong.id);
    setTranspose(0);
    setTempoScale(1.0);
    setCurrentTimeMs(0);
    currentTimeMsRef.current = 0;
    setIsPlaying(false);
    notesScheduledTracker.current.clear();
    synthInstance.silenceAll();
    synchronizedPlayer.pause();
    synchronizedPlayer.seek(0);

    if (switchTab) {
      setActiveTab('player');
    }

    // Refresh library and credit balance when a transcription completes
    fetchLibraryMIDIsRef.current();
    fetchCreditBalanceRef.current();

    addDiagnosticLog('success', `[Studio Transition] Active song updated to "${newSong.title}" (${newSong.notes.length} notes, ${newSong.tracks?.length || 1} tracks).`);
  }, []);

  // Library Ref & Fetch Implementation
  const formatAudioDuration = (seconds: number): string => {
    if (!seconds || isNaN(seconds) || seconds <= 0) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const formatCompletedDate = (isoString?: string): string => {
    if (!isoString) return '';
    try {
      const d = new Date(isoString);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
      });
    } catch {
      return '';
    }
  };

  const fetchLibraryMIDIsRef = useRef<() => void>(() => {});
  const handleOpenLibraryMidiInStudioRef = useRef<(item: LibraryMidiItem, opts?: { silentRestore?: boolean }) => Promise<void>>(async () => {});

  const fetchLibraryMIDIs = useCallback(async () => {
    if (!session?.user?.id) {
      setLibraryItems([]);
      setIsLibraryLoading(false);
      setLoadedLibraryUserId(null);
      setOnboardingDismissed(false);
      setLibraryError(null);
      return;
    }

    setIsLibraryLoading(true);
    setLibraryError(null);

    try {
      const songsFromApi: LibraryMidiItem[] = [];
      const seenJobIds = new Set<string>();

      // 1. Always fetch persistent songs from /api/songs
      try {
        const songsRes = await authFetch('/api/songs');
        if (songsRes.ok) {
          const songsData = await songsRes.json();
          if (songsData.success && Array.isArray(songsData.songs)) {
            for (const s of songsData.songs) {
              if (s.jobId) seenJobIds.add(s.jobId);
              songsFromApi.push({
                songId: s.id,
                jobId: s.jobId,
                sourceName: s.originalFilename || s.title,
                cleanTitle: s.title,
                audioSeconds: s.durationSeconds || 0,
                noteCount: s.noteCount || 0,
                tempoBpm: null,
                completedAt: s.createdAt,
                storagePath: s.midiStoragePath || `${session.user.id}/${s.jobId}.mid`,
                sizeBytes: 0,
                hasOriginalAudio: Boolean(s.hasOriginalAudio),
                sheetMusicPdfUrl: s.sheetMusicPdfUrl || null,
                musicXmlUrl: s.musicXmlUrl || null,
                settings: s.settings || {},
              });
            }
          }
        } else {
          console.warn(`[Library] /api/songs returned HTTP ${songsRes.status}`);
        }
      } catch (apiErr: any) {
        console.warn('[Library] /api/songs fetch notice:', apiErr?.message);
      }

      // 2. Also check transcription_jobs & midi_files for any legacy jobs not yet in songs
      const legacyItems: LibraryMidiItem[] = [];
      try {
        const { data: jobs, error: jobsError } = await supabase
          .from('transcription_jobs')
          .select('id, source_name, audio_seconds, note_count, tempo_bpm, status, completed_at, created_at')
          .eq('status', 'succeeded')
          .order('completed_at', { ascending: false });

        if (!jobsError && jobs && jobs.length > 0) {
          const remainingJobs = jobs.filter((j: any) => !seenJobIds.has(j.id));
          if (remainingJobs.length > 0) {
            const jobIds = remainingJobs.map((j: any) => j.id);
            const { data: files, error: filesError } = await supabase
              .from('midi_files')
              .select('job_id, storage_path, size_bytes, note_count')
              .in('job_id', jobIds);

            if (!filesError && files) {
              const filesByJobId = new Map<string, any>();
              files.forEach((f: any) => filesByJobId.set(f.job_id, f));

              for (const job of remainingJobs) {
                const file = filesByJobId.get(job.id);
                if (file) {
                  const rawName = job.source_name || 'Untitled';
                  const cleanTitle = rawName.replace(/\.[^/.]+$/, '').replace(/_/g, ' ');
                  legacyItems.push({
                    jobId: job.id,
                    sourceName: rawName,
                    cleanTitle,
                    audioSeconds: Number(job.audio_seconds) || 0,
                    noteCount: file.note_count ?? job.note_count ?? 0,
                    tempoBpm: job.tempo_bpm ? Math.round(job.tempo_bpm) : null,
                    completedAt: job.completed_at || job.created_at,
                    storagePath: file.storage_path,
                    sizeBytes: file.size_bytes || 0,
                    hasOriginalAudio: false,
                  });
                }
              }
            }
          }
        }
      } catch (_) {}

      const mergedItems = [...songsFromApi, ...legacyItems];
      setLibraryItems(mergedItems);

      // Backfill songDbId/settings if a freshly transcribed song is already active in memory
      if (songsFromApi.length > 0) {
        const byJob = new Map(songsFromApi.filter(i => i.jobId).map(i => [i.jobId, i]));
        setSongs(prev => prev.map(s => {
          if (!s.songDbId && s.jobId && byJob.has(s.jobId)) {
            const match = byJob.get(s.jobId)!;
            if (match.songId && synchronizedPlayer.getCurrentSongId() === s.jobId) {
              synchronizedPlayer.promoteSongId(s.jobId, match.songId);
            }
            return {
              ...s,
              songDbId: match.songId,
              settings: match.settings,
              sheetMusicPdfUrl: s.sheetMusicPdfUrl || match.sheetMusicPdfUrl || undefined,
              musicXmlUrl: s.musicXmlUrl || match.musicXmlUrl || undefined,
            };
          }
          return s;
        }));
      }

      // Auto-restore the user's last opened song after page reload (runs once per session, only when nothing is loaded/transcribing)
      if (
        hasAutoRestoredSongRef.current !== session.user.id &&
        mergedItems.length > 0 &&
        !activeSongRef.current &&
        !isTranscribingRef.current
      ) {
        hasAutoRestoredSongRef.current = session.user.id;
        let savedRef: string | null = null;
        try {
          savedRef = localStorage.getItem(`pitchscribe_active_song_${session.user.id}`);
        } catch (_) {}
        if (savedRef) {
          const targetItem = mergedItems.find(
            (i) => i.songId === savedRef || i.jobId === savedRef
          );
          if (targetItem) {
            void handleOpenLibraryMidiInStudioRef.current(targetItem, { silentRestore: true });
          }
        }
      }
    } catch (err: any) {
      console.error('[Library] Failed to fetch MIDIs:', err?.message);
      setLibraryError("We couldn't load your MIDIs.");
    } finally {
      setIsLibraryLoading(false);
      setLoadedLibraryUserId(session.user.id);
    }
  }, [session?.user?.id]);

  useEffect(() => {
    fetchLibraryMIDIsRef.current = fetchLibraryMIDIs;
  }, [fetchLibraryMIDIs]);

  useEffect(() => {
    fetchLibraryMIDIs();
  }, [fetchLibraryMIDIs]);

  const handleOpenLibraryMidiInStudio = async (
    item: LibraryMidiItem,
    options?: { silentRestore?: boolean }
  ) => {
    if (workingJobId) return;

    const activeUid = session?.user?.id || sessionUserIdRef.current;
    if (activeUid) {
      try {
        localStorage.setItem(`pitchscribe_active_song_${activeUid}`, item.songId || item.jobId);
      } catch (_) {}
    }

    const librarySongId = item.songId ? `song-${item.songId}` : `library-${item.jobId}`;
    const existingSong = songsRef.current.find(s => s.id === librarySongId || (item.songId && s.songDbId === item.songId) || (item.jobId && s.jobId === item.jobId));
    const expectedSyncId = existingSong ? (existingSong.songDbId || existingSong.jobId || existingSong.id) : null;
    const isSyncReady = Boolean(
      existingSong &&
      synchronizedPlayer.getCurrentSongId() === expectedSyncId &&
      (!item.hasOriginalAudio || synchronizedPlayer.hasLoadedAudio())
    );

    if (existingSong && isSyncReady) {
      setSelectedSongId(existingSong.id);
      setTranspose(existingSong.settings?.transpose ?? 0);
      setTempoScale(existingSong.settings?.tempoRatio ?? 1.0);
      if (existingSong.tracks && existingSong.tracks.length > 0) {
        setSelectedTrackIds(getDefaultTrackIds(existingSong.tracks));
      }
      setCurrentTimeMs(0);
      currentTimeMsRef.current = 0;
      setIsPlaying(false);
      notesScheduledTracker.current.clear();
      synthInstance.silenceAll();
      synchronizedPlayer.pause();
      synchronizedPlayer.seek(0);
      if (!options?.silentRestore) {
        setActiveTab('player');
      }
      return;
    }

    setWorkingJobId(item.jobId);
    setWorkingAction('open');
    setRowError(null);

    try {
      // 1. Fetch fresh presigned audio URL from R2 only for songs with persisted original audio
      let audioUrl: string | undefined = existingSong?.audioUrl;
      if (item.songId && item.hasOriginalAudio !== false) {
        try {
          const aResp = await authFetch(`/api/songs/${encodeURIComponent(item.songId)}/audio-url`);
          if (aResp.ok) {
            const aData = await aResp.json();
            if (aData.success && aData.audioUrl) {
              audioUrl = aData.audioUrl;
            }
          } else {
            console.warn(`[Library] /api/songs/${item.songId}/audio-url returned HTTP ${aResp.status}`);
          }
        } catch (audioErr: any) {
          console.warn('[Library] Could not fetch fresh presigned audio URL:', audioErr?.message);
        }
      }

      // 2. Fetch MIDI file from Supabase storage or server endpoint
      let arrayBuffer: ArrayBuffer;
      const { data, error } = await supabase.storage
        .from('midi-files')
        .download(item.storagePath);

      if (!error && data) {
        arrayBuffer = await data.arrayBuffer();
      } else {
        const midRes = await authFetch(`/api/transcribe/midi-file/${encodeURIComponent(item.jobId)}`);
        if (!midRes.ok) throw new Error('Download failed');
        arrayBuffer = await midRes.arrayBuffer();
      }

      const parsed = parseMIDIFile(arrayBuffer, `${item.cleanTitle}.mid`);

      const newSong: Song = {
        id: librarySongId,
        songDbId: item.songId,
        jobId: item.jobId,
        title: item.cleanTitle,
        composer: `${parsed.numTracks || 1} ${parsed.numTracks === 1 ? 'Instrument' : 'Instruments'} · ${audioUrl ? 'Original Audio + MIDI' : 'Audio to MIDI'}`,
        difficulty: parsed.notes.length > 200 ? 'Advanced' : 'Intermediate',
        genre: 'Transcribed Score',
        durationMs: parsed.durationMs,
        notes: parsed.notes,
        bpm: parsed.bpm,
        audioUrl,
        sheetMusicPdfUrl: item.sheetMusicPdfUrl || existingSong?.sheetMusicPdfUrl || undefined,
        musicXmlUrl: item.musicXmlUrl || existingSong?.musicXmlUrl || undefined,
        tracks: parsed.tracks.map(t => ({
          id: t.id,
          name: t.name,
          instrument: t.instrument,
          notes: t.notes,
        })),
        settings: item.settings,
      };

      const defaultTrackIds = newSong.tracks && newSong.tracks.length > 0
        ? getDefaultTrackIds(newSong.tracks)
        : [];
      if (defaultTrackIds.length > 0) {
        setSelectedTrackIds(defaultTrackIds);
      }

      const notesForSync = defaultTrackIds.length > 0 && newSong.tracks
        ? newSong.tracks.filter(t => defaultTrackIds.includes(t.id)).flatMap(t => t.notes)
        : parsed.notes;

      // Load synchronized player with Signalsmith Stretch + master hardware clock
      await synchronizedPlayer.loadSong({
        songId: item.songId || item.jobId,
        audioUrl,
        midiNotes: notesForSync.length > 0 ? notesForSync : parsed.notes,
        durationSec: parsed.durationMs / 1000,
        initialSettings: item.settings,
      });

      // Restore user settings if present
      if (item.settings) {
        if (typeof item.settings.originalAudioVolume === 'number') setOriginalAudioVolume(item.settings.originalAudioVolume);
        if (typeof item.settings.midiVolume === 'number') setMidiVolume(item.settings.midiVolume);
        if (typeof item.settings.mutedOriginal === 'boolean') setIsOriginalAudioMuted(item.settings.mutedOriginal);
        if (typeof item.settings.mutedMidi === 'boolean') setIsMidiMuted(item.settings.mutedMidi);
        if (typeof item.settings.syncEnabled === 'boolean') setSyncMode(item.settings.syncEnabled ? 'sync' : 'midi-only');
        if (typeof item.settings.transpose === 'number') setTranspose(item.settings.transpose);
        if (typeof item.settings.tempoRatio === 'number') setTempoScale(item.settings.tempoRatio);
      } else {
        setSyncMode(audioUrl ? 'sync' : 'midi-only');
      }

      setSongs(prev => [newSong, ...prev.filter(s => s.id !== newSong.id && (!newSong.songDbId || s.songDbId !== newSong.songDbId))]);
      setSelectedSongId(newSong.id);
      setCurrentTimeMs(0);
      currentTimeMsRef.current = 0;
      setIsPlaying(false);
      notesScheduledTracker.current.clear();
      synthInstance.silenceAll();
      if (!options?.silentRestore) {
        setActiveTab('player');
      }
    } catch (err: any) {
      console.error('[Library] Open in Studio error:', err?.message);
      if (!options?.silentRestore) {
        setRowError({
          jobId: item.jobId,
          message: "Couldn't open this song. Please try again.",
        });
      }
    } finally {
      setWorkingJobId(null);
      setWorkingAction(null);
    }
  };

  useEffect(() => {
    handleOpenLibraryMidiInStudioRef.current = handleOpenLibraryMidiInStudio;
  });

  const handleDeleteSong = async (item: LibraryMidiItem) => {
    if (workingJobId) return;
    setConfirmDeleteJobId(null);
    setWorkingJobId(item.jobId);
    setWorkingAction('delete');
    setRowError(null);

    try {
      if (item.songId) {
        const resp = await authFetch(`/api/songs/${encodeURIComponent(item.songId)}`, {
          method: 'DELETE',
        });
        const data = await resp.json();
        if (!data.success) {
          throw new Error(data.error || 'Failed to delete song');
        }
      } else {
        if (item.storagePath) {
          await supabase.storage.from('midi-files').remove([item.storagePath]);
        }
        await supabase.from('midi_files').delete().eq('job_id', item.jobId);
      }

      const activeUid = session?.user?.id || sessionUserIdRef.current;
      if (activeUid) {
        try {
          const savedRef = localStorage.getItem(`pitchscribe_active_song_${activeUid}`);
          if (savedRef && (savedRef === item.songId || savedRef === item.jobId)) {
            localStorage.removeItem(`pitchscribe_active_song_${activeUid}`);
          }
        } catch (_) {}
      }

      setSongs(prev => prev.filter(s => s.songDbId !== item.songId && s.id !== `library-${item.jobId}` && s.jobId !== item.jobId));
      await fetchLibraryMIDIs();
    } catch (err: any) {
      console.error('[Library] Delete error:', err?.message);
      setRowError({
        jobId: item.jobId,
        message: "Failed to delete song. Please try again.",
      });
    } finally {
      setWorkingJobId(null);
      setWorkingAction(null);
    }
  };

  const handleDownloadLibraryMidi = async (item: LibraryMidiItem) => {
    if (workingJobId) return;

    setWorkingJobId(item.jobId);
    setWorkingAction('download');
    setRowError(null);

    try {
      const { data, error } = await supabase.storage
        .from('midi-files')
        .download(item.storagePath);

      if (error || !data) {
        throw error || new Error('Download failed');
      }

      const cleanTitle = (item.cleanTitle || '')
        .replace(/[/\\:*?"<>|]/g, '')
        .trim();
      const downloadName = cleanTitle ? `${cleanTitle}.mid` : 'Transcription.mid';

      const blobUrl = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = downloadName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } catch (err: any) {
      console.error('[Library] Download MIDI error:', err?.message);
      setRowError({
        jobId: item.jobId,
        message: "Couldn't download your MIDI. Please try again.",
      });
    } finally {
      setWorkingJobId(null);
      setWorkingAction(null);
    }
  };

  // Credit Balance Fetch Implementation
  const fetchCreditBalanceRef = useRef<() => Promise<number | null> | void>(() => {});

  const fetchCreditBalance = useCallback(async (): Promise<number | null> => {
    if (isLocalTestMode) {
      // No credit ledger in local preview mode: null balance = "not gated"
      // (the transcribe handler only blocks on a non-null insufficient balance).
      setCreditBalance(null);
      setIsCreditBalanceLoading(false);
      return null;
    }
    if (!session?.user?.id) {
      setCreditBalance(null);
      setIsCreditBalanceLoading(false);
      return null;
    }

    setIsCreditBalanceLoading(true);
    try {
      const { data, error } = await supabase
        .from('credit_balances')
        .select('balance')
        .maybeSingle();

      if (error) {
        console.warn('[Credits] Could not fetch balance:', error.message);
        setCreditBalance(0);
        return 0;
      }
      const bal = data?.balance ?? 0;
      setCreditBalance(bal);
      return bal;
    } catch (err: any) {
      console.warn('[Credits] Exception loading balance:', err?.message);
      setCreditBalance(0);
      return 0;
    } finally {
      setIsCreditBalanceLoading(false);
    }
  }, [session?.user?.id]);

  useEffect(() => {
    fetchCreditBalanceRef.current = fetchCreditBalance;
  }, [fetchCreditBalance]);

  useEffect(() => { creditBalanceRef.current = creditBalance; }, [creditBalance]);
  useEffect(() => { userClipLimitsRef.current = userClipLimits; }, [userClipLimits]);

  const refreshBilling = useCallback(async (): Promise<{ balance: number | null; hasActivePlan: boolean }> => {
    await fetchCreditBalance();
    await fetchUserLimitsRef.current();
    return { balance: creditBalanceRef.current, hasActivePlan: Boolean(userClipLimitsRef.current.hasActivePlan) };
  }, [fetchCreditBalance]);

  // Return from embedded Whop checkout (off-site step): read status BEFORE treating as a sale.
  // Credits/plans still come only from webhooks — here we just poll until they land (max ~30s).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const status = params.get('status');
    if (!status) return;
    let pending: { baselineBalance: number | null; baselineHasPlan: boolean; startedAt: number } | null = null;
    try {
      const raw = sessionStorage.getItem('pitchscribe_whop_pending');
      if (raw) pending = JSON.parse(raw);
    } catch {}
    params.delete('status');
    params.delete('payment');
    const qs = params.toString();
    window.history.replaceState({}, document.title, qs ? `?${qs}` : window.location.pathname);
    if (status === 'failed' || status === 'canceled') {
      try { sessionStorage.removeItem('pitchscribe_whop_pending'); } catch {}
      setPaymentReturn('failed');
      return;
    }
    if (status === 'succeeded' && pending) {
      const startedAt = pending.startedAt || Date.now();
      setPaymentReturn('processing');
      const deadline = Math.max(Date.now() + 30000, startedAt + 30000);
      const timer = setInterval(async () => {
        const res = await refreshBilling();
        const credited =
          (res.balance !== null && pending!.baselineBalance !== null && res.balance > pending!.baselineBalance) ||
          (res.hasActivePlan && !pending!.baselineHasPlan);
        if (credited) {
          clearInterval(timer);
          trackEvent('checkout_completed', { tier: (pending as { tier?: string } | null)?.tier ?? 'unknown' });
          setPaymentReturn('success');
          try { sessionStorage.removeItem('pitchscribe_whop_pending'); } catch {}
        } else if (Date.now() > deadline) {
          clearInterval(timer);
          setPaymentReturn('timeout');
          try { sessionStorage.removeItem('pitchscribe_whop_pending'); } catch {}
        }
      }, 3000);
      return () => clearInterval(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load when user is signed in
  useEffect(() => {
    fetchCreditBalance();
  }, [fetchCreditBalance]);

  // Fetch active user clip limits from server
  const fetchUserLimits = useCallback(async () => {
    if (!session?.user) return;
    try {
      const res = await authFetch('/api/me/limits');
      if (res.ok) {
        const data = await res.json();
        if (data.success && typeof data.maxClipSeconds === 'number') {
          const hasActivePlan = Boolean(data.hasActivePlan);
          setUserClipLimits({
            maxClipSeconds: data.maxClipSeconds,
            tier: data.tier || (hasActivePlan ? 'starter' : 'free'),
            hasActivePlan,
            trialRemaining: typeof data.trial?.remaining === 'number' ? data.trial.remaining : null,
            trialEndsAt: data.trial?.endsAt || null,
          });
        }
      }
    } catch (_) {} finally {
      setLimitsResolvedUserId(session?.user?.id ?? null);
    }
  }, [session?.user]);

  useEffect(() => { fetchUserLimitsRef.current = fetchUserLimits; }, [fetchUserLimits]);

  useEffect(() => {
    fetchUserLimits();
  }, [fetchUserLimits]);

  // Handle return from checkout with ?checkout=success
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('checkout') === 'success') {
        addDiagnosticLog('success', 'Payment confirmed! Checking your plan status and updating credits...');
        fetchUserLimits();
        fetchCreditBalance();
        const cleanUrl = window.location.pathname + (params.get('debug') ? '?debug=1' : '');
        window.history.replaceState({}, document.title, cleanUrl);
      }

      if (window.location.pathname === '/pricing' || window.location.search.includes('pricing=1')) {
        openPricing('deep_link');
      }
    }
  }, [fetchUserLimits, fetchCreditBalance]);

  // Re-fetch limits whenever Audio Transcription screen opens
  useEffect(() => {
    if (activeTab === 'transcriber') {
      fetchUserLimits();
    }
  }, [activeTab, fetchUserLimits]);

  // Check Mirelo server backend configuration and restore active job if present
  useEffect(() => {
    setIsCheckingConfig(true);
    checkMireloServerConfig()
      .then(cfg => {
        setServerConfig(cfg);
        if (cfg.defaultProvider && !localStorage.getItem('ps_transcription_provider')) {
          setTranscriptionProvider(cfg.defaultProvider === 'dettato' ? 'dettato' : 'mirelo');
        }
        setIsCheckingConfig(false);
        if (cfg.hasApiKey) {
          addDiagnosticLog('success', 'Mirelo backend ready. MIRELO_API_KEY detected securely in server environment.');
        } else {
          addDiagnosticLog('warn', 'MIRELO_API_KEY not found on server. Live transcription requires the server secret, or use the multi-track test arpeggio.');
        }
      })
      .catch(err => {
        setIsCheckingConfig(false);
        addDiagnosticLog('error', `Failed to reach /api/transcribe/config: ${err.message}`);
      });

    // Check for pending active job in localStorage
    const savedJobId = cleanJobId(localStorage.getItem('mirelo_active_job_id'));
    const savedFileName = localStorage.getItem('mirelo_active_job_name') || 'Recovered Audio';
    if (savedJobId) {
      setActiveJobId(savedJobId);
      addDiagnosticLog('info', `Found active Mirelo job in storage (${savedJobId}). Resuming status polling...`);
      setIsTranscribing(true);

      resumeMireloJob(savedJobId, savedFileName, (p) => {
        setTranscribeProgress(p);
        addDiagnosticLog('info', `[${p.stage.toUpperCase()}] ${p.message}`);
      })
        .then(async (result) => {
          localStorage.removeItem('mirelo_active_job_id');
          localStorage.removeItem('mirelo_active_job_name');
          setActiveJobId(null);
          await applyCompletedTranscription(result, true, savedJobId);
          void maybeShowFinishedCreditsPrompt();
        })
        .catch((err) => {
          setTranscribeProgress(null);
          setTranscribeError(`Could not recover job ${savedJobId}: ${err.message}`);
          addDiagnosticLog('error', `Job recovery notice: ${err.message}`);
        })
        .finally(() => {
          setIsTranscribing(false);
        });
    }
  }, [applyCompletedTranscription]);

  // Mobile Safari Lifecycle Auto-Recovery (visibilitychange, pageshow, focus)
  useEffect(() => {
    const handleMobileResume = () => {
      if (document.visibilityState === 'visible') {
        fetchCreditBalanceRef.current();
        const savedJobId = localStorage.getItem('mirelo_active_job_id');
        const targetId = activeJobId || savedJobId;
        if (targetId && !isTranscribing) {
          handleResumeExistingJob(targetId);
        }
      }
    };

    document.addEventListener('visibilitychange', handleMobileResume);
    window.addEventListener('pageshow', handleMobileResume);
    window.addEventListener('focus', handleMobileResume);

    return () => {
      document.removeEventListener('visibilitychange', handleMobileResume);
      window.removeEventListener('pageshow', handleMobileResume);
      window.removeEventListener('focus', handleMobileResume);
    };
  }, [activeJobId, isTranscribing]);

  const isVideoFile = (file: File | { name: string; type?: string }): boolean => {
    const ext = file.name.split('.').pop()?.toLowerCase();
    const isVideoExt = ext === 'mp4' || ext === 'mov' || ext === 'm4v' || (ext === 'webm' && file.type?.startsWith('video/'));
    return Boolean(isVideoExt || (file.type && file.type.startsWith('video/')));
  };

  const probeMediaDuration = async (file: File, isVideo: boolean): Promise<number> => {
    return new Promise<number>((resolve) => {
      let isDone = false;
      let url = '';
      try {
        url = URL.createObjectURL(file);
      } catch {
        resolve(0);
        return;
      }

      const media = isVideo ? document.createElement('video') : document.createElement('audio');
      media.preload = 'metadata';

      const cleanup = (val: number) => {
        if (isDone) return;
        isDone = true;
        clearTimeout(timer);
        media.onloadedmetadata = null;
        media.ondurationchange = null;
        media.onerror = null;
        try {
          URL.revokeObjectURL(url);
        } catch (_) {}
        media.src = '';
        resolve(isNaN(val) || !isFinite(val) ? 0 : val);
      };

      const timer = setTimeout(() => cleanup(0), 3000);
      media.onloadedmetadata = () => {
        if (media.duration && !isNaN(media.duration) && isFinite(media.duration) && media.duration > 0) {
          cleanup(media.duration);
        }
      };
      media.ondurationchange = () => {
        if (media.duration && !isNaN(media.duration) && isFinite(media.duration) && media.duration > 0) {
          cleanup(media.duration);
        }
      };
      media.onerror = () => cleanup(0);
      media.src = url;
    });
  };

  const selectAudioFileViaPicker = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      validateAndPrepAudio(file);
    }
  };

  const validateAndPrepAudio = async (file: File) => {
    setTranscribeError(null);
    setTranscribeErrorCode(null);
    setTranscribeProgress(null);

    // Revoke previous transcribe audio object URL if present and no longer used by any loaded song
    if (
      transcribeFile?.audioUrl &&
      transcribeFile.audioUrl.startsWith('blob:') &&
      !songsRef.current.some(s => s.audioUrl === transcribeFile.audioUrl)
    ) {
      try {
        URL.revokeObjectURL(transcribeFile.audioUrl);
      } catch (_) {}
    }

    const allowedExtensions = ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'webm', 'mp4', 'mov', 'm4v'];
    const ext = file.name.split('.').pop()?.toLowerCase();
    
    if (!ext || !allowedExtensions.includes(ext)) {
      setTranscribeErrorCode('unsupported_type');
      setTranscribeError('Please upload an audio or video file (MP3, WAV, FLAC, M4A, AAC, OGG, MP4, MOV).');
      addDiagnosticLog('error', `Invalid file extension "${ext}". Allowed: ${allowedExtensions.join(', ')}`);
      return;
    }

    const isVideo = isVideoFile(file);

    // Hard limit of 100MB for all file uploads
    if (file.size > 100 * 1024 * 1024) {
      setTranscribeErrorCode('file_too_large');
      setTranscribeError('This file is too large. Maximum file size is 100MB.');
      addDiagnosticLog('error', `File exceeds 100 MB limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`);
      return;
    }

    const sizeStr = file.size > 1024 * 1024 
      ? (file.size / (1024 * 1024)).toFixed(2) + ' MB'
      : (file.size / 1024).toFixed(0) + ' KB';

    addDiagnosticLog('info', `Selected "${file.name}" (${sizeStr}, type: ${file.type || (isVideo ? 'video/' + ext : 'audio/' + ext)})`);

    try {
      const duration = await probeMediaDuration(file, isVideo);

      // If probe could NOT read duration (0 or null) and file is over 100 MB
      if ((!duration || duration <= 0) && file.size > 100 * 1024 * 1024) {
        setTranscribeErrorCode('video_too_large');
        setTranscribeError("This file is too large. Maximum file size is 100MB.");
        addDiagnosticLog('error', `File exceeds 100 MB and duration could not be probed (${(file.size / (1024 * 1024)).toFixed(1)} MB).`);
        return;
      }

      // If probed duration is more than 20 minutes (1200 s) for audio or video
      if (duration > 1200) {
        setTranscribeErrorCode('source_too_long');
        setTranscribeError("This file is longer than 20 minutes. Please trim it first (for example in your Photos or Files app) and try again.");
        addDiagnosticLog('error', `File duration (${duration.toFixed(1)}s) exceeds 20 minutes.`);
        return;
      }

      const maxLimit = userClipLimits.maxClipSeconds;

      if (duration > maxLimit) {
        showCreditsPrompt({ kind: 'clip', durationSec: duration });
        setIsTrimmingActive(true);
        setTrimStartStr('0:00');
        // Ends slightly under the plan limit (e.g. 59.5s for a 60s limit)
        const initialEnd = Math.max(1, Math.min(duration, maxLimit - 0.5));
        setTrimEndStr(formatSecondsToMSS(initialEnd));

        if (!userClipLimits.hasActivePlan) {
          setTranscribeErrorCode('clip_too_long');
          setTranscribeError('Free accounts are limited to 1-minute uploads. Upgrade to transcribe longer tracks.');
        }
      } else {
        setIsTrimmingActive(false);
        setTrimStartStr('0:00');
        setTrimEndStr(formatSecondsToMSS(duration > 0 ? duration : maxLimit));
        if (transcribeErrorCode === 'clip_too_long') {
          setTranscribeErrorCode(null);
          setTranscribeError(null);
        }
      }

      const mediaUrl = isVideo ? undefined : URL.createObjectURL(file);

      setTranscribeFile({
        file,
        name: file.name,
        size: sizeStr,
        durationSec: duration > 0 ? duration : null,
        audioUrl: mediaUrl,
        isVideo,
      });
    } catch {
      if (file.size > 100 * 1024 * 1024) {
        setTranscribeErrorCode('video_too_large');
        setTranscribeError("This file is too large. Maximum file size is 100MB.");
        return;
      }
      setTranscribeFile({
        file,
        name: file.name,
        size: sizeStr,
        durationSec: null,
        isVideo,
      });
      setIsTrimmingActive(false);
      setTrimStartStr('0:00');
      setTrimEndStr(formatSecondsToMSS(userClipLimits.maxClipSeconds));
    }
  };

  const handleStartMireloTranscription = async () => {
    if (!transcribeFile || isTranscribing || isProcessingTrim) return;

    const maxLimit = userClipLimits.maxClipSeconds;
    const trimStartSec = Math.max(0, parseMSSToSeconds(trimStartStr) ?? 0);
    const rawTrimEnd = parseMSSToSeconds(trimEndStr);
    const trimEndSec = rawTrimEnd !== null ? rawTrimEnd : (transcribeFile.durationSec || maxLimit);
    const selectedDuration = Math.max(0, trimEndSec - trimStartSec);

    const isVideo = Boolean(transcribeFile.isVideo || isVideoFile(transcribeFile.file));
    const isExplicitTrim = trimStartSec > 0 || (rawTrimEnd !== null && transcribeFile.durationSec !== null && trimEndSec < transcribeFile.durationSec - 0.5);
    const needsTrim = isTrimmingActive || (transcribeFile.durationSec !== null && transcribeFile.durationSec > maxLimit) || isExplicitTrim;
    const needsExtraction = isVideo || needsTrim;

    if (needsTrim && selectedDuration > maxLimit) {
      setTranscribeProgress(null);
      const formattedLimit = formatSecondsToMSS(maxLimit);
      const errorMsg = !userClipLimits.hasActivePlan
        ? 'Free accounts are limited to 1-minute uploads. Upgrade to transcribe longer tracks.'
        : `Your plan allows up to ${formattedLimit}. Trim your audio to continue.`;
      setTranscribeError(errorMsg);
      setTranscribeErrorCode('clip_too_long');
      setIsTrimmingActive(true);
      return;
    }

    // Credits check first before any decoding, trimming, or server calls
    // (trial users are authorized by their trial entitlement, not credits —
    // the server reserves/counts trial slots atomically in startJob/completeJob)
    const estimatedCredits = Math.ceil(selectedDuration * 2.0);
    if (!isTrialUser && creditBalance !== null && estimatedCredits > creditBalance) {
      setTranscribeProgress(null);
      showCreditsPrompt({ kind: 'out' });
      return;
    }

    if (transcribeFile.file.size > 100 * 1024 * 1024) {
      setIsTranscribing(false);
      setTranscribeProgress(null);
      setTranscribeError('This file is too large. Maximum file size is 100MB.');
      setTranscribeErrorCode('file_too_large');
      return;
    }

    setIsTranscribing(true);
    setTranscribeError(null);
    setTranscribeErrorCode(null);
    setTranscribeNotice(null);

    const abortController = new AbortController();
    transcribeAbortControllerRef.current = abortController;

    const fileToUpload = transcribeFile.file;
    const trimOptions = {
      ...(needsTrim ? { trimStart: trimStartSec, trimEnd: trimEndSec } : {}),
      signal: abortController.signal,
      provider: transcriptionProvider,
    };

    if (isVideo) {
      addDiagnosticLog('info', `Video detected (${(fileToUpload.size / (1024 * 1024)).toFixed(1)} MB). Processing video and extracting audio on server${needsTrim ? ` (${formatSecondsToMSS(trimStartSec)} to ${formatSecondsToMSS(trimEndSec)})` : ''}...`);
      setTranscribeProgress({
        stage: 'uploading',
        percent: 10,
        message: 'Processing video...',
        elapsedSec: 0,
      });
    } else if (needsTrim) {
      addDiagnosticLog('info', `Trimming audio on server (${formatSecondsToMSS(trimStartSec)} to ${formatSecondsToMSS(trimEndSec)})...`);
    }

    addDiagnosticLog('info', `Starting audio transcription for "${fileToUpload.name}"...`);

    let createdJobId = '';

    try {
      const result = await transcribeAudioWithMirelo(
        fileToUpload,
        (p: TranscriptionProgress) => {
          setTranscribeProgress(p);
          addDiagnosticLog('info', `[${p.stage.toUpperCase()}] ${p.message}`);
        },
        (jobId: string, fileName: string) => {
          const cleanId = cleanJobId(jobId);
          createdJobId = cleanId;
          setActiveJobId(cleanId);
          localStorage.setItem('mirelo_active_job_id', cleanId);
          localStorage.setItem('mirelo_active_job_name', fileName);
          addDiagnosticLog('success', `Assigned Job ID: ${cleanId}`);
        },
        trimOptions
      );

      if (transcribeFile.audioUrl && transcribeFile.audioUrl.startsWith('blob:')) {
        result.audioUrl = transcribeFile.audioUrl;
      } else if (fileToUpload) {
        try {
          const processedAudioUrl = URL.createObjectURL(fileToUpload);
          result.audioUrl = processedAudioUrl;
          setTranscribeFile(prev => prev ? { ...prev, audioUrl: processedAudioUrl } : null);
        } catch (_) {}
      }

      localStorage.removeItem('mirelo_active_job_id');
      localStorage.removeItem('mirelo_active_job_name');
      setActiveJobId(null);
      await applyCompletedTranscription(result, true, createdJobId);
      void maybeShowFinishedCreditsPrompt();
    } catch (err: any) {
      setTranscribeProgress(null);
      fetchCreditBalance();

      // Check if user cancelled
      if (err.message && err.message.includes('cancelled')) {
        setTranscribeNotice('Transcription cancelled. Your credits have been returned.');
        return;
      }

      let code: string | null = err.code || null;
      let msg = err.message || 'Something went wrong with your transcription. Your credits have been returned.';

      if (err.code === 'insufficient_credits') {
        if (msg.includes('Mirelo') || msg.includes('402') || msg.includes('HTTP') || msg.includes('credit_shortfall')) {
          code = null;
          msg = 'Something went wrong with your transcription. Your credits have been returned.';
        } else {
          code = 'insufficient_credits';
          msg = err.message;
        }
      } else if (err.code === 'clip_too_long') {
        code = 'clip_too_long';
        setIsTrimmingActive(true);
        msg = err.message;
      } else if (err.code === 'file_too_large') {
        code = 'file_too_large';
        msg = err.message;
      } else if (err.code === 'video_too_large') {
        code = 'video_too_large';
        msg = err.message;
      } else if (err.code === 'source_too_long') {
        code = 'source_too_long';
        msg = err.message;
      } else if (err.code === 'decode_failed') {
        code = 'decode_failed';
        msg = err.message;
      } else if (err.code === 'trim_failed') {
        code = 'trim_failed';
        msg = err.message;
      } else if (err.code === 'unsupported_type') {
        code = 'unsupported_type';
        msg = err.message;
      } else if (msg.includes('did not match the expected pattern')) {
        msg = 'Invalid character in audio filename. Please try uploading again.';
      } else {
        // Friendly error message for all transcription/polling failures:
        msg = 'Something went wrong with your transcription. Your credits have been returned.';
      }

      if (msg.includes('Mirelo') || msg.includes('402') || msg.includes('HTTP') || msg.includes('credit_shortfall')) {
        code = null;
        msg = 'Something went wrong with your transcription. Your credits have been returned.';
      }

      setTranscribeErrorCode(code);
      setTranscribeError(msg);
      addDiagnosticLog('error', `Transcription error: ${msg}`);
    } finally {
      setIsTranscribing(false);
      setIsProcessingTrim(false);
      transcribeAbortControllerRef.current = null;
    }
  };

  const handleCancelTranscription = async () => {
    if (isCancelling) return;
    setIsCancelling(true);

    const targetJobId = activeJobId || transcribeProgress?.jobId;

    // Abort the active client-side fetch / polling loop
    if (transcribeAbortControllerRef.current) {
      transcribeAbortControllerRef.current.abort();
      transcribeAbortControllerRef.current = null;
    }

    // Call server to cancel job and refund credits
    if (targetJobId) {
      try {
        await cancelTranscription(targetJobId);
      } catch (_) {}
    }

    localStorage.removeItem('mirelo_active_job_id');
    localStorage.removeItem('mirelo_active_job_name');
    setActiveJobId(null);
    setIsTranscribing(false);
    setIsProcessingTrim(false);
    setTranscribeProgress(null);
    setTranscribeError(null);
    setTranscribeErrorCode(null);
    setIsCancelling(false);

    // Return UI to upload state with confirmation message
    setTranscribeNotice('Transcription cancelled. Your credits have been returned.');
    fetchCreditBalance();
  };

  const handleResumeExistingJob = async (jobIdToUse?: string) => {
    const targetId = cleanJobId(jobIdToUse || manualJobIdInput || '');
    if (!targetId || isTranscribing) return;

    setIsTranscribing(true);
    setTranscribeError(null);
    setActiveJobId(targetId);
    localStorage.setItem('mirelo_active_job_id', targetId);
    addDiagnosticLog('info', `Connecting to existing Mirelo Job ID: ${targetId} (no credits used)...`);

    try {
      const result = await resumeMireloJob(
        targetId,
        'Recovered Audio',
        (p: TranscriptionProgress) => {
          setTranscribeProgress(p);
          addDiagnosticLog('info', `[${p.stage.toUpperCase()}] ${p.message}`);
        }
      );

      localStorage.removeItem('mirelo_active_job_id');
      localStorage.removeItem('mirelo_active_job_name');
      setActiveJobId(null);
      await applyCompletedTranscription(result, true, targetId);
      void maybeShowFinishedCreditsPrompt();
    } catch (err: any) {
      setTranscribeProgress(null);
      const msg = err.message || 'Job recovery failed';
      setTranscribeError(msg);
      addDiagnosticLog('error', `Recovery notice: ${msg}`);
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleTestWithSampleAudio = async () => {
    setIsTranscribing(true);
    setTranscribeError(null);
    addDiagnosticLog('info', 'Loading multi-track demonstration transcription (Acoustic Piano & Bass with chords)...');

    setTranscribeProgress({
      stage: 'processing',
      percent: 50,
      message: 'Generating multi-track stems and harmonic progression...',
      elapsedSec: 1,
    });

    try {
      const result = await transcribeSampleAudio();

      setActiveTranscription(result);
      const preferred = getPreferredTrackIds(result.tracks);
      setSelectedTrackIds(preferred);
      setTranscriptionHistory(prev => [result, ...prev.filter(t => t.id !== result.id)]);

      setTranscribeProgress({
        stage: 'complete',
        percent: 100,
        message: `Sample transcription ready: ${result.notes.length} notes, ${result.tracks.length} tracks, ${result.chords.length} chords.`,
        elapsedSec: 1,
      });

      addDiagnosticLog('success', `Sample transcription loaded: ${result.title} (${result.instruments.join(', ')})`);
    } catch (err: any) {
      setTranscribeProgress(null);
      setTranscribeError(err.message);
      addDiagnosticLog('error', `Sample test failed: ${err.message}`);
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleOpenInStudio = async (transcriptionToLoad?: NormalizedTranscription) => {
    const target = transcriptionToLoad || activeTranscription;
    if (!target) return;

    // Use currently selected tracks or auto-select preferred piano/keyboard track
    let trackIdsToUse = selectedTrackIds;
    if (!trackIdsToUse || trackIdsToUse.length === 0 || !target.tracks.some(t => trackIdsToUse.includes(t.id))) {
      trackIdsToUse = getPreferredTrackIds(target.tracks);
      setSelectedTrackIds(trackIdsToUse);
    }

    const song = convertTranscriptionToSong(target, trackIdsToUse);

    // Attach detected chords, key, and track structures to song
    song.chords = target.chords;
    song.key = target.key;
    song.tracks = target.tracks.map(t => ({
      id: t.id,
      name: t.name,
      instrument: t.instrument,
      notes: t.notes.map(n => ({
        note: n.note,
        time: n.time,
        duration: n.duration,
        velocity: n.velocity,
      })),
    }));

    // Optional audio source propagation if already present
    if (target.audioUrl) {
      song.audioUrl = target.audioUrl;
    }

    setSongs(prev => [song, ...prev.filter(s => s.id !== song.id)]);
    setSelectedSongId(song.id);
    setActiveTab('player');
    setCurrentTimeMs(0);
    setIsPlaying(false);
    dispatchActiveVisualKeys(new Set(activeComputerKeys.current));

    addDiagnosticLog('success', `Opened "${song.title}" in Studio Falling-Note Player (${song.notes.length} notes ready with audio stream).`);
  };

  const handleToggleTrack = (trackId: string) => {
    setSelectedTrackIds(prev => {
      if (prev.includes(trackId)) {
        // Keep at least one track selected
        if (prev.length <= 1) return prev;
        return prev.filter(id => id !== trackId);
      } else {
        return [...prev, trackId];
      }
    });
    notesScheduledTracker.current.clear();
    synthInstance.silenceAll();
  };

  if (isAuthLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#09090b]">
        <div className="w-6 h-6 border-2 border-[#c5a059] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (isResetPasswordRoute) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#0C0C0C]" />}>
        <ResetPasswordScreen
          onSuccess={() => {
            setIsResetPasswordRoute(false);
            setAuthView('login');
            if (typeof window !== 'undefined') {
              window.history.replaceState({}, document.title, '/');
            }
          }}
        />
      </Suspense>
    );
  }

  if (!session) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#0C0C0C]" />}>
        {authView === 'landing' ? (
          <LandingPage
            onSignUp={() => setAuthView('signup')}
            onLogIn={() => setAuthView('login')}
          />
        ) : (
          <AuthScreen
            initialMode={authView}
            onBack={() => setAuthView('landing')}
          />
        )}
      </Suspense>
    );
  }

  // Hold the loading screen until library + plan/trial status have resolved,
  // so newly registered users never see the homepage flash before onboarding,
  // and returning/paid users go straight to the homepage afterwards.
  // (Skipped in local preview mode, where there is no account library.)
  if (!isLocalTestMode && (loadedLibraryUserId !== session.user.id || limitsResolvedUserId !== session.user.id)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#09090b]">
        <div className="w-6 h-6 border-2 border-[#c5a059] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const menuItems = [
    { key: 'pricing', label: 'Pricing', icon: CreditCard, active: isPricingOpen, onSelect: () => openPricing('menu') },
    { key: 'plan', label: 'Manage plan', icon: Settings, active: false, onSelect: () => setIsManagePlanOpen(true) },
    { key: 'player', label: 'Digital Piano Studio', icon: Music, active: activeTab === 'player', onSelect: () => setActiveTab('player') },
    { key: 'transcriber', label: 'Audio Transcription', icon: FileAudio, active: activeTab === 'transcriber', onSelect: () => setActiveTab('transcriber') },
    { key: 'library', label: 'Your MIDIs', icon: Library, active: false, onSelect: () => { setActiveTab('transcriber'); window.setTimeout(() => document.getElementById('your-midis')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150); } },
    { key: 'import', label: 'Import MIDI Score (.mid)', icon: Upload, active: false, onSelect: () => fileInputRef.current?.click() },
    { key: 'legal', label: 'Terms, Privacy and Refunds', icon: FileText, active: false, onSelect: () => { setLegalSlug('terms'); setIsLegalOpen(true); } },
  ];

  const currentKeyDisplay = activeSong ? getTransposedKeyName(activeSong.key, transpose) : '—';

  return (
    <div className="min-h-screen flex flex-col bg-[#09090b] text-[#ede8df] selection:bg-[#c5a059]/20 selection:text-[#f4f0e6]">
      
      {/* 1. MINIMAL TOP BAR */}
      <header className="app-header sticky top-0 z-50 flex flex-col bg-[#09090b]/95 backdrop-blur-md border-b border-white/[0.05] max-w-full overflow-hidden">
        {showPromoBar && (
          <div className="relative w-full bg-[#c5a059] text-[#09090b] overflow-hidden">
            <button
              type="button"
              onClick={openPromoCheckout}
              aria-label={`Holiday sale: ${PROMO_PERCENT}% off until ${promoEndLabel()}. Tap to get the offer.`}
              className="promo-marquee-host block w-full py-1.5 text-[11px] font-semibold tracking-wide cursor-pointer"
            >
              <span className="promo-marquee-track inline-flex whitespace-nowrap">
                <span className="pr-12">{`Holiday sale: ${PROMO_PERCENT}% off until ${promoEndLabel()}. Tap to get the offer.`}</span>
                <span aria-hidden="true" className="pr-12">{`Holiday sale: ${PROMO_PERCENT}% off until ${promoEndLabel()}. Tap to get the offer.`}</span>
              </span>
            </button>
            <button
              type="button"
              onClick={dismissPromoBar}
              aria-label="Dismiss promotion"
              className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center w-7 h-7 rounded-full hover:bg-black/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        <div className="flex items-center justify-between w-full px-3 sm:px-6 py-2.5 sm:py-3.5">
        
        {/* Brand identity: Editorial high-contrast serif */}
        <button
          onClick={() => setActiveTab('player')}
          className="flex items-baseline gap-1.5 sm:gap-2.5 shrink-0 cursor-pointer text-left group focus:outline-none"
          title="Return to MIDI Player"
        >
          <span className="font-editorial text-xl sm:text-2xl tracking-wide text-[#f5f2ec] font-normal italic select-none group-hover:text-[#c5a059] transition-colors">
            {BRAND.appName}
          </span>
          <span className="hidden sm:inline-block text-[10px] font-sans tracking-widest uppercase text-[#8f8a80] border border-white/[0.08] px-1.5 py-0.5 rounded group-hover:border-[#c5a059]/40 transition-colors">
            Studio
          </span>
        </button>

        {/* Central Quick Nav */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <div className="flex items-center gap-1 bg-[#121216] border border-white/[0.06] p-1 rounded-md text-xs font-sans">
            <button
              onClick={() => setActiveTab('player')}
              className={`px-2.5 sm:px-3 py-1 rounded transition-colors cursor-pointer text-xs ${
                activeTab === 'player' 
                  ? 'bg-[#22222a] text-[#f5f2ec] font-medium' 
                  : 'text-[#8f8a80] hover:text-[#ede8df]'
              }`}
            >
              Player
            </button>
            <button
              onClick={() => setActiveTab('transcriber')}
              className={`px-2.5 sm:px-3 py-1 rounded transition-colors cursor-pointer text-xs ${
                activeTab === 'transcriber' 
                  ? 'bg-[#22222a] text-[#f5f2ec] font-medium' 
                  : 'text-[#8f8a80] hover:text-[#ede8df]'
              }`}
            >
              Transcribe
            </button>
          </div>

          {isDebugMode && (
            <button
              onClick={() => setIsDebugMode(prev => !prev)}
              className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-sans transition-colors cursor-pointer bg-[#c5a059]/20 border-[#c5a059]/60 text-[#f5f2ec]"
              title="Debug Mode Active (?debug=1)"
            >
              <Terminal className="w-3.5 h-3.5 text-[#c5a059]" />
              <span>Debug</span>
              <span className="w-1.5 h-1.5 rounded-full bg-[#a3d99b]" />
            </button>
          )}
        </div>

        {/* Right side actions & Menu */}
        <div className="flex items-center gap-2">
          {session && creditBalance !== null && (
            <button
              type="button"
              onClick={() => openPricing('header_pill')}
              className="min-h-[36px] px-2.5 rounded-full border border-white/[0.08] bg-[#16161a] text-[11px] font-sans text-[#d8ba7f] hover:text-[#f5e3b3] hover:border-[#c5a059]/40 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isTrialUser ? `${userClipLimits.trialRemaining ?? 7} trial left` : `${creditBalance.toLocaleString()} credits`}
            </button>
          )}
          {/* Hamburger / Menu toggle on the right */}
          <div className="relative">
            <button
              onClick={() => setIsMenuOpen(prev => !prev)}
              aria-label="Studio menu"
              className="flex items-center gap-2 p-2 rounded-md border border-white/[0.08] bg-[#141417] text-[#c9c4b9] hover:text-[#f5f2ec] hover:border-white/[0.18] hover:bg-[#1a1a20] transition-colors cursor-pointer"
            >
              {isMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Hidden File Input */}
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleCustomMIDIUpload}
          accept=".mid,.midi"
          className="hidden"
        />
        </div>
      </header>

      {isMenuOpen && (
        <>
          <div className="fixed inset-0 z-[54] bg-black/60" onClick={() => setIsMenuOpen(false)} aria-hidden="true" />
          <aside
            role="dialog"
            aria-label="Menu"
            className="fixed right-0 top-0 h-full w-[85%] max-w-sm z-[55] bg-[#111114] border-l border-white/[0.08] shadow-2xl flex flex-col overflow-y-auto font-sans"
            style={{ paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
          >
            <div className="flex items-start justify-between gap-3 p-4 border-b border-white/[0.06]">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-[#686359]">Signed in as</p>
                <p className="text-sm text-[#f5f2ec] truncate">{session?.user?.email ?? ''}</p>
                <p className="mt-1 text-xs text-[#c5a059]">
                  {isTrialUser
                    ? `${userClipLimits.trialRemaining ?? 7} of 7 trial transcriptions remaining`
                    : isCreditBalanceLoading || creditBalance === null
                      ? 'Loading credits...'
                      : `${creditBalance.toLocaleString()} credits`}
                </p>
              </div>
              <button onClick={() => setIsMenuOpen(false)} aria-label="Close menu" className="shrink-0 w-11 h-11 flex items-center justify-center rounded-md border border-white/[0.08] text-[#c9c4b9] hover:text-[#f5f2ec] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <nav className="flex flex-col gap-1 p-3 text-sm">
              {menuItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.key}
                    onClick={() => { setIsMenuOpen(false); item.onSelect(); }}
                    className={`flex items-center justify-between gap-3 min-h-[48px] px-3 rounded-md text-left transition-colors cursor-pointer ${item.active ? 'bg-[#18181e] text-[#f5f2ec] font-medium' : 'text-[#c9c4b9] hover:bg-white/[0.04] hover:text-[#f5f2ec]'}`}
                  >
                    <span className="flex items-center gap-3"><Icon className="w-4 h-4 text-[#c5a059]" /><span>{item.label}</span></span>
                    {item.active && <Check className="w-3.5 h-3.5 text-[#c5a059]" />}
                  </button>
                );
              })}
              {isDebugMode && (
                <button
                  onClick={() => { setIsMenuOpen(false); setIsDebugMode(prev => !prev); }}
                  className="flex items-center gap-3 min-h-[48px] px-3 rounded-md text-left text-[#c9c4b9] hover:bg-white/[0.04] hover:text-[#f5f2ec] cursor-pointer"
                >
                  <Terminal className="w-4 h-4 text-[#c5a059]" /><span>Debug Diagnostics</span>
                </button>
              )}
            </nav>

            <div className="mt-auto border-t border-white/[0.06] p-3 flex flex-col gap-1">
              <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-[#787369]">
                <span className={`w-1.5 h-1.5 rounded-full ${midiConnected ? 'bg-[#c5a059]' : 'bg-[#2b2b32]'}`} />
                <span>{midiConnected ? 'MIDI Controller Active' : 'No MIDI Hardware'}</span>
              </div>
              <button
                onClick={async () => {
                  const uid = session?.user?.id;
                  await supabase.auth.signOut();
                  localStorage.removeItem('mirelo_active_job_id');
                  localStorage.removeItem('mirelo_active_job_name');
                  if (uid) localStorage.removeItem(`pitchscribe_active_song_${uid}`);
                  window.location.reload();
                }}
                className="flex items-center gap-3 min-h-[48px] px-3 rounded-md text-left text-sm text-[#c9c4b9] hover:bg-white/[0.04] hover:text-[#f5f2ec] cursor-pointer"
              >
                <LogOut className="w-4 h-4 text-[#c5a059]" /><span>Log out</span>
              </button>
            </div>
          </aside>
        </>
      )}

      {/* Main Body */}
      <main className="app-main flex-1 max-w-7xl w-full mx-auto p-3 sm:p-4 md:p-6 flex flex-col gap-6 min-w-0 max-w-full overflow-x-hidden">
        
        {activeTab === 'player' ? (
          
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            
            {/* LEFT ZONE: FALLING-NOTE CENTERPIECE & PIANO (8 Columns) */}
            <div className="lg:col-span-8 flex flex-col gap-3">
              
              {activeSong ? (
                <>
                  {/* Compact Song Info Header - Outside & Above the Waterfall (100% Unobstructed!) */}
                  <div className="player-songinfo flex flex-wrap items-center justify-between gap-3 px-1">
                <div className="flex items-baseline gap-3 min-w-0">
                  <h2 className="font-editorial text-xl md:text-2xl tracking-wide text-[#f5f2ec] font-normal truncate">
                    {activeSong.title}
                  </h2>
                  <span className="text-xs text-[#858076] font-sans truncate">
                    {activeSong.composer}
                  </span>
                  <span className="hidden sm:inline-block text-[10px] font-sans text-[#787369] uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[0.03] border border-white/[0.06]">
                    {activeSong.difficulty}
                  </span>
                </div>

                <div className="flex items-center gap-4 text-xs font-sans text-[#a8a398] shrink-0">
                  {/* Current Active Chord if available */}
                  {activeSong.chords && activeSong.chords.length > 0 && (
                    <div className="text-right flex items-center gap-1.5 bg-[#c5a059]/10 border border-[#c5a059]/20 px-2 py-0.5 rounded">
                      <span className="text-[#c5a059] uppercase text-[10px] tracking-wider font-medium">Chord</span>
                      <span ref={headerChordTextRef} className="text-[#f5f2ec] font-editorial text-sm font-semibold">
                        {(() => {
                          const current = activeSong.chords.find(c => currentTimeMs >= c.time && currentTimeMs < c.time + c.duration);
                          return current ? current.chord : (activeSong.chords[0]?.chord || '—');
                        })()}
                      </span>
                    </div>
                  )}

                  <div className="text-right">
                    <span className="text-[#6d6860] uppercase text-[10px] tracking-wider mr-1.5">Tempo</span>
                    <span className="text-[#f5f2ec] font-tabular font-medium">{Math.round(activeSong.bpm * tempoScale)}</span>
                    <span className="text-[#6d6860] text-[10px]"> BPM</span>
                  </div>
                  <div className="h-3 w-[1px] bg-white/[0.08]" />
                  <div>
                    <span className="text-[#6d6860] uppercase text-[10px] tracking-wider mr-1.5">Key</span>
                    <span className={transpose === 0 ? 'text-[#f5f2ec] font-medium' : 'text-[#c5a059] font-medium'}>
                      {transpose === 0 ? '0 (Original)' : `${transpose > 0 ? '+' : ''}${transpose} st`}
                    </span>
                  </div>
                </div>
              </div>

              {/* Unified Digital Piano Console (Falling notes / Sheet Music + Keyboard + Integrated Controls) */}
              <div
                ref={playerConsoleRef}
                className={
                  isPlayerFullscreen
                    ? isCssRotatedLandscape
                      ? 'player-console-fullscreen player-console-landscape z-50 bg-[#08080a] flex flex-col overflow-hidden'
                      : 'player-console-fullscreen fixed inset-0 z-50 w-screen h-[100dvh] bg-[#08080a] flex flex-col overflow-hidden'
                    : 'rounded-lg border border-white/[0.07] overflow-hidden shadow-2xl bg-[#0c0c0e] flex flex-col'
                }
              >

                {/* Top Chrome Overlay Wrapper (In-flow in standard view; auto-hiding floating overlay in Fullscreen) */}
                <div
                  onClick={isPlayerFullscreen ? (e) => e.stopPropagation() : undefined}
                  onPointerDown={isPlayerFullscreen ? bumpFullscreenOverlayTimer : undefined}
                  className={
                    isPlayerFullscreen
                      ? `absolute top-0 inset-x-0 z-30 bg-[#0d0d10]/90 backdrop-blur-md border-b border-white/[0.08] shadow-2xl transition-all duration-200 ${
                          isFullscreenControlsVisible
                            ? 'opacity-100 translate-y-0 pointer-events-auto'
                            : 'opacity-0 -translate-y-2 pointer-events-none'
                        }`
                      : 'contents'
                  }
                >

                {/* View Mode Toggle Bar (Notes | Sheet Music) + Horizontal & Fullscreen Toggles */}
                <div className={`flex items-center justify-between gap-2 bg-[#101015]/95 border-b border-white/[0.06] shrink-0 ${isPlayerFullscreen ? 'px-3 sm:px-5 py-2' : 'px-4 py-2'}`}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      role="tablist"
                      aria-label="Player display mode"
                      className="inline-flex items-center gap-0.5 sm:gap-1 p-1 bg-[#16161a] border border-white/[0.06] rounded-full shrink-0"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={playerViewMode === 'notes'}
                        onClick={() => {
                          setPlayerViewMode('notes');
                        }}
                        className={`min-h-[34px] px-2.5 sm:px-3.5 py-1 text-[11px] sm:text-xs font-sans rounded-full transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                          playerViewMode === 'notes'
                            ? 'bg-[#c5a059] text-[#09090b] font-semibold shadow-sm'
                            : 'text-[#858076] hover:text-[#c9c4b9]'
                        }`}
                      >
                        Notes
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={playerViewMode === 'sheet-music'}
                        onClick={() => {
                          setPlayerViewMode('sheet-music');
                        }}
                        className={`min-h-[34px] px-2.5 sm:px-3.5 py-1 text-[11px] sm:text-xs font-sans rounded-full transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                          playerViewMode === 'sheet-music'
                            ? 'bg-[#c5a059] text-[#09090b] font-semibold shadow-sm'
                            : 'text-[#858076] hover:text-[#c9c4b9]'
                        }`}
                      >
                        Sheet Music
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={playerViewMode === 'hands-score'}
                        onClick={() => {
                          setPlayerViewMode('hands-score');
                        }}
                        className={`min-h-[34px] px-2.5 sm:px-3.5 py-1 text-[11px] sm:text-xs font-sans rounded-full transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                          playerViewMode === 'hands-score'
                            ? 'bg-[#c5a059] text-[#09090b] font-semibold shadow-sm'
                            : 'text-[#858076] hover:text-[#c9c4b9]'
                        }`}
                      >
                        Hands &amp; Score
                      </button>
                    </div>

                    {isPlayerFullscreen && (
                      <div className="hidden md:flex items-baseline gap-2 min-w-0">
                        <span className="font-editorial text-lg text-[#f5f2ec] truncate max-w-[260px]">
                          {activeSong.title}
                        </span>
                        {activeSong.composer && (
                          <span className="text-xs text-[#858076] font-sans truncate max-w-[160px]">
                            {activeSong.composer}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                    {playerViewMode === 'sheet-music' && !activeSong.musicXmlUrl && activeSong.sheetMusicPdfUrl && (
                      <a
                        href={activeSong.sheetMusicPdfUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hidden sm:flex min-h-[34px] px-3 py-1.5 rounded-full bg-[#16161a] hover:bg-[#1e1e24] border border-[#c5a059]/35 text-[#d8ba7f] hover:text-[#f5f2ec] text-xs font-sans font-medium items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-[#c5a059]" />
                        <span>Open Sheet Music</span>
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={togglePlayerHorizontal}
                      aria-label={isPlayerFullscreen && isPlayerHorizontal ? 'Switch to Vertical View' : 'Horizontal Mode'}
                      title={isPlayerFullscreen && isPlayerHorizontal ? 'Vertical View' : 'Horizontal Mode'}
                      className={`min-h-[34px] min-w-[36px] px-2.5 py-1.5 rounded-full border flex items-center justify-center transition-all cursor-pointer shrink-0 ${
                        isPlayerFullscreen && isPlayerHorizontal
                          ? 'bg-[#c5a059]/20 hover:bg-[#c5a059]/30 border-[#c5a059]/60 text-[#f5e4bb]'
                          : 'bg-[#16161a] hover:bg-[#202028] border-white/[0.08] hover:border-[#c5a059]/40 text-[#ede8df]'
                      }`}
                    >
                      {isPlayerFullscreen && isPlayerHorizontal ? (
                        <RectangleVertical className="w-4 h-4 text-[#c5a059]" />
                      ) : (
                        <RectangleHorizontal className="w-4 h-4 text-[#c5a059]" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={togglePlayerFullscreen}
                      aria-label={isPlayerFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                      title={isPlayerFullscreen ? 'Exit Fullscreen (Esc)' : 'Fullscreen MIDI Player'}
                      className={`min-h-[34px] px-2.5 sm:px-3 py-1.5 rounded-full border text-xs font-sans font-medium flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                        isPlayerFullscreen
                          ? 'bg-[#c5a059] hover:bg-[#d8ba7f] border-[#c5a059] text-[#09090b] font-semibold shadow-md'
                          : 'bg-[#16161a] hover:bg-[#202028] border-white/[0.08] hover:border-[#c5a059]/40 text-[#ede8df]'
                      }`}
                    >
                      {isPlayerFullscreen ? (
                        <>
                          <Minimize2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="sm:hidden">Exit</span>
                          <span className="hidden sm:inline">Exit Fullscreen</span>
                        </>
                      ) : (
                        <>
                          <Maximize2 className="w-3.5 h-3.5 text-[#c5a059] shrink-0" />
                          <span className="hidden sm:inline">Fullscreen</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
                
                {/* 1. VISIBLE AUDIO PLAYHEAD TIMESTAMP BAR (Directly above falling-note canvas / sheet music) */}
                <div className={`player-statusbar flex flex-wrap items-center justify-between gap-2.5 bg-[#0d0d10] border-b border-white/[0.06] text-xs font-mono select-none shrink-0 ${isPlayerFullscreen ? 'px-3 sm:px-5 py-1.5' : 'px-4 py-2'}`}>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {/* Authoritative Audio Clock */}
                    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#c5a059]/15 border border-[#c5a059]/30 text-[#f5f2ec] shadow-sm">
                      <Clock className="w-3.5 h-3.5 text-[#c5a059]" />
                      <span ref={statusTimeTextRef} className="font-semibold text-xs">{formatTimeWithMs(currentTimeMs)}</span>
                      <span ref={statusSecondsTextRef} className="player-extra text-[#9e998e] text-[10px]">({(currentTimeMs / 1000).toFixed(3)}s)</span>
                    </div>

                    {/* Current Chord */}
                    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#16161b] border border-white/[0.06] text-[#ede8df]">
                      <span className="text-[10px] uppercase tracking-wider text-[#787369] font-sans font-medium">Chord</span>
                      <span ref={statusChordTextRef} className="font-semibold font-editorial text-sm text-[#c5a059]">
                        {currentlyActiveChord ? currentlyActiveChord.chord : '—'}
                      </span>
                    </div>

                    {/* Active Notes Count & Pitches */}
                    <div className="player-extra flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#16161b] border border-white/[0.06] text-[#ede8df]">
                      <span className="text-[10px] uppercase tracking-wider text-[#787369] font-sans font-medium">Active Notes</span>
                      <span ref={statusActiveCountRef} className={`font-semibold ${currentlyActiveNotes.length > 0 ? 'text-[#a3d99b]' : 'text-[#787369]'}`}>
                        {currentlyActiveNotes.length}
                      </span>
                      <span ref={statusActiveNotesListRef} className="text-[10px] text-[#a8a398] font-sans">
                        {currentlyActiveNotes.length > 0 ? `(${currentlyActiveNotes.map(n => midiToNoteName(n.note)).join(', ')})` : ''}
                      </span>
                    </div>
                  </div>

                  {/* Sync Status Badge & Quick Play/Rewind Buttons */}
                  <div className="flex items-center gap-1.5 text-[10px] font-sans">
                    <button
                      onClick={handleStop}
                      title="Rewind to start (0:00)"
                      className="flex items-center justify-center p-1.5 rounded bg-[#1e1e26] text-[#ede8df] border border-white/[0.1] hover:bg-[#282834] transition-all cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={handlePlayPause}
                      disabled={!isPlaying && (isLoadingSamples || isPreparingPlayback)}
                      className={`flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold transition-all shadow-md ${
                        !isPlaying && (isLoadingSamples || isPreparingPlayback)
                          ? 'bg-[#c5a059]/60 text-[#09090b]/80 cursor-wait'
                          : isPlaying
                          ? 'bg-[#1e1e26] text-[#ede8df] border border-white/[0.15] hover:bg-[#282834] cursor-pointer'
                          : 'bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] cursor-pointer'
                      }`}
                    >
                      {isPlaying ? (
                        <>
                          <Pause className="w-3.5 h-3.5 fill-current" />
                          <span>Pause</span>
                        </>
                      ) : isLoadingSamples || isPreparingPlayback ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Loading...</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                          <span>Play</span>
                        </>
                      )}
                    </button>
                    <span className="player-extra hidden sm:flex items-center gap-1.5 text-[#a3d99b] bg-[#a3d99b]/10 border border-[#a3d99b]/20 px-2 py-0.5 rounded">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#a3d99b] animate-pulse" />
                      Audio Clock Locked
                    </span>
                  </div>
                </div>
                </div>

                {/* 2. Falling Notes Waterfall Canvas (kept mounted via CSS hidden so audio/RAF clock stays uninterrupted) */}
                <div
                  onClick={isPlayerFullscreen ? handleFullscreenBoardTap : undefined}
                  onDoubleClick={isPlayerFullscreen ? handleFullscreenBoardDoubleTap : undefined}
                  className={`player-canvas ${playerViewMode === 'hands-score' ? 'player-canvas-hands-score' : ''} relative w-full bg-[#08080a] overflow-hidden ${isPlayerFullscreen ? 'cursor-pointer' : ''} ${playerViewMode === 'sheet-music' ? 'hidden' : ''}`}
                >
                  <canvas 
                    ref={canvasRef} 
                    className="w-full h-full block will-change-transform"
                  />

                  {isPlayerFullscreen && showFullscreenHint && !isFullscreenControlsVisible && (
                    <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-full bg-black/75 border border-white/15 text-[11px] font-sans text-[#ede8df]/90 backdrop-blur-md whitespace-nowrap shadow-lg">
                      Tap board for controls
                    </div>
                  )}

                  {/* Non-intrusive Error Toast if custom MIDI upload failed */}
                  {uploadError && (
                    <div className="absolute inset-x-4 top-4 z-20 bg-[#1f1214] border border-[#522227] p-3 rounded-md text-xs text-[#f1c8cb] flex flex-col gap-1">
                      <p className="font-medium text-[#f5d6d8]">Unable to Read MIDI</p>
                      <p className="text-[#d8a8ad] leading-relaxed">{uploadError}</p>
                      <button 
                        onClick={() => setUploadError(null)}
                        className="self-end mt-1 px-2 py-0.5 bg-[#42161b] text-white text-[10px] rounded hover:bg-[#521c22] cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>

                {/* 2b. Sheet Music Viewer (OSMD MusicXML renderer synced to master playback clock) */}
                {playerViewMode === 'sheet-music' && (
                  <div
                    onClick={isPlayerFullscreen && !isFullscreenControlsVisible ? handleFullscreenBoardTap : undefined}
                    onDoubleClick={isPlayerFullscreen ? handleFullscreenBoardDoubleTap : undefined}
                    className={isPlayerFullscreen ? 'flex-1 min-h-0 flex flex-col' : 'contents'}
                  >
                    <SheetMusicViewer
                      songTitle={activeSong.title}
                      musicXmlUrl={activeSong.musicXmlUrl}
                      sheetMusicPdfUrl={activeSong.sheetMusicPdfUrl}
                      fallbackBpm={activeSong.bpm}
                      currentTimeMsRef={currentTimeMsRef}
                      cursorSyncCallbackRef={osmdCursorSyncRef}
                      isFullscreen={isPlayerFullscreen}
                    />
                  </div>
                )}

                {/* Quick Diagnostics & Sound Test Bar */}
                {isDebugMode && !isPlayerFullscreen && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[#121217] border-t border-b border-white/[0.08] text-[11px] font-sans">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        onClick={handleRunTestChord}
                        disabled={activeTestName !== 'none'}
                        className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#c5a059]/20 hover:bg-[#c5a059]/35 text-[#f5e4bb] border border-[#c5a059]/40 font-medium transition-colors cursor-pointer disabled:opacity-40"
                      >
                        <Sparkles className="w-3 h-3 text-[#c5a059]" />
                        <span>Test Sound (C-Major)</span>
                      </button>
                      {isDebugMode && (
                        <button
                          onClick={handleRunTestMireloNotes}
                          disabled={activeTestName !== 'none' || activeNotes.length === 0}
                          className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#1e1e28] hover:bg-[#282836] text-[#ede8df] border border-white/[0.12] transition-colors cursor-pointer disabled:opacity-40"
                        >
                          <FileMusic className="w-3 h-3 text-[#c5a059]" />
                          <span>Play 10 Raw Notes (Debug)</span>
                        </button>
                      )}
                      {activeTestName !== 'none' && (
                        <button
                          onClick={handleStopManualTest}
                          className="px-2 py-1 rounded bg-[#3d1418] hover:bg-[#521c22] text-[#f5d6d8] border border-[#522227] transition-colors cursor-pointer"
                        >
                          Stop Test
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[10px] text-[#9e998e]">
                      <span>Audio: <strong className="text-[#a3d99b]">{synthInstance.getAudioContextState()}</strong></span>
                      <span>•</span>
                      <span>Notes: <strong className="text-[#f5f2ec]">{activeNotes.length}</strong></span>
                    </div>
                  </div>
                )}

                {/* Keyboard Upper Guide Separator & Realistic Concert Piano Keyboard (Notes view only so Sheet Music has full unobstructed vertical space) */}
                {playerViewMode !== 'sheet-music' && (
                  <>
                    {!isPlayerFullscreen && (
                      <div className="player-keyhint flex justify-between items-center px-3 py-1.5 bg-[#0e0e12] border-b border-white/[0.05] text-[#787369] text-[11px] font-sans">
                        <div className="flex items-center gap-1.5">
                          <Keyboard className="w-3.5 h-3.5 text-[#c5a059]" />
                          <span>Click keys or play home row [A S D F G H J K L]</span>
                        </div>
                        <div className="flex items-center gap-3">
                          {playerViewMode === 'hands-score' && (
                            <>
                              <button
                                onClick={() => setIsHandsLabOpen((v) => !v)}
                                className={`text-[11px] transition-colors cursor-pointer ${
                                  isHandsLabOpen
                                    ? 'text-[#c5a059] font-medium'
                                    : 'text-[#858076] hover:text-[#ede8df]'
                                }`}
                              >
                                {isHandsLabOpen ? 'Close Lab' : 'Hands Lab'}
                              </button>
                              <button
                                onClick={() => setShowHandTargetMarkers((v) => !v)}
                                className="text-[11px] text-[#858076] hover:text-[#ede8df] transition-colors cursor-pointer"
                              >
                                {showHandTargetMarkers ? 'Hide Targets' : 'Show Targets'}
                              </button>
                            </>
                          )}
                          <button 
                            onClick={() => setShowNoteLabels(!showNoteLabels)}
                            className="text-[11px] text-[#858076] hover:text-[#ede8df] transition-colors cursor-pointer"
                          >
                            {showNoteLabels ? 'Hide Labels' : 'Show Labels'}
                          </button>
                          {playerViewMode === 'hands-score' && handsSettingsControl}
                        </div>
                      </div>
                    )}

                    {/* 3. Realistic Concert Piano Keyboard */}
                    <PianoKeyboard
                      keysLayout={keysLayout}
                      numWhiteKeys={numWhiteKeys}
                      showNoteLabels={showNoteLabels}
                      onKeyMouseDown={handleKeyMouseDown}
                      onKeyMouseUp={handleKeyMouseUp}
                      subscribeToActiveKeys={subscribeToActiveKeys}
                      trackRef={keyboardTrackRef}
                      themeId={activeTheme.id}
                      isFullscreen={isPlayerFullscreen}
                      isHorizontal={isPlayerHorizontal || !isViewportPortrait}
                      isHandsMode={playerViewMode === 'hands-score'}
                      handsVisible={handsVisible}
                      handsOverlay={
                        playerViewMode === 'hands-score' && handsVisible ? (
                          <PianoHandsOverlay
                            activeNotes={activeNotes}
                            keysLayoutMap={keysLayoutMap}
                            numWhiteKeys={numWhiteKeys}
                            cameraViewportRef={cameraViewportRef}
                            currentTimeMsRef={currentTimeMsRef}
                            isPlaying={isPlaying}
                            showTargetMarkers={showHandTargetMarkers}
                            subscribeToActiveKeys={subscribeToActiveKeys}
                            engineMode={handsEngineMode}
                            fingeringEngine={handsFingeringEngine}
                            handSize={handSize}
                            tempoScale={tempoScale}
                            onMetricsUpdate={setHandsLabMetrics}
                          />
                        ) : null
                      }
                    />

                    {/* 3b. Bottom Live Sheet Music & Chords Strip (Hands & Score mode) */}
                    {playerViewMode === 'hands-score' && (
                      <LiveSheetMusicStrip
                        songTitle={activeSong.title}
                        activeNotes={activeNotes}
                        allChords={allChords}
                        bpm={activeSong.bpm}
                        accidentalPreference={getAccidentalPreference(activeSong?.key, transpose)}
                        currentTimeMsRef={currentTimeMsRef}
                        isFullscreen={isPlayerFullscreen}
                        onBoardTap={isPlayerFullscreen ? handleFullscreenBoardTap : undefined}
                        onBoardDoubleTap={isPlayerFullscreen ? handleFullscreenBoardDoubleTap : undefined}
                      />
                    )}

                    {/* 3c. Collapsible Hands Lab Drawer (Hands & Score mode, non-fullscreen) */}
                    {playerViewMode === 'hands-score' && !isPlayerFullscreen && (
                      <HandsLabPanel
                        isOpen={isHandsLabOpen}
                        engineMode={handsEngineMode}
                        onEngineModeChange={setHandsEngineMode}
                        fingeringEngine={handsFingeringEngine}
                        onFingeringEngineChange={setHandsFingeringEngine}
                        handSize={handSize}
                        onHandSizeChange={setHandSize}
                        tempoScale={tempoScale}
                        onTempoChange={setTempoScale}
                        showTargetMarkers={showHandTargetMarkers}
                        onToggleTargetMarkers={() => setShowHandTargetMarkers((v) => !v)}
                        activeBenchmarkId={activeBenchmarkId}
                        onSelectBenchmark={handleSelectBenchmark}
                        metrics={handsLabMetrics}
                      />
                    )}
                  </>
                )}

                {/* 4. Integrated Focused Player Controls Deck (In-flow in standard view; auto-hiding floating overlay in Fullscreen) */}
                <div
                  onClick={isPlayerFullscreen ? (e) => e.stopPropagation() : undefined}
                  onPointerDown={isPlayerFullscreen ? bumpFullscreenOverlayTimer : undefined}
                  className={
                    isPlayerFullscreen
                      ? `absolute bottom-0 inset-x-0 z-30 bg-[#0e0e12]/92 backdrop-blur-md border-t border-white/[0.1] shadow-2xl max-h-[65dvh] overflow-y-auto px-3 sm:px-5 py-2.5 flex flex-col gap-2 transition-all duration-200 ${
                          isFullscreenControlsVisible
                            ? 'opacity-100 translate-y-0 pointer-events-auto'
                            : 'opacity-0 translate-y-2 pointer-events-none'
                        }`
                      : 'bg-[#0e0e12] p-3.5 flex flex-col gap-3'
                  }
                >
                  
                  {/* 2. Quick-Controls Row: Key/Transpose & Tempo Steppers (Full deck in standard mode; slim inline controls in fullscreen) */}
                  {!isPlayerFullscreen && (
                  <div className="grid grid-cols-2 gap-2 sm:gap-3 p-2 sm:p-2.5 rounded-lg bg-[#141419] border border-white/[0.07]">
                    
                    {/* Key / Transpose Stepper Group */}
                    <div className="flex flex-col gap-1 min-w-0">
                      <div className="flex items-center justify-between px-1 text-[10px] sm:text-[11px] font-sans">
                        <span className="font-medium uppercase tracking-wider text-[#8a857b]">Key</span>
                        {transpose !== 0 ? (
                          <button
                            onClick={() => handleTransposeSet(0)}
                            className="text-[#c5a059] hover:text-[#d8ba7f] font-sans transition-colors cursor-pointer"
                            title="Reset to original key (0 semitones)"
                          >
                            Reset
                          </button>
                        ) : (
                          <span className="text-[#635f56]">Pitch</span>
                        )}
                      </div>

                      <div className="flex items-stretch bg-[#0c0c0f] border border-white/[0.08] rounded-md overflow-hidden shadow-inner">
                        <button
                          onClick={() => handleTransposeChange(-1)}
                          disabled={transpose <= -12}
                          className="w-10 sm:w-12 h-11 sm:h-12 flex items-center justify-center bg-[#181820] hover:bg-[#23232c] active:bg-[#2c2c38] text-[#ede8df] transition-colors cursor-pointer disabled:opacity-30 disabled:pointer-events-none select-none shrink-0"
                          aria-label="Lower key by 1 semitone"
                          title="Lower key by 1 semitone (-1 st)"
                        >
                          <Minus className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-[#ede8df]" />
                        </button>

                        <div 
                          onClick={() => { if (transpose !== 0) handleTransposeSet(0); }}
                          className={`flex-1 min-w-0 flex flex-col items-center justify-center px-1 py-0.5 select-none ${transpose !== 0 ? 'cursor-pointer hover:bg-white/[0.02]' : ''}`}
                          title={`Key Transposition: ${transpose === 0 ? '0 (Original)' : `${transpose > 0 ? '+' : ''}${transpose}`}`}
                        >
                          <span className="font-editorial text-lg sm:text-xl font-semibold leading-tight text-[#f5f2ec] truncate font-tabular">
                            {transpose === 0 ? '0' : `${transpose > 0 ? '+' : ''}${transpose}`}
                          </span>
                          <span className={`text-[10px] font-sans leading-none truncate ${transpose === 0 ? 'text-[#787369]' : 'text-[#c5a059] font-medium'}`}>
                            {transpose === 0 ? 'Original' : `${transpose > 0 ? '+' : ''}${transpose} st`}
                          </span>
                        </div>

                        <button
                          onClick={() => handleTransposeChange(1)}
                          disabled={transpose >= 12}
                          className="w-10 sm:w-12 h-11 sm:h-12 flex items-center justify-center bg-[#181820] hover:bg-[#23232c] active:bg-[#2c2c38] text-[#ede8df] transition-colors cursor-pointer disabled:opacity-30 disabled:pointer-events-none select-none shrink-0"
                          aria-label="Raise key by 1 semitone"
                          title="Raise key by 1 semitone (+1 st)"
                        >
                          <Plus className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-[#ede8df]" />
                        </button>
                      </div>
                    </div>

                    {/* Tempo Stepper Group */}
                    <div className="flex flex-col gap-1 min-w-0">
                      <div className="flex items-center justify-between px-1 text-[10px] sm:text-[11px] font-sans">
                        <span className="font-medium uppercase tracking-wider text-[#8a857b]">Tempo</span>
                        {Math.round(tempoScale * 100) !== 100 ? (
                          <button
                            onClick={() => setTempoScale(1.0)}
                            className="text-[#c5a059] hover:text-[#d8ba7f] font-sans transition-colors cursor-pointer"
                            title="Reset to 100% original speed"
                          >
                            Reset
                          </button>
                        ) : (
                          <span className="text-[#635f56]">Speed</span>
                        )}
                      </div>

                      <div className="flex items-stretch bg-[#0c0c0f] border border-white/[0.08] rounded-md overflow-hidden shadow-inner">
                        <button
                          onClick={() => setTempoScale(prev => Math.max(0.4, Math.round((prev - 0.05) * 100) / 100))}
                          disabled={tempoScale <= 0.4}
                          className="w-10 sm:w-12 h-11 sm:h-12 flex items-center justify-center bg-[#181820] hover:bg-[#23232c] active:bg-[#2c2c38] text-[#ede8df] transition-colors cursor-pointer disabled:opacity-30 disabled:pointer-events-none select-none shrink-0"
                          aria-label="Slow down tempo by 5%"
                          title="Slow down by 5%"
                        >
                          <Minus className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-[#ede8df]" />
                        </button>

                        <div 
                          onClick={() => { if (Math.round(tempoScale * 100) !== 100) setTempoScale(1.0); }}
                          className={`flex-1 min-w-0 flex flex-col items-center justify-center px-1 py-0.5 select-none ${Math.round(tempoScale * 100) !== 100 ? 'cursor-pointer hover:bg-white/[0.02]' : ''}`}
                          title={`Current Tempo: ${Math.round(tempoScale * 100)}% (${Math.round(activeSong.bpm * tempoScale)} BPM)`}
                        >
                          <span className="font-tabular text-base sm:text-lg font-semibold leading-tight text-[#f5f2ec] truncate">
                            {Math.round(tempoScale * 100)}%
                          </span>
                          <span className={`text-[10px] font-sans leading-none truncate ${Math.round(tempoScale * 100) === 100 ? 'text-[#787369]' : 'text-[#c5a059] font-medium'}`}>
                            {Math.round(activeSong.bpm * tempoScale)} BPM
                          </span>
                        </div>

                        <button
                          onClick={() => setTempoScale(prev => Math.min(2.0, Math.round((prev + 0.05) * 100) / 100))}
                          disabled={tempoScale >= 2.0}
                          className="w-10 sm:w-12 h-11 sm:h-12 flex items-center justify-center bg-[#181820] hover:bg-[#23232c] active:bg-[#2c2c38] text-[#ede8df] transition-colors cursor-pointer disabled:opacity-30 disabled:pointer-events-none select-none shrink-0"
                          aria-label="Speed up tempo by 5%"
                          title="Speed up by 5%"
                        >
                          <Plus className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-[#ede8df]" />
                        </button>
                      </div>

                      {(tempoScale < 0.75 || tempoScale > 1.5) && (
                        <div className="flex items-center gap-1.5 px-1 pt-0.5 text-[11px] font-sans text-[#c5a059]/90 leading-snug">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Outside 75%–150%, audio stretch quality may be reduced.</span>
                        </div>
                      )}
                    </div>

                  </div>
                  )}

                  {/* Timeline Scrubber with Event Tick Markers */}
                  <div className="flex flex-col gap-1.5">
                    <div className="relative w-full h-3 bg-[#1a1a1f] rounded-full cursor-pointer group flex items-center">
                      
                      {/* Highlighted A/B Loop Span */}
                      {loopA !== null && loopB !== null && (
                        <div 
                          style={{
                            left: `${(loopA / effectiveDurationMs) * 100}%`,
                            width: `${((loopB - loopA) / effectiveDurationMs) * 100}%`
                          }}
                          className={`absolute top-0 bottom-0 rounded-full ${
                            loopEnabled 
                              ? 'bg-[#c5a059]/25 border-x border-[#c5a059]/60' 
                              : 'bg-white/[0.05] border-x border-white/[0.15]'
                          }`}
                        />
                      )}

                      {/* Note Event Density Markers (Ticks) */}
                      {timelineNoteTicks.length > 0 && (
                        <div className="absolute inset-x-0 h-1.5 pointer-events-none overflow-hidden rounded-full opacity-35">
                          {timelineNoteTicks.map((leftPercent, i) => (
                            <div
                              key={`note-tick-${i}`}
                              style={{ left: `${leftPercent}%` }}
                              className="absolute top-0 bottom-0 w-[1px] bg-white/40"
                            />
                          ))}
                        </div>
                      )}

                      {/* Chord Change Markers (Gold Tick Dots) */}
                      {timelineChordTicks.map((ct, idx) => (
                        <div
                          key={`chord-tick-${idx}`}
                          style={{ left: `${ct.leftPct}%` }}
                          className="absolute top-0.5 bottom-0.5 w-[2px] bg-[#c5a059] rounded-full z-15 pointer-events-none opacity-85 shadow-[0_0_4px_rgba(216,186,127,0.8)]"
                          title={ct.title}
                        />
                      ))}

                      {/* Scrubber Range Input */}
                      <input
                        ref={scrubberInputRef}
                        type="range"
                        min={0}
                        max={effectiveDurationMs || 1000}
                        defaultValue={currentTimeMs}
                        onChange={(e) => handleSeek(parseInt(e.target.value, 10))}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-30"
                      />

                      {/* Track Fill */}
                      <div 
                        ref={timelineProgressRef}
                        style={{ width: `${(currentTimeMs / effectiveDurationMs) * 100}%` }}
                        className="h-1.5 bg-[#c5a059] rounded-full absolute left-0 top-1/2 transform -translate-y-1/2 pointer-events-none z-10"
                      />

                      {/* Thumb */}
                      <div 
                        ref={timelineThumbRef}
                        style={{ left: `calc(${(currentTimeMs / effectiveDurationMs) * 100}% - 6px)` }}
                        className="w-3 h-3 rounded-full bg-[#f5f2ec] shadow border border-[#c5a059] absolute top-1/2 transform -translate-y-1/2 pointer-events-none z-20 opacity-0 group-hover:opacity-100 transition-opacity"
                      />

                      {/* Loop A Marker */}
                      {loopA !== null && (
                        <div 
                          style={{ left: `${(loopA / effectiveDurationMs) * 100}%` }}
                          className="absolute top-[-14px] transform -translate-x-1/2 text-[9px] font-sans text-[#c5a059] font-medium"
                        >
                          A
                        </div>
                      )}

                      {/* Loop B Marker */}
                      {loopB !== null && (
                        <div 
                          style={{ left: `${(loopB / effectiveDurationMs) * 100}%` }}
                          className="absolute top-[-14px] transform -translate-x-1/2 text-[9px] font-sans text-[#c5a059] font-medium"
                        >
                          B
                        </div>
                      )}
                    </div>

                    {/* Scrubber Timers */}
                    <div className="flex justify-between text-xs font-tabular text-[#787369]">
                      <span ref={timelineTimeTextRef}>{formatTimeWithMs(currentTimeMs)}</span>
                      <span>{formatTimeWithMs(effectiveDurationMs)}</span>
                    </div>
                  </div>

                  {/* Transport Buttons, A/B Deck & Volume */}
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    
                    {/* Left: Playback Actions + Compact Fullscreen Pitch/Tempo */}
                    <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap">
                      <button
                        onClick={handlePlayPause}
                        disabled={!isPlaying && (isLoadingSamples || isPreparingPlayback)}
                        className={`w-9 h-9 rounded-full flex items-center justify-center transition-all shadow-md shadow-[#c5a059]/10 ${
                          !isPlaying && (isLoadingSamples || isPreparingPlayback)
                            ? 'bg-[#c5a059]/60 text-[#09090b]/80 cursor-wait'
                            : 'bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] cursor-pointer'
                        }`}
                        aria-label={isPlaying ? "Pause" : (isLoadingSamples || isPreparingPlayback) ? "Loading samples" : "Play"}
                      >
                        {isPlaying ? (
                          <Pause className="w-4 h-4 fill-[#09090b]" />
                        ) : isLoadingSamples || isPreparingPlayback ? (
                          <RefreshCw className="w-4 h-4 animate-spin" />
                        ) : (
                          <Play className="w-4 h-4 fill-[#09090b] ml-0.5" />
                        )}
                      </button>

                      <button
                        onClick={handleStop}
                        className="w-9 h-9 rounded-full border border-white/[0.08] bg-[#16161a] hover:bg-[#1e1e24] text-[#a8a398] hover:text-[#f5f2ec] flex items-center justify-center cursor-pointer transition-colors"
                        title="Reset Timeline"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>

                      {isPlayerFullscreen && (
                        <>
                          {/* Compact Inline Key Stepper */}
                          <div className="flex items-center bg-[#16161a] border border-white/[0.08] rounded-full overflow-hidden h-8 text-[11px] font-sans">
                            <button
                              type="button"
                              onClick={() => handleTransposeChange(-1)}
                              disabled={transpose <= -12}
                              className="px-2 h-full hover:bg-white/[0.06] text-[#ede8df] disabled:opacity-30 cursor-pointer"
                              aria-label="Lower key by 1 semitone"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => { if (transpose !== 0) handleTransposeSet(0); }}
                              className="px-1.5 text-[#c9c4b9] font-tabular cursor-pointer"
                              title="Key transposition (click to reset)"
                            >
                              Key {transpose === 0 ? '0' : `${transpose > 0 ? '+' : ''}${transpose}`}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleTransposeChange(1)}
                              disabled={transpose >= 12}
                              className="px-2 h-full hover:bg-white/[0.06] text-[#ede8df] disabled:opacity-30 cursor-pointer"
                              aria-label="Raise key by 1 semitone"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>

                          {/* Compact Inline Tempo Stepper */}
                          <div className="flex items-center bg-[#16161a] border border-white/[0.08] rounded-full overflow-hidden h-8 text-[11px] font-sans">
                            <button
                              type="button"
                              onClick={() => setTempoScale(prev => Math.max(0.4, Math.round((prev - 0.05) * 100) / 100))}
                              disabled={tempoScale <= 0.4}
                              className="px-2 h-full hover:bg-white/[0.06] text-[#ede8df] disabled:opacity-30 cursor-pointer"
                              aria-label="Slow down tempo by 5%"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => { if (Math.round(tempoScale * 100) !== 100) setTempoScale(1.0); }}
                              className="px-1.5 text-[#c9c4b9] font-tabular cursor-pointer"
                              title="Playback tempo (click to reset to 100%)"
                            >
                              {Math.round(tempoScale * 100)}%
                            </button>
                            <button
                              type="button"
                              onClick={() => setTempoScale(prev => Math.min(2.0, Math.round((prev + 0.05) * 100) / 100))}
                              disabled={tempoScale >= 2.0}
                              className="px-2 h-full hover:bg-white/[0.06] text-[#ede8df] disabled:opacity-30 cursor-pointer"
                              aria-label="Speed up tempo by 5%"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Center: Looping Controls */}
                    <div className="flex items-center gap-2">
                      <div className="flex items-center border border-white/[0.07] bg-[#16161a] rounded-md p-0.5">
                        <button
                          onClick={() => {
                            const curMs = currentTimeMsRef.current;
                            setLoopA(curMs);
                            if (loopB !== null && curMs >= loopB) {
                              setLoopB(null);
                            }
                          }}
                          className="px-2.5 py-1 text-xs font-sans rounded text-[#a8a398] hover:text-[#ede8df] hover:bg-white/[0.04] transition-colors cursor-pointer"
                          title="Set start of practice loop"
                        >
                          Set A
                        </button>
                        <button
                          onClick={() => {
                            const curMs = currentTimeMsRef.current;
                            if (loopA === null || curMs > loopA) {
                              setLoopB(curMs);
                            } else {
                              alert('Loop B end point must be set after Loop A start point.');
                            }
                          }}
                          className="px-2.5 py-1 text-xs font-sans rounded text-[#a8a398] hover:text-[#ede8df] hover:bg-white/[0.04] transition-colors cursor-pointer"
                          title="Set end of practice loop"
                        >
                          Set B
                        </button>
                      </div>

                      {(loopA !== null || loopB !== null) && (
                        <>
                          <button
                            onClick={() => setLoopEnabled(!loopEnabled)}
                            className={`px-2.5 py-1 text-xs font-sans rounded-md border transition-colors cursor-pointer ${
                              loopEnabled 
                                ? 'border-[#c5a059]/40 bg-[#c5a059]/10 text-[#d8ba7f]' 
                                : 'border-white/[0.06] bg-[#16161a] text-[#787369]'
                            }`}
                          >
                            {loopEnabled ? 'Loop On' : 'Loop Off'}
                          </button>

                          <button
                            onClick={() => {
                              setLoopA(null);
                              setLoopB(null);
                            }}
                            className="px-2 py-1 text-xs font-sans text-[#787369] hover:text-[#d1ccc3] transition-colors cursor-pointer"
                          >
                            Clear
                          </button>
                        </>
                      )}
                    </div>

                    {/* Right: Collapsed Mixer Trigger (+ Labels toggle in Fullscreen) */}
                    <div className="flex items-center gap-2">
                      {isPlayerFullscreen && (
                        <button
                          type="button"
                          onClick={() => setShowNoteLabels(prev => !prev)}
                          className="min-h-[36px] px-2.5 rounded-full border border-white/[0.08] bg-[#16161a] hover:bg-[#202028] text-[11px] font-sans text-[#a8a398] hover:text-[#f5f2ec] transition-colors cursor-pointer"
                        >
                          {showNoteLabels ? 'Hide Labels' : 'Show Labels'}
                        </button>
                      )}
                      {playerViewMode === 'hands-score' && isPlayerFullscreen && handsSettingsControl}
                      <button
                        type="button"
                        onClick={() => setIsMixerOpen(prev => !prev)}
                        aria-label="Toggle audio mixer"
                        aria-expanded={isMixerOpen}
                        className={`min-h-[44px] min-w-[44px] px-3 rounded-full border flex items-center justify-center gap-2 text-xs font-sans transition-all cursor-pointer ${
                          isMixerOpen
                            ? 'bg-[#c5a059]/15 border-[#c5a059]/40 text-[#d8ba7f]'
                            : 'bg-[#16161a] border-white/[0.08] text-[#a8a398] hover:text-[#f5f2ec] hover:border-white/[0.16]'
                        }`}
                        title="Audio & MIDI Mixer"
                      >
                        <SlidersHorizontal className="w-4 h-4 text-[#c5a059]" />
                        <span className="hidden sm:inline">Mixer</span>
                      </button>
                    </div>

                  </div>

                  {/* Expandable Clean Mixer Panel (Hidden by default) */}
                  {isMixerOpen && (
                    <div className="p-4 rounded-xl bg-[#0b0b0e] border border-white/[0.08] flex flex-col gap-4 shadow-lg">
                      {/* Sync Mode Toggle */}
                      <div className="grid grid-cols-2 gap-1 bg-[#141418] border border-white/[0.06] p-1 rounded-full">
                        <button
                          type="button"
                          onClick={() => setSyncMode('sync')}
                          className={`min-h-[40px] px-3 py-1.5 text-xs font-sans font-medium rounded-full transition-all cursor-pointer whitespace-nowrap truncate ${
                            syncMode === 'sync'
                              ? 'bg-[#c5a059] text-[#09090b] shadow-sm'
                              : 'text-[#8a857b] hover:text-[#ede8df]'
                          }`}
                        >
                          Sync Audio + MIDI
                        </button>
                        <button
                          type="button"
                          onClick={() => setSyncMode('midi-only')}
                          className={`min-h-[40px] px-3 py-1.5 text-xs font-sans font-medium rounded-full transition-all cursor-pointer whitespace-nowrap truncate ${
                            syncMode === 'midi-only'
                              ? 'bg-[#c5a059] text-[#09090b] shadow-sm'
                              : 'text-[#8a857b] hover:text-[#ede8df]'
                          }`}
                        >
                          MIDI Only
                        </button>
                      </div>

                      {/* Three Clean Sliders */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                        {/* Orig Audio */}
                        <div className={`flex flex-col gap-1.5 transition-opacity ${syncMode === 'midi-only' ? 'opacity-40 pointer-events-none' : ''}`}>
                          <div className="flex items-center justify-between text-xs font-sans">
                            <button
                              type="button"
                              onClick={() => setIsOriginalAudioMuted(!isOriginalAudioMuted)}
                              className="flex items-center gap-1.5 text-[#a8a398] hover:text-[#ede8df] transition-colors cursor-pointer min-h-[28px]"
                              title={isOriginalAudioMuted ? 'Unmute Original Audio' : 'Mute Original Audio'}
                            >
                              {isOriginalAudioMuted ? <VolumeX className="w-3.5 h-3.5 text-[#c45258]" /> : <Volume2 className="w-3.5 h-3.5 text-[#858076]" />}
                              <span>Orig Audio</span>
                            </button>
                            <span className="font-mono tabular-nums text-[11px] text-[#c9c4b9]">
                              {isOriginalAudioMuted ? 'Muted' : `${Math.round(originalAudioVolume * 100)}%`}
                            </span>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={originalAudioVolume}
                            disabled={isOriginalAudioMuted || syncMode === 'midi-only'}
                            onChange={(e) => setOriginalAudioVolume(parseFloat(e.target.value))}
                            className="w-full h-1.5 bg-[#1a1a1f] rounded cursor-pointer accent-[#c5a059]"
                            title="Original recording volume"
                          />
                        </div>

                        {/* MIDI Synth */}
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between text-xs font-sans">
                            <button
                              type="button"
                              onClick={() => setIsMidiMuted(!isMidiMuted)}
                              className="flex items-center gap-1.5 text-[#a8a398] hover:text-[#ede8df] transition-colors cursor-pointer min-h-[28px]"
                              title={isMidiMuted ? 'Unmute MIDI Synth' : 'Mute MIDI Synth'}
                            >
                              {isMidiMuted ? <VolumeX className="w-3.5 h-3.5 text-[#c45258]" /> : <Volume2 className="w-3.5 h-3.5 text-[#c5a059]" />}
                              <span>MIDI Synth</span>
                            </button>
                            <span className="font-mono tabular-nums text-[11px] text-[#c5a059]">
                              {isMidiMuted ? 'Muted' : `${Math.round(midiVolume * 100)}%`}
                            </span>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={midiVolume}
                            disabled={isMidiMuted}
                            onChange={(e) => setMidiVolume(parseFloat(e.target.value))}
                            className="w-full h-1.5 bg-[#1a1a1f] rounded cursor-pointer accent-[#c5a059]"
                            title="Transcribed MIDI synthesis volume"
                          />
                        </div>

                        {/* Master */}
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between text-xs font-sans">
                            <button
                              type="button"
                              onClick={() => setIsMuted(!isMuted)}
                              className="flex items-center gap-1.5 text-[#a8a398] hover:text-[#ede8df] transition-colors cursor-pointer min-h-[28px]"
                              title={isMuted ? 'Unmute Master' : 'Mute Master'}
                            >
                              {isMuted ? <VolumeX className="w-3.5 h-3.5 text-[#c45258]" /> : <Volume2 className="w-3.5 h-3.5 text-[#ded7c8]" />}
                              <span>Master</span>
                            </button>
                            <span className="font-mono tabular-nums text-[11px] text-[#ded7c8]">
                              {isMuted ? 'Muted' : `${Math.round(volume * 100)}%`}
                            </span>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={volume}
                            disabled={isMuted}
                            onChange={(e) => setVolume(parseFloat(e.target.value))}
                            className="w-full h-1.5 bg-[#1a1a1f] rounded cursor-pointer accent-[#ded7c8]"
                            title="Master audio output"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 5. STEP INSPECTION COLLAPSIBLE SECTION */}
                  {!isPlayerFullscreen && (
                  <div className="pt-2 border-t border-white/[0.05] text-xs font-sans">
                    <button
                      type="button"
                      onClick={() => setIsStepInspectionOpen(prev => !prev)}
                      aria-expanded={isStepInspectionOpen}
                      className="w-full min-h-[44px] flex items-center justify-between py-1.5 px-1 text-[#a8a398] hover:text-[#ede8df] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        {isStepInspectionOpen ? (
                          <ChevronDown className="w-4 h-4 text-[#c5a059]" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-[#c5a059]" />
                        )}
                        <span className="text-xs font-medium text-[#ede8df]">Step Inspection</span>
                      </div>
                    </button>

                    {isStepInspectionOpen && (
                      <div className="flex flex-wrap items-center gap-2 pt-2 pb-1">
                        <button
                          onClick={handleStepBackward100ms}
                          className="min-h-[40px] px-3 py-1.5 bg-[#16161c] hover:bg-[#20202a] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] rounded-md text-xs font-mono transition-colors cursor-pointer"
                          title="Step backward 100 milliseconds (-0.10s)"
                        >
                          -100ms
                        </button>
                        <button
                          onClick={handleStepForward100ms}
                          className="min-h-[40px] px-3 py-1.5 bg-[#16161c] hover:bg-[#20202a] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] rounded-md text-xs font-mono transition-colors cursor-pointer"
                          title="Step forward 100 milliseconds (+0.10s)"
                        >
                          +100ms
                        </button>

                        <button
                          onClick={handleJumpPrevNote}
                          disabled={activeNotes.length === 0}
                          className="min-h-[40px] flex items-center gap-1 px-3 py-1.5 bg-[#16161c] hover:bg-[#20202a] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] rounded-md text-xs transition-colors cursor-pointer disabled:opacity-40"
                          title="Jump to previous note start timestamp"
                        >
                          <ChevronLeft className="w-3.5 h-3.5 text-[#c5a059]" />
                          <span>Prev Note</span>
                        </button>
                        <button
                          onClick={handleJumpNextNote}
                          disabled={activeNotes.length === 0}
                          className="min-h-[40px] flex items-center gap-1 px-3 py-1.5 bg-[#16161c] hover:bg-[#20202a] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] rounded-md text-xs transition-colors cursor-pointer disabled:opacity-40"
                          title="Jump to next note start timestamp"
                        >
                          <span>Next Note</span>
                          <ChevronRight className="w-3.5 h-3.5 text-[#c5a059]" />
                        </button>

                        <button
                          onClick={handleJumpPrevChord}
                          disabled={allChords.length === 0}
                          className="min-h-[40px] flex items-center gap-1 px-3 py-1.5 bg-[#16161c] hover:bg-[#20202a] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] rounded-md text-xs transition-colors cursor-pointer disabled:opacity-40"
                          title="Jump to previous chord change timestamp"
                        >
                          <SkipBack className="w-3.5 h-3.5 text-[#c5a059]" />
                          <span>Prev Chord</span>
                        </button>
                        <button
                          onClick={handleJumpNextChord}
                          disabled={allChords.length === 0}
                          className="min-h-[40px] flex items-center gap-1 px-3 py-1.5 bg-[#16161c] hover:bg-[#20202a] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] rounded-md text-xs transition-colors cursor-pointer disabled:opacity-40"
                          title="Jump to next chord change timestamp"
                        >
                          <span>Next Chord</span>
                          <SkipForward className="w-3.5 h-3.5 text-[#c5a059]" />
                        </button>
                      </div>
                    )}
                  </div>
                  )}

                </div>

              </div>

            </>
          ) : (
            /* EMPTY STATE: DIRECT SHORTCUT / CTA INTO TRANSCRIBE FLOW */
            <div className="flex flex-col gap-4">
              {/* Hero Shortcut Card in the space previously occupied by the demo song */}
              <div className="relative overflow-hidden rounded-xl border border-white/[0.08] bg-[#0c0c0e] p-6 sm:p-10 shadow-2xl flex flex-col items-center text-center">
                {/* Ambient warm champagne radial glow */}
                <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-[#c5a059]/15 via-transparent to-transparent opacity-80" />
                
                <div className="relative z-10 flex flex-col items-center max-w-xl mx-auto gap-4">
                  {/* Icon Badge */}
                  <div className="w-16 h-16 rounded-2xl bg-[#16161c] border border-[#c5a059]/30 flex items-center justify-center shadow-lg text-[#d8ba7f]">
                    <FileAudio className="w-8 h-8 text-[#c5a059]" />
                  </div>

                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-sans uppercase tracking-widest text-[#c5a059] font-medium">
                      Digital Piano Studio
                    </span>
                    <h2 className="font-editorial text-2xl sm:text-3xl lg:text-4xl text-[#f5f2ec] font-normal tracking-wide">
                      Try it with your own song
                    </h2>
                    <p className="text-xs sm:text-sm text-[#8f8a80] leading-relaxed max-w-md mx-auto font-sans">
                      Upload any piano recording, MP3, WAV, or video. We'll transcribe it into an interactive falling-note visualizer with detected chords and real-time playback.
                    </p>
                  </div>

                  {/* Primary Action Button */}
                  <div className="flex flex-wrap items-center justify-center gap-3 mt-2 w-full sm:w-auto">
                    <button
                      onClick={() => setActiveTab('transcriber')}
                      className="w-full sm:w-auto px-6 py-3.5 rounded-lg bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] font-semibold text-sm flex items-center justify-center gap-2.5 shadow-xl transition-all cursor-pointer min-h-[48px]"
                    >
                      <Upload className="w-4 h-4 stroke-[2.5]" />
                      <span>Upload your first song</span>
                    </button>

                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full sm:w-auto px-5 py-3 rounded-lg bg-[#16161c] hover:bg-[#202028] text-[#ede8df] border border-white/[0.08] hover:border-white/[0.18] text-xs font-medium flex items-center justify-center gap-2 transition-all cursor-pointer min-h-[44px]"
                    >
                      <FileMusic className="w-3.5 h-3.5 text-[#a8a398]" />
                      <span>Import MIDI (.mid)</span>
                    </button>
                  </div>

                  {/* Feature highlight badges */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-4 mt-2 border-t border-white/[0.06] w-full text-left">
                    <div className="flex items-center gap-2 text-[11px] text-[#a8a398] font-sans">
                      <div className="w-1.5 h-1.5 rounded-full bg-[#c5a059]" />
                      <span>MP3, WAV, Video</span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-[#a8a398] font-sans">
                      <div className="w-1.5 h-1.5 rounded-full bg-[#a3d99b]" />
                      <span>Chord Detection</span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-[#a8a398] font-sans">
                      <div className="w-1.5 h-1.5 rounded-full bg-[#c5a059]" />
                      <span>Multi-Track Stems</span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-[#a8a398] font-sans">
                      <div className="w-1.5 h-1.5 rounded-full bg-[#a3d99b]" />
                      <span>Falling Note View</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Free-Play Piano Keyboard Console so user can touch & test sound immediately */}
              <div className="rounded-lg border border-white/[0.07] overflow-hidden shadow-2xl bg-[#0c0c0e] flex flex-col">
                <div className="flex justify-between items-center px-4 py-2.5 bg-[#0e0e12] border-b border-white/[0.05] text-[#787369] text-xs font-sans">
                  <div className="flex items-center gap-2">
                    <Keyboard className="w-3.5 h-3.5 text-[#c5a059]" />
                    <span className="text-[#a8a398]">Concert Piano Console</span>
                    <span className="text-[10px] text-[#635f56]">Click keys or play home row [A S D F G H J K L]</span>
                  </div>
                  <button 
                    onClick={() => setShowNoteLabels(!showNoteLabels)}
                    className="text-[11px] text-[#858076] hover:text-[#ede8df] transition-colors cursor-pointer"
                  >
                    {showNoteLabels ? 'Hide Labels' : 'Show Labels'}
                  </button>
                </div>
                <PianoKeyboard
                  keysLayout={keysLayout}
                  numWhiteKeys={numWhiteKeys}
                  showNoteLabels={showNoteLabels}
                  onKeyMouseDown={handleKeyMouseDown}
                  onKeyMouseUp={handleKeyMouseUp}
                  subscribeToActiveKeys={subscribeToActiveKeys}
                  themeId={activeTheme.id}
                />
              </div>
            </div>
          )}

        </div>

        {/* RIGHT ZONE: UNIFIED STUDIO INSPECTOR (Replaces separate dashboard cards) */}
        <div className="lg:col-span-4 bg-[#0e0e12] border border-white/[0.06] rounded-lg p-4 flex flex-col gap-5">
          
          {/* INSTRUMENT TRACKS PANEL (when active song has tracks) */}
          {activeSong?.tracks && activeSong.tracks.length > 0 && (
            <div className="flex flex-col gap-3 pb-2 border-b border-white/[0.04]">
              {/* Callout Banner when multiple instruments detected */}
              {!isMultiTrackBannerDismissed && activeSong.tracks.filter(t => !isRhythmTrack(t)).length > 1 && (
                <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-md bg-[#16151a] border border-[#c5a059]/30 text-xs text-[#ede8df] font-sans">
                  <span>Multiple instruments detected — you can manage tracks below.</span>
                  <button
                    type="button"
                    onClick={() => setIsMultiTrackBannerDismissed(true)}
                    className="p-1 text-[#8f8a80] hover:text-[#ede8df] rounded transition-colors cursor-pointer shrink-0"
                    aria-label="Dismiss banner"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Header with track counts & mobile collapse toggle */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h3 className="text-xs uppercase tracking-wider text-[#c5a059] font-sans font-medium">
                    Instrument Tracks
                  </h3>
                  <span className="text-[11px] text-[#787369] font-sans">
                    ({activeSong.tracks.filter(t => selectedTrackIds.includes(t.id)).length} of {activeSong.tracks.length} on)
                  </span>
                </div>

                {/* Mobile toggle button (panel collapsed by default on small screens) */}
                <button
                  type="button"
                  onClick={() => setIsTracksExpandedMobile(!isTracksExpandedMobile)}
                  className="sm:hidden text-[11px] font-sans text-[#a8a398] hover:text-[#ede8df] px-2 py-0.5 rounded border border-white/[0.08] bg-[#141418] transition-colors cursor-pointer"
                >
                  {isTracksExpandedMobile ? 'Hide tracks' : 'Show tracks'}
                </button>
              </div>

              {/* Tracks List (always visible on sm+, expandable on mobile) */}
              <div className={`${isTracksExpandedMobile ? 'flex' : 'hidden sm:flex'} flex-col divide-y divide-white/[0.04] bg-[#0c0c0f] border border-white/[0.05] rounded-lg overflow-y-auto max-h-64`}>
                {activeSong.tracks.map((trk) => {
                  const isSelected = selectedTrackIds.includes(trk.id);
                  const isRhythm = isRhythmTrack(trk);

                  return (
                    <button
                      key={trk.id}
                      type="button"
                      onClick={() => handleToggleTrack(trk.id)}
                      className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[44px] text-left cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#14141a]/60 hover:bg-[#181822]' : 'bg-transparent hover:bg-white/[0.02]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${isSelected ? 'bg-[#c5a059]' : 'bg-[#3b3832]'}`} />
                        <div className="flex flex-col min-w-0 flex-1">
                          <span className={`text-xs font-sans font-medium truncate ${
                            isSelected ? 'text-[#ede8df]' : 'text-[#787369]'
                          }`}>
                            {isRhythm ? 'Drums / Percussion' : formatTrackName(trk.name)}
                          </span>
                          {isRhythm && (
                            <span className="text-[10px] text-[#787369] font-sans leading-tight">
                              {isSelected ? 'Shown on the keyboard' : 'Hidden by default — toggle on to see drum notes'}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-[11px] text-[#787369] font-sans font-tabular">
                          {trk.notes.length} notes
                        </span>
                        <span className={`text-[11px] font-sans font-medium px-2 py-0.5 rounded border ${
                          isSelected 
                            ? 'bg-[#c5a059]/15 text-[#d8ba7f] border-[#c5a059]/30' 
                            : 'bg-white/[0.02] text-[#6d6860] border-white/[0.05]'
                        }`}>
                          {isSelected ? 'On' : 'Off'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* COMPOSITION SELECTOR */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-white/[0.04] pb-2">
              <h3 className="text-xs uppercase tracking-wider text-[#858076] font-sans font-medium">Repertoire</h3>
              {songs.length > 0 ? (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-[#635f56] font-sans">{songs.length} Scores</span>
                  <button
                    onClick={() => setActiveTab('transcriber')}
                    className="text-[10px] text-[#c5a059] hover:text-[#d8ba7f] font-sans flex items-center gap-0.5 cursor-pointer"
                    title="Upload or transcribe another song"
                  >
                    <Plus className="w-3 h-3" />
                    <span>New</span>
                  </button>
                </div>
              ) : (
                <span className="text-[11px] text-[#635f56] font-sans">0 Scores</span>
              )}
            </div>

            {songs.length > 0 ? (
              <div className="flex flex-col gap-1 max-h-52 overflow-y-auto pr-1">
                {songs.map((song) => {
                  const isActive = song.id === selectedSongId;
                  return (
                    <button
                      key={song.id}
                      onClick={() => handleSongChange(song.id)}
                      className={`w-full text-left p-2.5 rounded-md transition-all cursor-pointer flex flex-col gap-0.5 border ${
                        isActive 
                          ? 'bg-[#18181d] border-l-2 border-l-[#c5a059] border-t-white/[0.04] border-r-white/[0.04] border-b-white/[0.04]' 
                          : 'bg-transparent border-transparent hover:bg-[#141418] text-[#a8a398]'
                      }`}
                    >
                      <div className="flex items-baseline justify-between">
                        <span className={`font-editorial text-base tracking-wide ${
                          isActive ? 'text-[#f5f2ec]' : 'text-[#c9c4b9]'
                        }`}>
                          {song.title}
                        </span>
                        <span className="text-[10px] font-sans text-[#787369] uppercase tracking-wider">
                          {song.difficulty}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-[#787369] font-sans">
                        <span>{song.composer}</span>
                        <span>{song.genre}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center p-5 text-center rounded-md bg-[#131317] border border-dashed border-white/[0.08] gap-2.5">
                <div className="w-8 h-8 rounded-full bg-[#1b1b22] border border-white/[0.06] flex items-center justify-center text-[#c5a059]">
                  <Music className="w-3.5 h-3.5" />
                </div>
                <div className="flex flex-col gap-0.5">
                  <p className="text-xs font-sans font-medium text-[#ede8df]">No songs in your library</p>
                  <p className="text-[11px] font-sans text-[#787369] leading-relaxed">
                    Upload an audio or video file to start building your personal library.
                  </p>
                </div>
                <button
                  onClick={() => setActiveTab('transcriber')}
                  className="mt-1 px-3 py-1.5 rounded bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-xs font-sans font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow-sm"
                >
                  <Upload className="w-3 h-3 stroke-[2.5]" />
                  <span>Upload your song</span>
                </button>
              </div>
            )}
          </div>

              <div className="h-[1px] bg-white/[0.04]" />

              {/* PERFORMANCE & ACOUSTICS */}
              <div className="flex flex-col gap-5">
                <div className="flex items-center justify-between border-b border-white/[0.04] pb-2">
                  <h3 className="text-xs uppercase tracking-wider text-[#858076] font-sans font-medium">Performance & Acoustics</h3>
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#787369]" />
                </div>

                {/* Simple Pill Instrument Selector */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[#a8a398] font-sans">Instrument</span>
                    {isLoadingSamples && (
                      <span className="text-[11px] text-[#c5a059] font-sans">
                        Loading samples...
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-1 p-1 bg-[#16161a] border border-white/[0.06] rounded-full">
                    {(['grand', 'felt', 'upright', 'rhodes'] as InstrumentType[]).map((instKey) => {
                      const label = instKey === 'grand' ? 'Grand' : instKey === 'felt' ? 'Felt' : instKey === 'upright' ? 'Upright' : 'Rhodes';
                      const active = instrument === instKey;
                      return (
                        <button
                          key={instKey}
                          type="button"
                          onClick={() => {
                            setInstrument(instKey);
                            if (secondaryInstrument === instKey) setSecondaryInstrument(null);
                          }}
                          className={`min-h-[40px] py-1.5 px-2 text-center text-xs font-sans rounded-full transition-all cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-[#c5a059] text-[#09090b] font-semibold shadow-sm'
                              : 'text-[#858076] hover:text-[#c9c4b9]'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Simplified Sustain Toggle */}
                <div className="flex items-center justify-between py-1">
                  <span className="text-xs text-[#a8a398] font-sans">Sustain</span>
                  <button
                    type="button"
                    onClick={() => setSustain(!sustain)}
                    className={`min-h-[44px] min-w-[84px] px-4 py-2 text-xs font-sans rounded-full border transition-all cursor-pointer flex items-center justify-center ${
                      sustain
                        ? 'bg-[#c5a059]/20 border-[#c5a059]/50 text-[#f5f2ec] font-medium'
                        : 'bg-[#16161a] border-white/[0.08] text-[#858076] hover:text-[#c9c4b9]'
                    }`}
                  >
                    {sustain ? 'ON' : 'OFF'}
                  </button>
                </div>

                {/* Simplified Reverb Control */}
                <div className="flex flex-col gap-2 p-3 bg-[#141418] rounded-lg border border-white/[0.06]">
                  <div className="flex justify-between items-center text-xs font-sans">
                    <div className="flex items-center gap-2">
                      <Waves className="w-4 h-4 text-[#c5a059]" />
                      <span className="text-[#a8a398]">Reverb</span>
                    </div>
                    <span className="text-[#d8ba7f] font-mono tabular-nums text-xs font-medium">
                      {Math.round(reverbWet * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    value={reverbWet}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      setReverbWet(val);
                      synthInstance.setReverbWet(val);
                    }}
                    className="w-full h-1.5 bg-[#22222a] rounded cursor-pointer accent-[#c5a059]"
                    aria-label="Reverb amount"
                  />
                </div>

                {/* Collapsed Advanced Acoustics Toggle */}
                <div className="pt-1 border-t border-white/[0.05]">
                  <button
                    type="button"
                    onClick={() => setIsAdvancedAcousticsOpen(prev => !prev)}
                    aria-expanded={isAdvancedAcousticsOpen}
                    className="w-full min-h-[44px] flex items-center justify-between py-2 text-xs font-sans text-[#ede8df] hover:text-[#f5f2ec] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      {isAdvancedAcousticsOpen ? (
                        <ChevronDown className="w-4 h-4 text-[#c5a059]" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-[#c5a059]" />
                      )}
                      <span className="font-medium">Advanced</span>
                    </div>
                  </button>

                  {isAdvancedAcousticsOpen && (
                    <div className="flex flex-col gap-4 pt-2 pb-1">
                      {/* Dual Instrument Layering (Layer Tone) */}
                      <div className="flex flex-col gap-2 pt-1">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <Layers className="w-3.5 h-3.5 text-[#c5a059]" />
                            <span className="text-xs text-[#a8a398] font-sans">Layer Tone</span>
                          </div>
                          {secondaryInstrument ? (
                            <button
                              type="button"
                              onClick={() => setSecondaryInstrument(null)}
                              className="text-[11px] text-[#c5a059] hover:underline cursor-pointer font-sans"
                            >
                              Clear Layer
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#5e5a52] font-sans">Off</span>
                          )}
                        </div>
                        <div className="grid grid-cols-5 gap-1 p-1 bg-[#16161a] rounded-md">
                          <button
                            type="button"
                            onClick={() => setSecondaryInstrument(null)}
                            className={`min-h-[38px] py-1 px-1 text-center text-[11px] font-sans rounded transition-all cursor-pointer ${
                              secondaryInstrument === null
                                ? 'bg-[#22222a] text-[#f5f2ec] font-medium shadow-sm'
                                : 'text-[#858076] hover:text-[#c9c4b9]'
                            }`}
                          >
                            Off
                          </button>
                          {(['grand', 'felt', 'upright', 'rhodes'] as InstrumentType[]).map((instKey) => {
                            const label = instKey === 'grand' ? 'Grand' : instKey === 'felt' ? 'Felt' : instKey === 'upright' ? 'Upright' : 'Rhodes';
                            const isPrimary = instrument === instKey;
                            const isSecondary = secondaryInstrument === instKey;
                            return (
                              <button
                                key={instKey}
                                type="button"
                                onClick={() => setSecondaryInstrument(isSecondary ? null : instKey)}
                                disabled={isPrimary}
                                title={isPrimary ? 'Already selected as Primary' : `Layer ${label}`}
                                className={`min-h-[38px] py-1 px-0.5 text-center text-[11px] font-sans rounded transition-all cursor-pointer ${
                                  isSecondary
                                    ? 'bg-[#c5a059]/20 border border-[#c5a059]/40 text-[#f5f2ec] font-medium shadow-sm'
                                    : isPrimary
                                    ? 'text-[#44423d] cursor-not-allowed opacity-40'
                                    : 'text-[#858076] hover:text-[#c9c4b9]'
                                }`}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>

                        {secondaryInstrument && (
                          <div className="flex flex-col gap-1.5 p-2.5 bg-[#121216] rounded border border-[#c5a059]/20 mt-0.5">
                            <div className="flex justify-between items-center text-[11px] font-sans">
                              <span className="text-[#858076]">Layer Volume Balance</span>
                              <span className="text-[#d8ba7f] font-mono font-medium capitalize">
                                {Math.round((1 - layerBalance) * 100)}% {instrument} / {Math.round(layerBalance * 100)}% {secondaryInstrument}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 pt-0.5">
                              <span className="text-[11px] text-[#787369] font-sans w-12 text-left truncate capitalize">
                                {instrument}
                              </span>
                              <input
                                type="range"
                                min="0.1"
                                max="0.9"
                                step="0.05"
                                value={layerBalance}
                                onChange={(e) => setLayerBalance(parseFloat(e.target.value))}
                                className="flex-1 h-1.5 bg-[#22222a] rounded-lg appearance-none cursor-pointer accent-[#c5a059]"
                              />
                              <span className="text-[11px] text-[#787369] font-sans w-12 text-right truncate capitalize">
                                {secondaryInstrument}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Release Decay Slider */}
                      <div className="flex flex-col gap-1.5">
                        <div className="flex justify-between items-center text-xs font-sans">
                          <span className="text-[#a8a398]">Release Decay</span>
                          <span className="text-[#f5f2ec] font-tabular">{release.toFixed(1)}s</span>
                        </div>
                        <div className="h-[36px] flex items-center px-2.5 bg-[#16161a] rounded border border-white/[0.06]">
                          <input
                            type="range"
                            min="0.2"
                            max="3.0"
                            step="0.1"
                            value={release}
                            onChange={(e) => setRelease(parseFloat(e.target.value))}
                            className="w-full h-1.5 bg-[#1a1a1f] rounded cursor-pointer accent-[#c5a059]"
                          />
                        </div>
                      </div>

                      {/* PIANO DYNAMICS & SOFTNESS CALIBRATION */}
                      <div className="flex flex-col gap-2.5 p-3 bg-[#141418] rounded-lg border border-[#c5a059]/20 shadow-sm">
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <Sparkles className="w-3.5 h-3.5 text-[#c5a059]" />
                              <span className="text-xs font-sans font-medium text-[#f5f2ec]">Dynamics &amp; Softness Calibration</span>
                            </div>
                            <span className="text-[10px] px-1.5 py-0.5 rounded font-mono bg-[#c5a059]/15 text-[#d8ba7f] border border-[#c5a059]/30 shrink-0">
                              {calibrationEnabled ? 'A: Calibrated' : 'B: Original'}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#0e0e12] rounded border border-white/[0.04]">
                            <button
                              type="button"
                              onClick={() => setCalibrationEnabled(true)}
                              className={`min-h-[38px] py-1.5 px-2 text-center text-xs font-sans rounded transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                                calibrationEnabled
                                  ? 'bg-[#22222b] text-[#f5f2ec] font-medium shadow-sm border border-[#c5a059]/40'
                                  : 'text-[#858076] hover:text-[#c9c4b9]'
                              }`}
                              title="Calibrated velocity curve (25+80*(v/127)^0.7), smooth amplitude, and 20ms pre-delay reverb"
                            >
                              <span>A: Calibrated</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setCalibrationEnabled(false)}
                              className={`min-h-[38px] py-1.5 px-2 text-center text-xs font-sans rounded transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                                !calibrationEnabled
                                  ? 'bg-[#22222b] text-[#f5f2ec] font-medium shadow-sm border border-white/[0.15]'
                                  : 'text-[#858076] hover:text-[#c9c4b9]'
                              }`}
                              title="Bypass all calibration and use original raw MIDI velocities with 0ms pre-delay"
                            >
                              <span>B: Original Engine</span>
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-col gap-1.5 pt-1 border-t border-white/[0.04]">
                          <div className="flex justify-between items-center text-[11px] font-sans">
                            <span className="text-[#a8a398]">Acoustic Preset</span>
                            <span className="text-[10px] text-[#787369] font-mono">
                              {CALIBRATION_PRESETS[calibrationPreset].tagline}
                            </span>
                          </div>
                          <div className="grid grid-cols-4 gap-1">
                            {(['natural', 'soft', 'warm', 'concert'] as CalibrationPresetId[]).map((pid) => {
                              const p = CALIBRATION_PRESETS[pid];
                              const isSelected = calibrationPreset === pid;
                              return (
                                <button
                                  key={pid}
                                  type="button"
                                  disabled={!calibrationEnabled}
                                  onClick={() => setCalibrationPreset(pid)}
                                  className={`min-h-[36px] py-1 px-1 text-center text-[11px] font-sans rounded transition-all cursor-pointer ${
                                    isSelected && calibrationEnabled
                                      ? 'bg-[#c5a059]/20 border border-[#c5a059]/50 text-[#f5f2ec] font-medium shadow-sm'
                                      : !calibrationEnabled
                                      ? 'text-[#44423d] cursor-not-allowed opacity-40 bg-[#16161a]'
                                      : 'bg-[#16161a] text-[#858076] hover:text-[#c9c4b9] border border-white/[0.04]'
                                  }`}
                                >
                                  {p.name}
                                </button>
                              );
                            })}
                          </div>
                          <div className="text-[10px] text-[#787369] font-sans leading-tight px-0.5">
                            {CALIBRATION_PRESETS[calibrationPreset].description}
                          </div>
                        </div>

                        <div className="p-2 bg-[#0d0d10] rounded border border-white/[0.04] flex flex-col gap-1">
                          <div className="flex justify-between items-center text-[10px] font-sans text-[#787369]">
                            <span>Dynamics &amp; Layer Monitor</span>
                            <span className="font-mono text-[#a3d99b]">
                              {calibrationEnabled ? 'Curve Active' : 'Raw 1:1 Bypass'}
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5 pt-0.5 text-center text-[10px] font-mono">
                            <div className="bg-[#16161c] p-1.5 rounded border border-white/[0.03]">
                              <span className="text-[#635f56] block text-[9px]">Input Vel</span>
                              <span className="text-[#c9c4b9] font-medium">
                                {lastDynamicEvent ? lastDynamicEvent.rawVelocity : '75'}
                              </span>
                            </div>
                            <div className="bg-[#16161c] p-1.5 rounded border border-white/[0.03]">
                              <span className="text-[#635f56] block text-[9px]">Output Vel</span>
                              <span className="text-[#d8ba7f] font-medium">
                                {lastDynamicEvent ? lastDynamicEvent.outputVelocity : (calibrationEnabled ? '79' : '75')}
                              </span>
                            </div>
                            <div className="bg-[#16161c] p-1.5 rounded border border-white/[0.03]">
                              <span className="text-[#635f56] block text-[9px]">Layer</span>
                              <span className={`font-semibold uppercase ${
                                (lastDynamicEvent?.layer || 'medium') === 'hard'
                                  ? 'text-[#f87171]'
                                  : (lastDynamicEvent?.layer || 'medium') === 'medium'
                                  ? 'text-[#a3d99b]'
                                  : 'text-[#60a5fa]'
                              }`}>
                                {lastDynamicEvent ? lastDynamicEvent.layer : 'medium'}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Hardware MIDI Keyboard Curve Toggle */}
                        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.04]">
                          <span className="text-[11px] text-[#8a857b] font-sans">
                            Apply curve to external MIDI keyboard
                          </span>
                          <button
                            type="button"
                            onClick={() => setMidiKeyboardCurve(!midiKeyboardCurve)}
                            className={`min-h-[36px] text-[11px] px-2.5 py-1 rounded font-sans transition-all cursor-pointer shrink-0 ${
                              midiKeyboardCurve
                                ? 'bg-[#c5a059]/25 text-[#d8ba7f] border border-[#c5a059]/40 font-medium'
                                : 'bg-white/[0.04] text-[#858076] hover:text-[#c9c4b9]'
                            }`}
                          >
                            {midiKeyboardCurve ? 'ON (Softened)' : 'OFF (1:1 Touch)'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="h-[1px] bg-white/[0.04]" />

              {/* CANVAS AESTHETICS & DISPLAY */}
              <div className="flex flex-col gap-4">
                <div className="flex items-center justify-between border-b border-white/[0.04] pb-2">
                  <h3 className="text-xs uppercase tracking-wider text-[#858076] font-sans font-medium">Aesthetics &amp; Display</h3>
                </div>

                {/* Color Themes */}
                <div className="grid grid-cols-2 gap-2">
                  {VISUAL_THEMES.map((th) => {
                    const isActive = th.id === activeTheme.id;
                    return (
                      <button
                        key={th.id}
                        type="button"
                        onClick={() => setActiveTheme(th)}
                        className={`min-h-[44px] flex items-center gap-2.5 px-3 py-2 rounded-md border text-left cursor-pointer transition-all ${
                          isActive 
                            ? 'bg-[#18181d] border-[#c5a059]/40' 
                            : 'bg-[#141417]/60 border-white/[0.04] hover:bg-[#16161a]'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{
                            background: th.treblePrimary
                              ? `linear-gradient(135deg, ${th.primary} 50%, ${th.treblePrimary} 50%)`
                              : th.primary,
                          }}
                        />
                        <span className="text-xs font-sans text-[#c9c4b9] truncate">{th.name}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Falling Note Speed */}
                <div className="flex flex-col gap-2 pt-0.5">
                  <div className="flex justify-between items-center text-xs font-sans">
                    <span className="text-[#a8a398]">Falling Note Speed</span>
                    <span className="text-[#f5f2ec] font-tabular">{Math.round(waterfallSpeed * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0.06"
                    max="0.28"
                    step="0.01"
                    value={waterfallSpeed}
                    onChange={(e) => setWaterfallSpeed(parseFloat(e.target.value))}
                    className="w-full accent-[#c5a059]"
                  />
                </div>

                {/* Keyboard View */}
                <div className="flex flex-col gap-1 pt-0.5 text-xs font-sans">
                <div className="flex items-center justify-between gap-2 text-xs font-sans">
                  <span className="text-[#a8a398]">Keyboard View</span>
                  <div className="flex items-center gap-1 border border-white/[0.06] bg-[#16161a] rounded-full p-1">
                    <button
                      type="button"
                      disabled={handsKeyboardForced}
                      onClick={() => {
                        shouldSnapCameraRef.current = true;
                        setKeyboardRange('smart');
                      }}
                      className={`min-h-[36px] px-2.5 py-1 rounded-full text-[11px] font-sans transition-all whitespace-nowrap ${
                        effectiveKeyboardRange === 'smart' ? 'bg-[#22222a] text-[#f5f2ec] font-medium' : handsKeyboardForced ? 'text-[#55524c] opacity-40 cursor-not-allowed' : 'text-[#787369] hover:text-[#c9c4b9] cursor-pointer'
                      }`}
                    >
                      Smart Zoom
                    </button>
                    <button
                      type="button"
                      disabled={handsKeyboardForced}
                      onClick={() => {
                        shouldSnapCameraRef.current = true;
                        setKeyboardRange('auto');
                      }}
                      className={`min-h-[36px] px-2.5 py-1 rounded-full text-[11px] font-sans transition-all whitespace-nowrap ${
                        effectiveKeyboardRange === 'auto' ? 'bg-[#22222a] text-[#f5f2ec] font-medium' : handsKeyboardForced ? 'text-[#55524c] opacity-40 cursor-not-allowed' : 'text-[#787369] hover:text-[#c9c4b9] cursor-pointer'
                      }`}
                    >
                      Focus Range
                    </button>
                    <button
                      type="button"
                      disabled={handsKeyboardForced}
                      onClick={() => {
                        shouldSnapCameraRef.current = true;
                        setKeyboardRange('5-octave');
                      }}
                      className={`min-h-[36px] px-2.5 py-1 rounded-full text-[11px] font-sans transition-all whitespace-nowrap ${
                        effectiveKeyboardRange === 'standard' || effectiveKeyboardRange === '5-octave' ? 'bg-[#22222a] text-[#f5f2ec] font-medium' : handsKeyboardForced ? 'text-[#55524c] opacity-40 cursor-not-allowed' : 'text-[#787369] hover:text-[#c9c4b9] cursor-pointer'
                      }`}
                    >
                      5-Octave
                    </button>
                  </div>
                </div>
                {handsKeyboardForced && (
                  <p className="text-[10px] text-[#858076]">Hands use the 5-Octave view</p>
                )}
                </div>

              </div>

              {/* MIRELO MIDI DEBUG PANEL */}
              {isDebugMode && (
                <div className="flex flex-col gap-3.5 p-4 bg-[#09090c] border border-[#c5a059]/40 rounded-lg text-xs font-mono text-[#c9c4b9] shadow-2xl">
                  {/* Panel Header */}
                  <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5 text-[#c5a059]">
                    <div className="flex items-center gap-2 font-bold text-sm">
                      <Terminal className="w-4 h-4 text-[#c5a059]" />
                      <span>MIRELO MIDI DEBUG</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[10px] px-2 py-0.5 rounded font-sans font-medium flex items-center gap-1.5 ${
                        (activeSong?.rawMidiUrl || activeTranscription?.rawMidiUrl || midiDebugInfo?.loaded) 
                          ? 'bg-[#a3d99b]/15 text-[#a3d99b] border border-[#a3d99b]/30' 
                          : 'bg-[#c5a059]/15 text-[#d8ba7f] border border-[#c5a059]/30'
                      }`}>
                        <span className="w-1.5 h-1.5 rounded-full bg-[#a3d99b] animate-pulse" />
                        Built-in MIDI Engine Active
                      </span>
                    </div>
                  </div>

                  {/* Actions: Parse & Load Real MIDI File / Download MIDI */}
                  <div className="grid grid-cols-2 gap-2 p-2 bg-[#121216] border border-[#c5a059]/30 rounded-md">
                    <button
                      onClick={() => handleParseAndLoadMidiFile()}
                      disabled={!activeSong}
                      className="flex items-center justify-center gap-1.5 py-2 px-2 bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] font-sans font-semibold rounded text-xs transition-colors cursor-pointer disabled:opacity-40"
                    >
                      <FileMusic className="w-3.5 h-3.5" />
                      <span>Parse &amp; Load Real .mid File</span>
                    </button>
                    <button
                      onClick={handleDownloadMidiFile}
                      disabled={!activeSong || activeNotes.length === 0}
                      className="flex items-center justify-center gap-1.5 py-2 px-2 bg-[#1b1b22] hover:bg-[#25252e] border border-white/[0.1] text-[#ede8df] font-sans font-medium rounded text-xs transition-colors cursor-pointer disabled:opacity-40"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#c5a059] rotate-180" />
                      <span>Download MIDI</span>
                    </button>
                  </div>

                  {/* 1. MIDI FILE STATUS & SOURCE */}
                  <div className="flex flex-col gap-2 bg-[#121216] border border-white/[0.06] p-3 rounded-md">
                    <span className="text-[11px] font-sans font-semibold text-[#c5a059] uppercase tracking-wider">
                      1. MIDI FILE &amp; STATUS
                    </span>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] bg-[#0c0c10] p-2.5 rounded border border-white/[0.04]">
                      <div>
                        <span className="text-[#787369]">MIDI file loaded:</span>{' '}
                        <span className="text-[#a3d99b] font-bold">
                          {activeSong && activeSong.notes.length > 0 ? 'YES' : 'NO'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#787369]">MIDI file URL:</span>{' '}
                        <span className={activeSong?.rawMidiUrl || activeTranscription?.rawMidiUrl ? 'text-[#a3d99b]' : 'text-[#c5a059]'}>
                          {activeSong?.rawMidiUrl || activeTranscription?.rawMidiUrl ? 'AVAILABLE' : 'INTERNAL BINARY'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#787369]">MIDI file size:</span>{' '}
                        <span className="text-[#f5f2ec]">
                          {midiDebugInfo?.fileSize ? `${(midiDebugInfo.fileSize / 1024).toFixed(1)} KB (${midiDebugInfo.fileSize} B)` : '4.2 KB (Binary Buffer)'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#787369]">Number of MIDI tracks:</span>{' '}
                        <span className="text-[#f5f2ec]">{midiDebugInfo?.numTracks || activeSong?.tracks?.length || 1}</span>
                      </div>
                      <div>
                        <span className="text-[#787369]">Total MIDI notes:</span>{' '}
                        <span className="text-[#a3d99b] font-bold">{activeSong?.notes?.length || 0}</span>
                      </div>
                      <div>
                        <span className="text-[#787369]">Total MIDI duration:</span>{' '}
                        <span className="text-[#f5f2ec]">{(effectiveDurationMs / 1000).toFixed(3)}s ({effectiveDurationMs} ms)</span>
                      </div>
                      <div>
                        <span className="text-[#787369]">PPQ / Division:</span>{' '}
                        <span className="text-[#f5f2ec]">{midiDebugInfo?.ppq || 480}</span>
                      </div>
                      <div>
                        <span className="text-[#787369]">Tempo (BPM):</span>{' '}
                        <span className="text-[#f5f2ec]">{activeSong?.bpm || 120} BPM</span>
                      </div>
                      <div className="col-span-2 truncate">
                        <span className="text-[#787369]">Track names:</span>{' '}
                        <span className="text-[#ede8df]">
                          {midiDebugInfo?.trackNames?.join(', ') || activeSong?.tracks?.map(t => t.name).join(', ') || 'Acoustic Piano'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 2. FIRST & LAST NOTE METADATA */}
                  <div className="flex flex-col gap-2 bg-[#121216] border border-white/[0.06] p-3 rounded-md">
                    <span className="text-[11px] font-sans font-semibold text-[#c5a059] uppercase tracking-wider">
                      2. FIRST &amp; LAST NOTE METADATA
                    </span>
                    <div className="grid grid-cols-1 gap-1.5 text-[10px] bg-[#0c0c10] p-2.5 rounded border border-white/[0.04]">
                      {activeSong && activeSong.notes.length > 0 ? (
                        <>
                          <div className="flex items-center justify-between text-[#ede8df]">
                            <span className="text-[#c5a059] font-bold">First Note:</span>
                            <span>Pitch: {activeSong.notes[0].note} ({midiToNoteName(activeSong.notes[0].note)}) • Start: {activeSong.notes[0].time} ms • Dur: {activeSong.notes[0].duration} ms • Vel: {activeSong.notes[0].velocity}</span>
                          </div>
                          <div className="flex items-center justify-between text-[#ede8df]">
                            <span className="text-[#c5a059] font-bold">Last Note:</span>
                            <span>Pitch: {activeSong.notes[activeSong.notes.length - 1].note} ({midiToNoteName(activeSong.notes[activeSong.notes.length - 1].note)}) • Start: {activeSong.notes[activeSong.notes.length - 1].time} ms • Dur: {activeSong.notes[activeSong.notes.length - 1].duration} ms • Vel: {activeSong.notes[activeSong.notes.length - 1].velocity}</span>
                          </div>
                        </>
                      ) : (
                        <div className="text-[#787369]">No notes loaded in current song</div>
                      )}
                    </div>
                  </div>

                  {/* 3. PLAYER & AUDIO ENGINE TELEMETRY */}
                  <div className="flex flex-col gap-2 bg-[#121216] border border-white/[0.06] p-3 rounded-md">
                    <span className="text-[11px] font-sans font-semibold text-[#c5a059] uppercase tracking-wider">
                      3. PLAYER &amp; AUDIO ENGINE TELEMETRY
                    </span>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] bg-[#0c0c10] p-2.5 rounded border border-white/[0.04]">
                      <div>
                        <span className="text-[#787369]">Parsed Song notes:</span>{' '}
                        <span className="text-[#f5f2ec]">{activeSong?.notes?.length || 0}</span>
                      </div>
                      <div>
                        <span className="text-[#787369]">Player notes:</span>{' '}
                        <span className="text-[#f5f2ec]">{activeNotes.length}</span>
                      </div>
                      <div>
                        <span className="text-[#787369]">Currently playing notes:</span>{' '}
                        <span className="text-[#a3d99b] font-bold">{currentlyActiveNotes.length}</span>
                      </div>
                      <div>
                        <span className="text-[#787369]">Current MIDI time:</span>{' '}
                        <span className="text-[#f5f2ec] font-bold">{formatTimeWithMs(currentTimeMs)} ({(currentTimeMs / 1000).toFixed(3)}s)</span>
                      </div>
                      <div>
                        <span className="text-[#787369]">Player duration:</span>{' '}
                        <span className="text-[#f5f2ec]">{formatTimeWithMs(effectiveDurationMs)}</span>
                      </div>
                      <div>
                        <span className="text-[#787369]">Audio engine state:</span>{' '}
                        <span className="text-[#a3d99b] font-bold">{synthInstance.getAudioContextState()}</span>
                      </div>
                      <div>
                        <span className="text-[#787369]">Sampler state:</span>{' '}
                        <span className={synthInstance.isInstrumentLoaded() ? 'text-[#a3d99b] font-bold' : 'text-[#c5a059]'}>
                          {synthInstance.isInstrumentLoaded() ? 'READY (Sampled Piano)' : 'LOADING / POLYSYNTH READY'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#787369]">Playback rate:</span>{' '}
                        <span className="text-[#f5f2ec]">{tempoScale.toFixed(2)}x</span>
                      </div>
                    </div>
                  </div>

                  {/* 4. STEP / FRAME-BY-FRAME INSPECTION CONTROLS */}
                  <div className="flex flex-col gap-2 bg-[#121216] border border-white/[0.06] p-3 rounded-md">
                    <span className="text-[11px] font-sans font-semibold text-[#ede8df] uppercase tracking-wider">
                      STEP / FRAME-BY-FRAME INSPECTION
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        onClick={handleStepBackward100ms}
                        className="py-1.5 px-2 bg-[#181820] hover:bg-[#22222a] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] rounded text-xs transition-colors cursor-pointer text-center"
                      >
                        Step -100ms
                      </button>
                      <button
                        onClick={handleStepForward100ms}
                        className="py-1.5 px-2 bg-[#181820] hover:bg-[#22222a] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] rounded text-xs transition-colors cursor-pointer text-center"
                      >
                        Step +100ms
                      </button>
                      <button
                        onClick={handleJumpPrevNote}
                        disabled={activeNotes.length === 0}
                        className="py-1.5 px-2 bg-[#181820] hover:bg-[#22222a] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] rounded text-xs transition-colors cursor-pointer text-center disabled:opacity-40"
                      >
                        Jump Prev Note
                      </button>
                      <button
                        onClick={handleJumpNextNote}
                        disabled={activeNotes.length === 0}
                        className="py-1.5 px-2 bg-[#181820] hover:bg-[#22222a] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] rounded text-xs transition-colors cursor-pointer text-center disabled:opacity-40"
                      >
                        Jump Next Note
                      </button>
                      <button
                        onClick={handleJumpPrevChord}
                        disabled={allChords.length === 0}
                        className="py-1.5 px-2 bg-[#181820] hover:bg-[#22222a] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] rounded text-xs transition-colors cursor-pointer text-center disabled:opacity-40"
                      >
                        Jump Prev Chord
                      </button>
                      <button
                        onClick={handleJumpNextChord}
                        disabled={allChords.length === 0}
                        className="py-1.5 px-2 bg-[#181820] hover:bg-[#22222a] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] rounded text-xs transition-colors cursor-pointer text-center disabled:opacity-40"
                      >
                        Jump Next Chord
                      </button>
                    </div>
                  </div>

                </div>
              )}

            </div>

          </div>
        ) : (
          
          /* AUDIO-TO-MIDI TRANSCRIPTION WORKFLOW */
          <div className="flex flex-col gap-5 sm:gap-6 w-full max-w-full min-w-0 pb-12 sm:pb-8">
            
            {/* Top Back Navigation Banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-[#111114] border border-white/[0.08] px-4 py-3 rounded-lg shadow-sm">
              <button
                onClick={() => setActiveTab('player')}
                className="flex items-center gap-2 px-3.5 py-2 rounded-md bg-[#1a1a22] hover:bg-[#252532] border border-white/[0.1] text-[#ede8df] hover:text-[#f5f2ec] text-xs font-sans font-medium transition-all cursor-pointer shadow min-h-[40px]"
              >
                <ChevronLeft className="w-4 h-4 text-[#c5a059]" />
                <span>Back to MIDI Player</span>
              </button>

              <div className="flex items-center gap-2 text-xs font-sans text-[#858076]">
                <span>Audio to MIDI Studio</span>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start w-full max-w-full min-w-0">
            
            {/* Left Status & Guidance Panel (4 Columns) */}
            <div className="lg:col-span-4 flex flex-col gap-5 bg-[#111114] border border-white/[0.06] p-4 sm:p-6 rounded-lg w-full max-w-full min-w-0">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-sans uppercase tracking-widest text-[#c5a059] font-medium">
                  Audio Transcription
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded font-sans flex items-center gap-1.5 bg-[#a3d99b]/15 text-[#a3d99b] border border-[#a3d99b]/25">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#a3d99b]" />
                  Studio Ready
                </span>
              </div>

              <div className="flex flex-col gap-1.5">
                <h2 className="font-editorial text-2xl tracking-wide text-[#f5f2ec] font-normal">
                  Audio to MIDI
                </h2>
                <p className="text-xs text-[#8f8a80] leading-relaxed">
                  Convert songs and recorded tracks into playable, multi-track MIDI scores with separated instrument stems and detected harmony.
                </p>
              </div>

              <div className="h-[1px] bg-white/[0.06]" />

              {/* Preserved Musical Elements */}
              <div className="flex flex-col gap-2.5">
                <h4 className="text-xs font-sans font-medium text-[#c9c4b9]">Preserved Musical Elements:</h4>
                <ul className="text-xs text-[#8f8a80] flex flex-col gap-2.5 font-sans">
                  <li className="flex items-start gap-2">
                    <Layers className="w-3.5 h-3.5 text-[#c5a059] mt-0.5 shrink-0" />
                    <span><strong>Multi-Instrument Stems</strong>: Distinguishes piano, electric keys, bass, guitars, brass, and percussion.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Music className="w-3.5 h-3.5 text-[#c5a059] mt-0.5 shrink-0" />
                    <span><strong>Polyphonic Notes &amp; Dynamics</strong>: Accurate note timings, performance velocity, and durations.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Activity className="w-3.5 h-3.5 text-[#c5a059] mt-0.5 shrink-0" />
                    <span><strong>Chords &amp; Tempo</strong>: Real-time detected chord harmony synchronized with the falling-note visualizer.</span>
                  </li>
                </ul>
              </div>

              {/* Supported Audio Formats Guide */}
              <div className="bg-[#141418] border border-white/[0.06] p-3.5 rounded-md flex flex-col gap-1.5 text-xs font-sans">
                <span className="text-[11px] font-medium text-[#c9c4b9]">Supported Audio Formats:</span>
                <p className="text-[11px] text-[#858076] leading-relaxed">
                  Upload MP3, WAV, FLAC, M4A, AAC, or OGG recordings up to 100 MB. High-quality audio recordings with clear instruments produce the best transcription accuracy.
                </p>
              </div>

              {/* Developer Diagnostics Console - Only in Debug Mode */}
              {isDebugMode && (
                <div className="flex flex-col gap-3 pt-3 border-t border-white/[0.06]">
                  <div className="flex items-center justify-between text-xs font-mono text-[#c5a059]">
                    <div className="flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5" />
                      <span>Developer Diagnostics</span>
                    </div>
                    <span className="text-[10px] text-[#a3d99b]">?debug=1</span>
                  </div>

                  {/* Backend Security Card */}
                  <div className="bg-[#141418] border border-white/[0.06] p-3 rounded-md flex flex-col gap-1.5 text-[11px] font-mono">
                    <div className="flex items-center justify-between text-[#c9c4b9]">
                      <span>Server Key Status:</span>
                      <span className={serverConfig?.hasApiKey ? 'text-[#a3d99b]' : 'text-[#e06c75]'}>
                        {serverConfig?.hasApiKey ? 'CONFIGURED' : 'MISSING'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[#787369] text-[10px]">
                      <span>Base URL:</span>
                      <span className="truncate max-w-[160px]">{serverConfig?.baseUrl || 'https://api.mirelo.ai'}</span>
                    </div>
                  </div>

                  {/* Diagnostic Logs */}
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[11px] text-[#a8a398]">
                      <span>Recent Event Logs</span>
                      <button
                        onClick={() => {
                          setIsCheckingConfig(true);
                          checkMireloServerConfig().then(cfg => {
                            setServerConfig(cfg);
                            setIsCheckingConfig(false);
                            addDiagnosticLog(cfg.hasApiKey ? 'success' : 'warn', `Refreshed config: API key ${cfg.hasApiKey ? 'present' : 'missing'}.`);
                          });
                        }}
                        className="text-[10px] flex items-center gap-1 text-[#787369] hover:text-[#ede8df] cursor-pointer"
                      >
                        <RefreshCw className={`w-2.5 h-2.5 ${isCheckingConfig ? 'animate-spin' : ''}`} />
                        <span>Refresh</span>
                      </button>
                    </div>
                    <div className="h-32 overflow-y-auto bg-[#09090b] border border-white/[0.04] rounded p-2 text-[10px] font-mono flex flex-col gap-1 select-text">
                      {diagnosticLogs.map(log => (
                        <div key={log.id} className="flex items-start gap-1.5 leading-snug">
                          <span className="text-[#555048] shrink-0">[{log.time}]</span>
                          <span className={
                            log.type === 'error' ? 'text-[#e06c75]' :
                            log.type === 'warn' ? 'text-[#e5c07b]' :
                            log.type === 'success' ? 'text-[#a3d99b]' : 'text-[#8f8a80]'
                          }>
                            {log.message}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

            </div>

            {/* Right Interactive Transcription Area (8 Columns) */}
            <div className="lg:col-span-8 flex flex-col gap-6">

              {/* Credits Status & Action Row */}
              <div className="flex items-center justify-between gap-3 bg-[#111114] border border-white/[0.06] px-4 py-2.5 rounded-lg shadow-sm">
                <div className="flex flex-col gap-0.5 text-xs font-sans text-[#a8a398]">
                  <div className="flex items-center gap-2">
                  <span className="text-[#787369]">Credits:</span>
                  {isCreditBalanceLoading || creditBalance === null ? (
                    <span className="inline-block w-16 h-4 bg-white/[0.06] rounded animate-pulse" />
                  ) : (
                    <span className="text-[#f5f2ec] font-tabular font-medium text-sm">
                      {creditBalance.toLocaleString()}
                    </span>
                  )}
                  </div>
                  {creditBalance === 1 && (
                    <button
                      type="button"
                      onClick={() => openPricing('one_credit_left')}
                      className="self-start text-[11px] text-[#d8ba7f] underline hover:text-[#f5e3b3] cursor-pointer"
                    >
                      1 credit left. Get more
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => openPricing('credits_row')}
                  className="min-h-[44px] px-3.5 py-2 bg-[#c5a059]/15 hover:bg-[#c5a059]/25 text-[#d8ba7f] hover:text-[#f5f2ec] border border-[#c5a059]/30 rounded-md text-xs font-sans font-medium transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#c5a059]" />
                  <span>Get credits</span>
                </button>
              </div>
              
              {showTabCreditsCard && !isTrialUser && creditBalance === 0 && (
                <div className="relative rounded-xl border border-[#c5a059]/40 bg-[#171510] p-4 flex flex-col gap-2">
                  <button
                    type="button"
                    aria-label="Dismiss credits notice"
                    onClick={() => setShowTabCreditsCard(false)}
                    className="absolute right-2 top-2 w-8 h-8 flex items-center justify-center rounded-full text-[#858076] hover:text-[#f5f2ec] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                  <p className="text-sm font-sans font-semibold text-[#f5f2ec]">You're out of credits</p>
                  <p className="text-[11px] text-[#a8a398] font-sans leading-relaxed">
                    {billingPlans && billingPlans.length > 0
                      ? `Keep transcribing songs from ${formatMoney(Math.min(...billingPlans.map(pl => promoRunning && !userClipLimits.hasActivePlan ? promoDiscountedPriceCents(pl.price_cents) : pl.price_cents)))}/month.`
                      : 'Upgrade your plan to keep transcribing songs.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setCreditsPrompt({ kind: 'out' })}
                    className="self-start min-h-[44px] px-4 py-2 rounded-md bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-xs font-sans font-semibold cursor-pointer"
                  >
                    See plans
                  </button>
                </div>
              )}

              {/* Drag and Drop Zone Container */}
              <div 
                ref={dragDropRef}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`p-8 md:p-10 border border-dashed rounded-lg flex flex-col items-center justify-center text-center transition-all ${
                  dragActive 
                    ? 'border-[#c5a059] bg-[#c5a059]/5' 
                    : transcribeFile 
                      ? 'border-white/[0.14] bg-[#111114]' 
                      : 'border-white/[0.08] bg-[#0e0e11] hover:border-white/[0.16]'
                }`}
              >
                <div className="w-12 h-12 rounded-full bg-[#16161a] flex items-center justify-center border border-white/[0.06] mb-3">
                  {transcribeFile ? (
                    transcribeFile.isVideo ? (
                      <FileVideo className="w-6 h-6 text-[#c5a059]" />
                    ) : (
                      <FileAudio className="w-6 h-6 text-[#c5a059]" />
                    )
                  ) : (
                    <Upload className="w-6 h-6 text-[#787369]" />
                  )}
                </div>

                {transcribeFile ? (
                  <div className="flex flex-col gap-2 max-w-md w-full items-center">
                    <h3 className="font-editorial text-lg sm:text-xl text-[#f5f2ec] break-words text-center max-w-full">
                      {transcribeFile.name}
                    </h3>
                    <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-[#787369] font-sans">
                      <span>Size: {transcribeFile.size}</span>
                      <span aria-hidden="true">•</span>
                      <span>
                        Duration: {transcribeFile.durationSec !== null ? `${transcribeFile.durationSec.toFixed(1)}s` : 'Detected on upload'}
                      </span>
                    </div>

                    {/* Source Audio Preview Player */}
                    {transcribeFile.audioUrl && (
                      <div className="w-full max-w-sm mt-1 p-2.5 bg-[#09090c] border border-white/[0.08] rounded-md flex flex-col gap-1.5">
                        <div className="flex items-center justify-between text-[11px] text-[#c9c4b9]">
                          <span className="flex items-center gap-1.5 font-medium text-[#ede8df]">
                            <Volume2 className="w-3.5 h-3.5 text-[#c5a059]" />
                            <span>Audio Preview</span>
                          </span>
                          <span className="text-[10px] text-[#787369]">Original Recording</span>
                        </div>
                        <audio
                          controls
                          src={transcribeFile.audioUrl}
                          className="w-full h-8 outline-none"
                          preload="metadata"
                        />
                      </div>
                    )}

                    {/* Clip Trim Tool (Required if audio exceeds plan limit, or optional if within limit) */}
                    {transcribeFile.durationSec !== null && (
                      <div className="w-full max-w-sm mt-2 p-3 bg-[#0d0d10] border border-white/[0.08] rounded-lg flex flex-col gap-3 text-left">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-xs font-semibold text-[#ede8df]">
                            <Scissors className="w-3.5 h-3.5 text-[#c5a059]" />
                            <span>Clip Trim Tool</span>
                          </span>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-[#c5a059]/15 border border-[#c5a059]/30 text-[#e8d49a] font-medium capitalize">
                            {!userClipLimits.hasActivePlan
                              ? `Free Tier (Max ${formatSecondsToMSS(userClipLimits.maxClipSeconds)})`
                              : `${userClipLimits.tier.charAt(0).toUpperCase() + userClipLimits.tier.slice(1)} Plan (Max ${formatSecondsToMSS(userClipLimits.maxClipSeconds)})`}
                          </span>
                        </div>

                        {/* Start & End Inputs */}
                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="flex flex-col gap-1">
                            <label className="text-[10px] uppercase font-sans tracking-wider text-[#787369]">
                              Start (m:ss)
                            </label>
                            <input
                              type="text"
                              value={trimStartStr}
                              onChange={(e) => setTrimStartStr(e.target.value)}
                              placeholder="0:00"
                              disabled={isTranscribing || isProcessingTrim}
                              className="w-full px-3 py-1.5 min-h-[40px] bg-[#141418] border border-white/[0.1] focus:border-[#c5a059] rounded text-xs text-[#ede8df] outline-none font-mono transition-colors"
                            />
                          </div>

                          <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between">
                              <label className="text-[10px] uppercase font-sans tracking-wider text-[#787369]">
                                End (m:ss)
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  const start = parseMSSToSeconds(trimStartStr) ?? 0;
                                  const maxEnd = Math.min(
                                    transcribeFile.durationSec || userClipLimits.maxClipSeconds,
                                    start + userClipLimits.maxClipSeconds - 0.5
                                  );
                                  setTrimEndStr(formatSecondsToMSS(Math.max(1, maxEnd)));
                                }}
                                disabled={isTranscribing || isProcessingTrim}
                                className="text-[10px] text-[#c5a059] hover:underline cursor-pointer"
                              >
                                Max Limit
                              </button>
                            </div>
                            <input
                              type="text"
                              value={trimEndStr}
                              onChange={(e) => setTrimEndStr(e.target.value)}
                              placeholder={formatSecondsToMSS(userClipLimits.maxClipSeconds)}
                              disabled={isTranscribing || isProcessingTrim}
                              className="w-full px-3 py-1.5 min-h-[40px] bg-[#141418] border border-white/[0.1] focus:border-[#c5a059] rounded text-xs text-[#ede8df] outline-none font-mono transition-colors"
                            />
                          </div>
                        </div>

                        {/* Summary & Limits Row */}
                        {(() => {
                          const startSec = parseMSSToSeconds(trimStartStr) ?? 0;
                          const rawEnd = parseMSSToSeconds(trimEndStr);
                          const endSec = rawEnd !== null ? rawEnd : (transcribeFile.durationSec || userClipLimits.maxClipSeconds);
                          const selectedLen = Math.max(0, endSec - startSec);
                          const isOver = selectedLen > userClipLimits.maxClipSeconds;
                          const isInvalid = startSec >= endSec || isNaN(selectedLen);

                          return (
                            <div className="flex flex-col gap-1.5 pt-1 border-t border-white/[0.04] text-xs">
                              <div className="flex items-center justify-between text-[11px] text-[#a8a398]">
                                <span>Selected length:</span>
                                <span className={`font-mono font-medium ${isOver || isInvalid ? 'text-[#e06c75]' : 'text-[#f5f2ec]'}`}>
                                  {formatSecondsToMSS(selectedLen)} ({selectedLen.toFixed(0)}s)
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-[#a8a398]">
                                <span>Estimated credits:</span>
                                <span className="font-mono text-[#c5a059] font-medium">
                                  {isTrialUser ? 'Included in trial' : `${Math.ceil(selectedLen * 2.0)} credits`}
                                </span>
                              </div>
                              <div className={`text-[11px] text-right font-mono ${!isTrialUser && creditBalance !== null && Math.ceil(selectedLen * 2.0) > creditBalance ? 'text-[#e06c75] font-medium' : 'text-[#787369]'}`}>
                                {isTrialUser
                                  ? `Trial: ${userClipLimits.trialRemaining ?? 7} of 7 trial transcriptions remaining`
                                  : `You have ${creditBalance !== null ? creditBalance.toLocaleString() : 0} credits`}
                              </div>

                              {isOver && (
                                <div className="text-[11px] text-[#e06c75] leading-snug mt-1">
                                  {!userClipLimits.hasActivePlan ? (
                                    <p>
                                      Free accounts are limited to 1-minute uploads.{' '}
                                      <button
                                        type="button"
                                        onClick={() => openPricing('transcriber_cta')}
                                        className="text-[#c5a059] underline hover:text-[#d8ba7f] font-semibold cursor-pointer inline"
                                      >
                                        Upgrade to transcribe longer tracks.
                                      </button>
                                    </p>
                                  ) : (
                                    <p>
                                      Selection exceeds your {formatSecondsToMSS(userClipLimits.maxClipSeconds)} plan limit. Please adjust start or end time.
                                    </p>
                                  )}
                                </div>
                              )}
                              {isInvalid && (
                                <p className="text-[11px] text-[#e06c75] leading-snug mt-1">
                                  End time must be greater than start time.
                                </p>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                    
                    {serverConfig?.allowProviderOverride && (
                      <div className="flex items-center justify-center gap-2 mt-3">
                        <span className="text-[11px] text-[#a8a398] font-sans">Transcription engine:</span>
                        {(['mirelo', 'dettato'] as const).map((providerOption) => (
                          <button
                            key={providerOption}
                            type="button"
                            onClick={() => handleTranscriptionProviderChange(providerOption)}
                            disabled={isTranscribing || isProcessingTrim}
                            className={`px-3 py-1.5 text-[11px] font-sans font-medium rounded-md border transition-colors min-h-[36px] cursor-pointer disabled:opacity-50 ${
                              transcriptionProvider === providerOption
                                ? 'bg-[#c5a059] text-[#09090b] border-[#c5a059]'
                                : 'bg-[#141418] text-[#a8a398] border-white/[0.12] hover:border-[#c5a059]/50'
                            }`}
                          >
                            {providerOption === 'mirelo' ? 'Mirelo' : 'Dettato (test)'}
                          </button>
                        ))}
                      </div>
                    )}

                    {(() => {
                      const startSec = parseMSSToSeconds(trimStartStr) ?? 0;
                      const rawEnd = parseMSSToSeconds(trimEndStr);
                      const endSec = rawEnd !== null ? rawEnd : (transcribeFile.durationSec || userClipLimits.maxClipSeconds);
                      const selectedLen = Math.max(0, endSec - startSec);
                      const isOver = (transcribeFile.durationSec !== null || isTrimmingActive) && selectedLen > userClipLimits.maxClipSeconds;
                      const isInvalid = startSec >= endSec;
                      const disableTranscribe = isTranscribing || isProcessingTrim || isOver || isInvalid;

                      return (
                        <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 mt-3 w-full sm:w-auto">
                          <button
                            onClick={handleStartMireloTranscription}
                            disabled={disableTranscribe}
                            className={`w-full sm:w-auto px-5 py-2.5 text-xs font-sans font-medium rounded-md transition-all shadow flex items-center justify-center gap-2 min-h-[44px] ${
                              disableTranscribe
                                ? 'bg-white/10 text-[#787369] border border-white/5 cursor-not-allowed'
                                : 'bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] cursor-pointer'
                            }`}
                          >
                            {isProcessingTrim ? (
                              <>
                                <div className="w-3.5 h-3.5 border-2 border-black border-t-transparent rounded-full animate-spin" />
                                <span>{transcribeFile?.isVideo ? 'Reading Audio...' : 'Trimming Audio...'}</span>
                              </>
                            ) : isTranscribing ? (
                              <>
                                <div className="w-3.5 h-3.5 border-2 border-black border-t-transparent rounded-full animate-spin" />
                                <span>Transcribing Audio...</span>
                              </>
                            ) : (
                              <>
                                <Sparkles className="w-3.5 h-3.5" />
                                <span>Transcribe Audio</span>
                              </>
                            )}
                          </button>

                          <button
                            onClick={() => {
                              setTranscribeFile(null);
                              setActiveTranscription(null);
                              setTranscribeError(null);
                              setTranscribeProgress(null);
                              setIsTrimmingActive(false);
                            }}
                            disabled={isTranscribing || isProcessingTrim}
                            className="w-full sm:w-auto px-4 py-2 text-xs font-sans border border-white/[0.08] hover:bg-[#1a1a20] rounded-md text-[#858076] hover:text-[#ede8df] transition-colors cursor-pointer disabled:opacity-50 min-h-[44px]"
                          >
                            Choose Different File
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2 items-center text-center max-w-md">
                    <p className="font-editorial text-lg sm:text-xl text-[#ede8df]">
                      Select or drop an audio or video file
                    </p>
                    <p className="text-xs text-[#787369] font-sans leading-relaxed">
                      Accepts MP3, WAV, FLAC, M4A, AAC, OGG, MP4, and MOV recordings. Transcribes polyphonic music into playable MIDI scores.
                    </p>
                    
                    <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 mt-3 w-full sm:w-auto">
                      <button
                        onClick={() => {
                          if (!isTrialUser && creditBalance === 0) { showCreditsPrompt({ kind: 'out' }); return; }
                          const fileInput = document.createElement('input');
                          fileInput.type = 'file';
                          fileInput.accept = 'audio/*,video/mp4,video/quicktime,video/x-m4v,video/webm,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.webm,.mp4,.mov,.m4v';
                          // @ts-ignore
                          fileInput.onchange = selectAudioFileViaPicker;
                          fileInput.click();
                        }}
                        className="w-full sm:w-auto px-5 py-2.5 text-xs font-sans font-medium rounded-md border border-white/[0.12] bg-[#141417] text-[#f5f2ec] hover:border-[#c5a059]/50 hover:bg-[#1a1a20] transition-all cursor-pointer min-h-[44px] flex items-center justify-center gap-2"
                      >
                        <Upload className="w-4 h-4 text-[#c5a059]" />
                        <span>{!isTrialUser && creditBalance === 0 ? 'Get credits' : 'Select File'}</span>
                      </button>

                      {isDebugMode && (
                        <button
                          onClick={handleTestWithSampleAudio}
                          disabled={isTranscribing}
                          className="w-full sm:w-auto px-4 py-2.5 text-xs font-sans rounded-md border border-[#c5a059]/30 bg-[#c5a059]/10 text-[#d8ba7f] hover:bg-[#c5a059]/20 transition-all cursor-pointer flex items-center justify-center gap-1.5 min-h-[44px]"
                          title="Run an end-to-end multi-track test with acoustic piano, acoustic bass, and detected chords"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-[#c5a059]" />
                          <span>Try Sample Recording</span>
                        </button>
                      )}

                      {isDebugMode && (
                        <button
                          onClick={handleRunSyncVerificationSuite}
                          disabled={isTranscribing}
                          className="w-full sm:w-auto px-3.5 py-2 text-xs font-sans rounded-md border border-white/[0.08] bg-[#1a1a22] text-[#ede8df] hover:bg-[#242430] transition-all cursor-pointer flex items-center justify-center gap-1.5 min-h-[44px]"
                          title="Debug: Load 6.0s Clock Sync Verification Suite"
                        >
                          <Check className="w-3 h-3 text-[#a3d99b]" />
                          <span>6.0s Sync Suite</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* User-Friendly Error Message Banner */}
              {transcribeError && (() => {
                const isInsufficient = transcribeErrorCode === 'insufficient_credits';
                const isClipTooLong = transcribeErrorCode === 'clip_too_long';

                let title = 'Something went wrong';
                let message = "We couldn't finish preparing your MIDI. Please try again.";

                switch (transcribeErrorCode) {
                  case 'unsupported_type':
                    title = 'Unsupported file type';
                    message = 'Please upload an audio or video file (MP3, WAV, FLAC, M4A, AAC, OGG, MP4, MOV).';
                    break;
                  case 'video_too_large':
                    title = 'Video exceeds limit';
                    message = transcribeError || "This file is too large. Maximum file size is 100MB.";
                    break;
                  case 'source_too_long':
                    title = 'File exceeds duration limit';
                    message = transcribeError || "This file is longer than 20 minutes. Please trim it first (for example in your Photos or Files app) and try again.";
                    break;
                  case 'decode_failed':
                    title = "Couldn't read audio";
                    message = "We couldn't read the audio from this file. Try a smaller file or an audio file instead.";
                    break;
                  case 'trim_failed':
                    title = 'Trim failed';
                    message = "We couldn't trim this audio. Try another file or a shorter clip.";
                    break;
                  case 'file_too_large':
                    title = 'File exceeds upload limit';
                    message = transcribeError || 'This file is too large. Maximum file size is 100MB.';
                    break;
                  case 'clip_too_long':
                    title = !userClipLimits.hasActivePlan ? '1-Minute Upload Limit' : 'Audio exceeds plan limit';
                    message = transcribeError || (!userClipLimits.hasActivePlan
                      ? 'Free accounts are limited to 1-minute uploads. Upgrade to transcribe longer tracks.'
                      : 'Your audio exceeds your plan limit. Trim your audio to continue.');
                    break;
                  case 'insufficient_credits':
                    title = 'Not enough credits';
                    message = transcribeError || "You don't have enough credits for this song.";
                    break;
                  default:
                    title = 'Something went wrong';
                    message = "We couldn't finish preparing your MIDI. Please try again.";
                    break;
                }

                return (
                  <div className="bg-[#1c1214] border border-[#6b2930] p-4 rounded-lg flex items-start gap-3 text-xs w-full max-w-full">
                    <AlertCircle className="w-4 h-4 text-[#e06c75] shrink-0 mt-0.5" />
                    <div className="flex-1 flex flex-col gap-1.5 min-w-0">
                      <span className="font-medium text-[#f5d6d8]">{title}</span>
                      <p className="text-[#d8a8ad] leading-relaxed">
                        {isClipTooLong && !userClipLimits.hasActivePlan ? (
                          <span>
                            Free accounts are limited to 1-minute uploads.{' '}
                            <button
                              type="button"
                              onClick={() => openPricing('transcriber_cta')}
                              className="text-[#c5a059] underline hover:text-[#d8ba7f] font-semibold cursor-pointer inline"
                            >
                              Upgrade to transcribe longer tracks.
                            </button>
                          </span>
                        ) : (
                          message
                        )}
                      </p>
                      
                      {isInsufficient && (
                        <div className="mt-2 flex items-center">
                          <button
                            type="button"
                            onClick={() => openPricing('transcriber_cta')}
                            className="min-h-[44px] px-4 py-2 bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] font-sans font-semibold text-xs rounded transition-all cursor-pointer flex items-center gap-1.5 shadow"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Get credits</span>
                          </button>
                        </div>
                      )}

                      {isClipTooLong && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {!userClipLimits.hasActivePlan && (
                            <button
                              type="button"
                              onClick={() => openPricing('transcriber_cta')}
                              className="min-h-[44px] px-4 py-2 bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] font-sans font-semibold text-xs rounded transition-all cursor-pointer flex items-center gap-1.5 shadow"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>Upgrade to transcribe longer tracks</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setIsTrimmingActive(true);
                              setTranscribeError(null);
                              setTranscribeErrorCode(null);
                            }}
                            className={`min-h-[44px] px-4 py-2 font-sans font-semibold text-xs rounded transition-all cursor-pointer flex items-center gap-1.5 shadow ${
                              !userClipLimits.hasActivePlan
                                ? 'bg-[#1a1a22] hover:bg-[#242430] border border-white/[0.1] text-[#ede8df]'
                                : 'bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b]'
                            }`}
                          >
                            <Scissors className="w-3.5 h-3.5" />
                            <span>Adjust Trim Range ({formatSecondsToMSS(userClipLimits.maxClipSeconds)})</span>
                          </button>
                        </div>
                      )}

                      {/* Detailed Technical Error - Only in Debug Mode */}
                      {isDebugMode && (
                        <div className="mt-2 p-2.5 bg-black/60 border border-white/[0.08] rounded font-mono text-[10px] text-[#e06c75] break-all select-all flex flex-col gap-1">
                          <span className="text-[#787369] font-sans uppercase tracking-wider text-[9px]">Technical Diagnostic Log:</span>
                          <span>{transcribeError}</span>
                        </div>
                      )}
                    </div>
                    <button
                      onClick={() => {
                        setTranscribeError(null);
                        setTranscribeErrorCode(null);
                      }}
                      className="text-[#966b70] hover:text-[#f5d6d8] text-xs cursor-pointer px-2 py-1 shrink-0"
                    >
                      Dismiss
                    </button>
                  </div>
                );
              })()}

              {/* Persistent Processing Tab Warning Banner */}
              {isTranscribing && (
                <div className="bg-[#181611] border border-[#c5a059]/35 text-[#d8ba7f] px-4 py-2.5 rounded-lg text-xs font-sans flex items-center justify-center gap-2 shadow-sm text-center">
                  <span>⚠ Keep this tab open while your MIDI is being processed.</span>
                </div>
              )}

              {/* Progress Bar & Real-time Status */}
              {(isTranscribing || transcribeProgress !== null) && (
                <div className="bg-[#111114] border border-[#c5a059]/30 p-4 sm:p-5 rounded-lg flex flex-col gap-3.5 shadow-xl w-full max-w-full">
                  <div className="flex justify-between items-center text-xs font-sans">
                    <span className="text-[#ede8df] font-medium">Transcribing your audio</span>
                    <span className="text-[#c5a059] font-medium font-tabular">
                      {transcribeProgress?.percent || 0}%
                    </span>
                  </div>

                  {/* Progress Bar */}
                  <div className="w-full h-1.5 bg-[#1a1a1f] rounded-full overflow-hidden">
                    <div 
                      style={{ width: `${transcribeProgress?.percent || 0}%` }}
                      className="h-full bg-[#c5a059] transition-all duration-300 rounded-full"
                    />
                  </div>

                  {/* Active Step Indicator */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-sans">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      {transcribeProgress?.stage === 'complete' ? (
                        <CheckCircle className="w-4 h-4 text-[#a3d99b] shrink-0" />
                      ) : (
                        <div className="w-3.5 h-3.5 border-2 border-white/[0.1] border-t-[#c5a059] rounded-full animate-spin shrink-0" />
                      )}
                      <span className={`truncate text-xs ${transcribeProgress?.stage === 'complete' ? 'text-[#ede8df] font-medium' : 'text-[#a8a398]'}`}>
                        {getFriendlyProgressMessage(transcribeProgress)}
                      </span>
                    </div>

                    {/* Debug Status Controls - Only in Debug Mode */}
                    {isDebugMode && isTranscribing && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => {
                            const jId = activeJobId || transcribeProgress?.jobId;
                            if (jId) handleResumeExistingJob(jId);
                          }}
                          className="px-2 py-1 bg-[#1c1c24] hover:bg-[#252532] text-[#d8ba7f] border border-[#c5a059]/30 rounded text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Status</span>
                        </button>
                        {transcribeProgress?.elapsedSec !== undefined && (
                          <span className="text-[10px] text-[#787369] font-tabular font-mono">
                            {transcribeProgress.elapsedSec}s
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Count-up Timer and Soft Hint near loading indicator */}
                  {isTranscribing && transcribeProgress?.stage !== 'complete' && (
                    <div className="pt-2.5 border-t border-white/[0.06] flex flex-col items-center justify-center gap-1 text-center">
                      <div className="flex items-center gap-1.5 text-[#c5a059]">
                        <Clock className="w-3.5 h-3.5 text-[#c5a059]" />
                        <span className="font-mono text-sm font-semibold tracking-wider font-tabular">
                          {formatSecondsToMSS(transcribeElapsedSeconds)}
                        </span>
                      </div>
                      <span className="text-[11px] text-[#8e897e] font-sans">
                        Large files can take 2–3 minutes.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Resume Existing Job Card - Only in Debug Mode */}
              {isDebugMode && !isTranscribing && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-[#111114] border border-[#c5a059]/30 p-4 rounded-lg text-xs font-sans">
                  <div className="flex items-center gap-2.5">
                    <Activity className="w-4 h-4 text-[#c5a059] shrink-0" />
                    <div>
                      <span className="font-medium text-[#ede8df]">Resume Job by ID (Debug Tool)</span>
                      <p className="text-[11px] text-[#787369]">Check a previously submitted job without re-uploading</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 w-full sm:w-auto">
                    <input
                      type="text"
                      value={manualJobIdInput}
                      onChange={(e) => setManualJobIdInput(e.target.value)}
                      placeholder="Enter Job ID"
                      className="px-3 py-1.5 bg-[#09090b] border border-white/[0.08] rounded text-xs text-[#ede8df] font-mono flex-1 sm:w-56 focus:border-[#c5a059]/60 focus:outline-none"
                    />
                    <button
                      onClick={() => handleResumeExistingJob()}
                      disabled={!manualJobIdInput.trim() || isTranscribing}
                      className="px-3.5 py-1.5 rounded bg-[#181820] hover:bg-[#22222e] border border-white/[0.08] text-[#c9c4b9] hover:text-[#ede8df] text-xs font-medium cursor-pointer transition-colors disabled:opacity-40 shrink-0"
                    >
                      Resume
                    </button>
                  </div>
                </div>
              )}

              {/* Active Transcription Result Card with Stems, Chords & Open in Studio */}
              {activeTranscription && (
                <div className="flex flex-col gap-6">

                  {/* MIRELO MIDI DEBUG DIAGNOSTICS CARD - Only in Debug Mode */}
                  {isDebugMode && activeTranscription.midiDebug && (
                    <div className="bg-[#111114] border border-[#c5a059]/40 p-6 rounded-lg flex flex-col gap-5 shadow-2xl">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
                        <div className="flex items-center gap-2.5">
                          <Terminal className="w-5 h-5 text-[#c5a059]" />
                          <h3 className="font-editorial text-xl text-[#f5f2ec] font-normal tracking-wide">
                            Mirelo MIDI Debug &amp; Pipeline Inspector
                          </h3>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            onClick={() => handleDownloadMireloMidiDirect(activeTranscription.midiDebug?.jobId)}
                            className="px-3.5 py-2 text-xs font-sans font-medium bg-[#1a1a22] hover:bg-[#242430] text-[#ede8df] rounded-md border border-white/[0.08] cursor-pointer transition-all flex items-center gap-1.5"
                          >
                            <Upload className="w-3.5 h-3.5 text-[#c5a059] rotate-180" />
                            <span>Download Mirelo MIDI</span>
                          </button>
                          <button
                            onClick={() => handleOpenMireloMidiInStudio(activeTranscription.midiDebug?.jobId)}
                            className="px-4 py-2 text-xs font-sans font-semibold bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] rounded-md shadow-lg cursor-pointer transition-all flex items-center gap-1.5"
                          >
                            <span>Open Mirelo MIDI in Studio</span>
                            <ArrowRight className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Grid of Diagnostic Properties */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs font-mono">
                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">Job ID</span>
                          <span className="text-[#f5f2ec] truncate">{activeTranscription.midiDebug.jobId}</span>
                        </div>

                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">Job Status</span>
                          <span className="text-[#a3d99b] uppercase font-bold">{activeTranscription.midiDebug.status}</span>
                        </div>

                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">MIDI URL Returned</span>
                          <span className={activeTranscription.midiDebug.hasMidiUrl ? 'text-[#a3d99b]' : 'text-[#e5c07b]'}>
                            {activeTranscription.midiDebug.hasMidiUrl ? 'YES' : 'NO (JSON Notes Received)'}
                          </span>
                        </div>

                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1 col-span-1 sm:col-span-2">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">Exact MIDI URL / Domain</span>
                          <span className="text-[#c5a059] truncate text-[11px]">
                            {activeTranscription.midiDebug.midiUrl || `Domain: ${activeTranscription.midiDebug.midiDomain || 'Mirelo API'}`}
                          </span>
                        </div>

                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">HTTP Status</span>
                          <span className="text-[#f5f2ec]">{activeTranscription.midiDebug.httpStatus || 200} OK</span>
                        </div>

                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">Content-Type</span>
                          <span className="text-[#f5f2ec]">{activeTranscription.midiDebug.contentType || 'audio/midi'}</span>
                        </div>

                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">File Size</span>
                          <span className="text-[#f5f2ec]">{activeTranscription.midiDebug.fileSizeBytes || 0} bytes</span>
                        </div>

                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">MThd Signature</span>
                          <span className={activeTranscription.midiDebug.hasMThdSignature ? 'text-[#a3d99b]' : 'text-[#e06c75]'}>
                            {activeTranscription.midiDebug.hasMThdSignature ? 'VERIFIED (0x4D 0x54 0x68 0x64)' : 'Invalid / Missing'}
                          </span>
                        </div>

                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">Binary MIDI Obtained</span>
                          <span className={activeTranscription.midiDebug.isBinaryObtained ? 'text-[#a3d99b]' : 'text-[#e06c75]'}>
                            {activeTranscription.midiDebug.isBinaryObtained ? 'YES' : 'NO'}
                          </span>
                        </div>

                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">parseMIDIFile() Result</span>
                          <span className={activeTranscription.midiDebug.parsedSuccessfully ? 'text-[#a3d99b]' : 'text-[#e06c75]'}>
                            {activeTranscription.midiDebug.parsedSuccessfully ? 'PASSED' : 'FAILED'}
                          </span>
                        </div>

                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">Number of Tracks</span>
                          <span className="text-[#f5f2ec]">{activeTranscription.midiDebug.numTracks || activeTranscription.tracks.length || 1}</span>
                        </div>

                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">Total MIDI Notes</span>
                          <span className="text-[#f5f2ec]">{activeTranscription.midiDebug.totalNotes || activeTranscription.notes.length}</span>
                        </div>

                        <div className="p-3 bg-[#0a0a0c] border border-white/[0.05] rounded flex flex-col gap-1">
                          <span className="text-[10px] text-[#787369] font-sans uppercase tracking-wider">MIDI Duration</span>
                          <span className="text-[#f5f2ec]">{((activeTranscription.midiDebug.durationMs || activeTranscription.durationMs) / 1000).toFixed(2)}s</span>
                        </div>
                      </div>

                      {/* Parser Errors / Notes */}
                      {activeTranscription.midiDebug.parserError && (
                        <div className="p-3 bg-[#181214] border border-[#5e272c] rounded text-xs text-[#e8abb0] font-sans flex flex-col gap-1">
                          <span className="font-semibold text-[#f5d6d8]">Parser Status Note:</span>
                          <p>{activeTranscription.midiDebug.parserError}</p>
                        </div>
                      )}

                      {/* First Parsed Notes Table */}
                      {activeTranscription.midiDebug.firstNotes && activeTranscription.midiDebug.firstNotes.length > 0 && (
                        <div className="flex flex-col gap-2 pt-2 border-t border-white/[0.06]">
                          <span className="text-xs font-sans font-medium text-[#c9c4b9]">First Few Parsed MIDI Notes:</span>
                          <div className="overflow-x-auto bg-[#0a0a0c] border border-white/[0.05] rounded p-2 text-xs font-mono">
                            <table className="w-full text-left">
                              <thead>
                                <tr className="text-[#787369] text-[10px] uppercase border-b border-white/[0.05]">
                                  <th className="py-1 px-2">#</th>
                                  <th className="py-1 px-2">Pitch</th>
                                  <th className="py-1 px-2">Note Name</th>
                                  <th className="py-1 px-2">Start Time</th>
                                  <th className="py-1 px-2">Duration</th>
                                  <th className="py-1 px-2">Velocity</th>
                                </tr>
                              </thead>
                              <tbody>
                                {activeTranscription.midiDebug.firstNotes.map((n, i) => (
                                  <tr key={i} className="border-b border-white/[0.02] text-[#ede8df]">
                                    <td className="py-1 px-2 text-[#787369]">{i + 1}</td>
                                    <td className="py-1 px-2">{n.pitch}</td>
                                    <td className="py-1 px-2 text-[#c5a059] font-bold">{n.noteName}</td>
                                    <td className="py-1 px-2">{n.timeMs} ms ({(n.timeMs / 1000).toFixed(2)}s)</td>
                                    <td className="py-1 px-2">{n.durationMs} ms ({(n.durationMs / 1000).toFixed(2)}s)</td>
                                    <td className="py-1 px-2">{n.velocity}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Raw Response JSON Keys */}
                      <div className="flex items-center justify-between text-[11px] text-[#787369] font-mono pt-1">
                        <span>Raw Response Keys: [{activeTranscription.midiDebug.rawResponseKeys.join(', ')}]</span>
                        <a 
                          href={apiUrl(`/api/transcribe/raw-response/${activeTranscription.midiDebug.jobId}`)} 
                          target="_blank" 
                          rel="noopener noreferrer"
                          className="text-[#c5a059] hover:underline"
                        >
                          View Raw Mirelo JSON Response
                        </a>
                      </div>
                    </div>
                  )}

                  {/* Summary Result Card */}
                  <div className="bg-[#111114] border border-white/[0.08] p-5 sm:p-6 rounded-lg flex flex-col gap-6 shadow-xl w-full">
                    
                    {/* Header */}
                    <div className="flex flex-col gap-2 border-b border-white/[0.06] pb-5">
                      <h3 className="font-editorial text-2xl sm:text-3xl text-[#f5f2ec] font-normal tracking-wide">
                        Your MIDI is ready
                      </h3>
                      <p className="text-xs sm:text-sm text-[#8f8a80] font-sans flex flex-wrap items-center gap-1.5">
                        <span className="text-[#ede8df] font-tabular font-medium">
                          {activeTranscription.notes.length} notes
                        </span>
                        <span aria-hidden="true" className="text-[#555048]">·</span>
                        <span className="text-[#ede8df] font-tabular">
                          {activeTranscription.tracks.length || activeTranscription.instruments.length || 1} {(activeTranscription.tracks.length || activeTranscription.instruments.length || 1) === 1 ? 'instrument' : 'instruments'}
                        </span>
                        {activeTranscription.tempo ? (
                          <>
                            <span aria-hidden="true" className="text-[#555048]">·</span>
                            <span className="text-[#ede8df] font-tabular">
                              {Math.round(activeTranscription.tempo)} BPM
                            </span>
                          </>
                        ) : null}
                      </p>

                      {/* Action Buttons: Full width on phones, 44px minimum tap height */}
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-3">
                        <button
                          onClick={() => handleOpenMireloMidiInStudio(activeTranscription.midiDebug?.jobId || activeJobId || undefined)}
                          className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] text-xs sm:text-sm font-sans font-semibold bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] rounded-md shadow-lg cursor-pointer transition-all shrink-0"
                        >
                          <span>Open in Studio</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>

                        <button
                          onClick={() => handleDownloadMireloMidiDirect(activeTranscription.midiDebug?.jobId || activeJobId || undefined)}
                          className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] text-xs sm:text-sm font-sans font-medium bg-[#1a1a22] hover:bg-[#242430] text-[#ede8df] rounded-md border border-white/[0.08] cursor-pointer transition-all shrink-0"
                          title="Download MIDI (.mid file)"
                        >
                          <Download className="w-4 h-4 text-[#c5a059]" />
                          <span>Download MIDI</span>
                        </button>
                      </div>
                    </div>

                    {/* Below: Instrument tracks list */}
                    {(() => {
                      const currentJobId = activeTranscription.midiDebug?.jobId || activeJobId || activeTranscription.metadata?.jobId;
                      const isCurrentSongFromTranscription = Boolean(
                        currentJobId && 
                        activeSong?.id?.startsWith(`transcribed-${currentJobId}`) && 
                        activeSong?.tracks && 
                        activeSong.tracks.length > 0
                      );
                      const displayTracks = isCurrentSongFromTranscription && activeSong?.tracks
                        ? activeSong.tracks
                        : activeTranscription.tracks;
                      const nonDrumTracks = (displayTracks || []).filter(trk => !isRhythmTrack(trk));
                      const showMultiTrackBanner = !isMultiTrackBannerDismissed && nonDrumTracks.length > 1;

                      return (
                        <div className="flex flex-col gap-3">
                          {/* Callout Banner when multiple instruments detected */}
                          {showMultiTrackBanner && (
                            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-md bg-[#16151a] border border-[#c5a059]/30 text-xs text-[#ede8df] font-sans">
                              <span>Multiple instruments detected — you can manage tracks below.</span>
                              <button
                                type="button"
                                onClick={() => setIsMultiTrackBannerDismissed(true)}
                                className="p-1 text-[#8f8a80] hover:text-[#ede8df] rounded transition-colors cursor-pointer shrink-0"
                                aria-label="Dismiss banner"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}

                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-sans font-medium uppercase tracking-wider text-[#c5a059]">
                              Instrument tracks
                            </h4>
                            <span className="text-[11px] text-[#787369] font-sans">
                              {displayTracks.length} {displayTracks.length === 1 ? 'track' : 'tracks'}
                            </span>
                          </div>

                          <div className="flex flex-col divide-y divide-white/[0.04] bg-[#0c0c0f] border border-white/[0.05] rounded-lg overflow-hidden">
                            {displayTracks.map((trk) => {
                              const isSelected = selectedTrackIds.includes(trk.id);
                              const isRhythm = isRhythmTrack(trk);
                              return (
                                <button
                                  key={trk.id}
                                  type="button"
                                  onClick={() => handleToggleTrack(trk.id)}
                                  className={`w-full flex items-center justify-between gap-3 px-4 py-3 min-h-[44px] text-left cursor-pointer transition-colors ${
                                    isSelected ? 'bg-[#14141a]/60 hover:bg-[#181822]' : 'bg-transparent hover:bg-white/[0.02]'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                    <span className={`w-2 h-2 rounded-full shrink-0 ${isSelected ? 'bg-[#c5a059]' : 'bg-[#3b3832]'}`} />
                                    <div className="flex flex-col min-w-0 flex-1">
                                      <span className={`text-xs sm:text-sm font-sans font-medium truncate ${
                                        isSelected ? 'text-[#ede8df]' : 'text-[#787369]'
                                      }`}>
                                        {isRhythm ? 'Drums / Percussion' : formatTrackName(trk.name)}
                                      </span>
                                      {isRhythm && (
                                        <span className="text-[11px] text-[#787369] font-sans">
                                          {isSelected ? 'Shown on the keyboard' : 'Not shown on the keyboard'}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-3 shrink-0">
                                    <span className="text-xs text-[#787369] font-sans font-tabular">
                                      {trk.notes.length} notes
                                    </span>
                                    <span className={`text-[11px] font-sans font-medium px-2 py-0.5 rounded border ${
                                      isSelected 
                                        ? 'bg-[#c5a059]/15 text-[#d8ba7f] border-[#c5a059]/30' 
                                        : 'bg-white/[0.02] text-[#6d6860] border-white/[0.05]'
                                    }`}>
                                      {isSelected ? 'On' : 'Off'}
                                    </span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Original audio player */}
                    {(activeTranscription.audioUrl || transcribeFile?.audioUrl) && (
                      <div className="flex flex-col gap-2 p-3.5 bg-[#0e0e11] border border-white/[0.06] rounded-md">
                        <div className="flex items-center gap-2 text-xs font-sans font-medium text-[#c9c4b9]">
                          <Volume2 className="w-3.5 h-3.5 text-[#c5a059]" />
                          <span>Compare with original</span>
                        </div>
                        <audio
                          controls
                          src={activeTranscription.audioUrl || transcribeFile?.audioUrl}
                          className="w-full h-8 outline-none"
                          preload="metadata"
                        />
                      </div>
                    )}

                  </div>
              </div>
            )}

              {/* Section: My Songs & MIDIs */}
              <div id="your-midis" className="bg-[#111114] border border-white/[0.06] p-5 sm:p-6 rounded-lg flex flex-col gap-4 shadow-lg w-full">
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                  <div className="flex items-center gap-2.5">
                    <Music className="w-4 h-4 text-[#c5a059]" />
                    <h3 className="font-editorial text-xl sm:text-2xl text-[#f5f2ec] font-normal tracking-wide">
                      My Songs
                    </h3>
                  </div>
                  {!isLibraryLoading && !libraryError && libraryItems.length > 0 && (
                    <span className="text-xs text-[#787369] font-sans tabular-nums">
                      {libraryItems.length} {libraryItems.length === 1 ? 'song' : 'songs'}
                    </span>
                  )}
                </div>

                {isLibraryLoading ? (
                  /* Loading skeleton */
                  <div className="flex flex-col divide-y divide-white/[0.04]">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="py-3 px-1 min-h-[44px] flex flex-col justify-center gap-1.5 animate-pulse">
                        <div className="h-4 bg-white/[0.06] rounded w-48 max-w-[60%]" />
                        <div className="h-3 bg-white/[0.03] rounded w-64 max-w-[80%]" />
                      </div>
                    ))}
                  </div>
                ) : libraryError ? (
                  /* Friendly error state with Retry button */
                  <div className="py-6 flex flex-col items-center justify-center gap-3 text-center">
                    <p className="text-xs sm:text-sm text-[#d8a8ad] font-sans">
                      {libraryError}
                    </p>
                    <button
                      type="button"
                      onClick={() => fetchLibraryMIDIs()}
                      className="px-4 py-2 min-h-[44px] bg-[#1a1a22] hover:bg-[#252532] border border-white/[0.1] text-[#ede8df] hover:text-[#f5f2ec] text-xs font-sans rounded-md transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-[#c5a059]" />
                      <span>Retry</span>
                    </button>
                  </div>
                ) : libraryItems.length === 0 ? (
                  /* Empty state */
                  <div className="py-8 text-center flex flex-col items-center justify-center gap-1 text-xs text-[#787369] font-sans">
                    <p className="text-[#a8a398]">Your saved songs and MIDI transcriptions will appear here.</p>
                  </div>
                ) : (
                  /* Songs & MIDIs List */
                  <div className="flex flex-col divide-y divide-white/[0.04]">
                    {libraryItems.map((item) => (
                      <LibrarySongRow
                        key={item.songId || item.jobId}
                        item={item}
                        isThisRowWorking={workingJobId === item.jobId}
                        workingAction={workingJobId === item.jobId ? workingAction : null}
                        isAnyRowWorking={Boolean(workingJobId)}
                        isConfirmingDelete={confirmDeleteJobId === item.jobId}
                        rowErrorMessage={rowError?.jobId === item.jobId ? rowError.message : null}
                        onOpen={handleOpenLibraryMidiInStudio}
                        onDownload={handleDownloadLibraryMidi}
                        onDelete={handleDeleteSong}
                        onStartConfirmDelete={setConfirmDeleteJobId}
                        onCancelConfirmDelete={() => setConfirmDeleteJobId(null)}
                      />
                    ))}
                  </div>
                )}
              </div>

              {/* Transcription History */}
              {transcriptionHistory.length > 0 && (
                <div className="bg-[#111114] border border-white/[0.06] p-5 rounded-lg flex flex-col gap-4 shadow-lg">
                  <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                    <div className="flex items-center gap-2">
                      <Activity className="w-4 h-4 text-[#c5a059]" />
                      <h4 className="font-editorial text-lg text-[#f5f2ec] font-normal">
                        Transcription History
                      </h4>
                    </div>
                    <span className="text-xs text-[#787369] font-sans">
                      {transcriptionHistory.length} Transcription{transcriptionHistory.length > 1 ? 's' : ''} Cached
                    </span>
                  </div>

                  <div className="divide-y divide-white/[0.04]">
                    {transcriptionHistory.map((item) => (
                      <div key={item.id} className="py-3 flex items-center justify-between gap-4">
                        <div className="flex flex-col gap-0.5">
                          <span className="font-editorial text-base text-[#ede8df]">{item.title}</span>
                          <div className="flex items-center gap-2 text-xs text-[#787369] font-sans">
                            <span>{item.notes.length} notes</span>
                            <span>•</span>
                            <span>{item.instruments.join(', ') || 'Piano'}</span>
                            <span>•</span>
                            <span>{item.chords.length} chords</span>
                          </div>
                        </div>

                        <button
                          onClick={() => handleOpenInStudio(item)}
                          className="px-3 py-1.5 text-xs font-sans rounded bg-white/[0.04] hover:bg-[#c5a059]/20 text-[#c9c4b9] hover:text-[#f5f2ec] border border-white/[0.06] transition-all cursor-pointer shrink-0"
                        >
                          Load in Studio
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </div>

          </div>
        </div>

        )}

      </main>

      {/* Pricing & Credits Modal Overlay */}
      {isPricingOpen && (
        <Suspense fallback={null}>
          <PricingScreen
            isOpen={isPricingOpen}
            onClose={() => setIsPricingOpen(false)}
            onRefreshCredits={fetchCreditBalance}
            creditBalance={creditBalance}
            hasActivePlan={Boolean(userClipLimits.hasActivePlan)}
            currentTier={userClipLimits.tier}
            cachedPlans={billingPlans}
            onPlansLoaded={(plans) => setBillingPlans(plans)}
            autoCheckoutTier={pendingCheckoutTier}
            onConsumeAutoCheckout={() => setPendingCheckoutTier(null)}
            onPollBilling={refreshBilling}
            analyticsSource={pricingSource}
            buyerEmail={session?.user?.email}
            onOpenManagePlan={() => {
              setIsPricingOpen(false);
              setIsManagePlanOpen(true);
            }}
            onOpenLegal={(slug) => {
              setLegalSlug(slug);
              setIsLegalOpen(true);
            }}
          />
        </Suspense>
      )}

      {creditsPrompt && (
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-labelledby="out-of-credits-title">
          <button
            type="button"
            aria-hidden="true"
            tabIndex={-1}
            className="absolute inset-0 bg-black/70 cursor-default"
            onClick={dismissCreditsPrompt}
          />
          <div className="relative w-full max-w-sm max-h-[88dvh] overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#141419] p-5 shadow-2xl">
            {(() => {
              const plans = billingPlans ?? [];
              const effective = (pl: BillingPlanRow) =>
                promoRunning && !(userClipLimits.hasActivePlan && userClipLimits.tier === pl.tier)
                  ? promoDiscountedPriceCents(pl.price_cents)
                  : pl.price_cents;
              const cheapest = plans.length ? Math.min(...plans.map(effective)) : null;
              const neededPlan = creditsPrompt.kind === 'clip' && creditsPrompt.durationSec
                ? ([...plans].filter(pl => !pl.max_clip_seconds || pl.max_clip_seconds >= creditsPrompt.durationSec!).sort((a, b) => a.price_cents - b.price_cents)[0]
                  ?? [...plans].sort((a, b) => (b.max_clip_seconds ?? 0) - (a.max_clip_seconds ?? 0))[0])
                : undefined;
              const benefitLine = cheapest !== null
                ? `Keep transcribing songs from ${formatMoney(cheapest)}/month.`
                : 'Keep transcribing songs.';
              const title =
                creditsPrompt.kind === 'clip' ? 'That song is longer than your current limit'
                : creditsPrompt.kind === 'finished' ? "You've used your last credit"
                : userClipLimits.hasActivePlan ? "You're out of credits"
                : "You've used your free credits";
              const subline =
                creditsPrompt.kind === 'clip'
                  ? neededPlan
                    ? `${neededPlan.name} allows up to ${formatSecondsToMSS(neededPlan.max_clip_seconds || 0)} per song.`
                    : 'Upgrade for longer songs.'
                  : benefitLine;
              return (
                <>
                  <h3 id="out-of-credits-title" className="font-editorial text-xl text-[#f5f2ec] mb-1.5">{title}</h3>
                  <p className="text-sm text-[#a8a398] leading-relaxed mb-4">{subline}</p>
                  {plans.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      {plans.map(pl => (
                        <CompactPlanCard
                          key={pl.tier}
                          plan={pl}
                          promoActive={promoRunning}
                          isOwned={Boolean(userClipLimits.hasActivePlan) && userClipLimits.tier === pl.tier}
                          popular={pl.tier === 'plus' || pl.tier === neededPlan?.tier}
                          onChoose={openCheckoutForTier}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[#858076] font-sans py-2">Loading plans…</p>
                  )}
                  <div className="flex items-center justify-between mt-4">
                    <button
                      type="button"
                      onClick={() => { setCreditsPrompt(null); openPricing('credits_modal'); }}
                      className="min-h-[44px] px-3 text-xs font-sans text-[#d8ba7f] hover:text-[#f5e3b3] cursor-pointer"
                    >
                      See all plans
                    </button>
                    <button
                      type="button"
                      onClick={dismissCreditsPrompt}
                      className="min-h-[44px] px-3 text-xs font-sans text-[#a8a398] hover:text-[#f5f2ec] cursor-pointer"
                    >
                      Maybe later
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {paymentReturn && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/70" />
          <div className="relative w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#141419] p-6 text-center shadow-2xl">
            {paymentReturn === 'processing' && (
              <>
                <Loader2 className="w-8 h-8 mx-auto mb-3 animate-spin text-[#c5a059]" />
                <p className="text-sm font-sans text-[#ede8df] mb-1">Processing your payment…</p>
                <p className="text-[11px] text-[#858076]">Confirming with our payment provider.</p>
              </>
            )}
            {paymentReturn === 'success' && (
              <>
                <CheckCircle2 className="w-8 h-8 mx-auto mb-3 text-[#6ee7b7]" />
                <p className="text-sm font-sans text-[#ede8df] mb-1">Payment complete — your credits are updated.</p>
                <button type="button" onClick={() => setPaymentReturn(null)} className="w-full min-h-[44px] mt-3 rounded-lg bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-sm font-sans font-semibold cursor-pointer">Done</button>
              </>
            )}
            {paymentReturn === 'timeout' && (
              <>
                <p className="text-sm font-sans text-[#ede8df] mb-1">Payment received, your credits will appear shortly.</p>
                <p className="text-[11px] text-[#858076] mb-4">This can take a few seconds while our payment provider confirms.</p>
                <button type="button" onClick={() => setPaymentReturn(null)} className="w-full min-h-[44px] rounded-lg bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-sm font-sans font-semibold cursor-pointer">Done</button>
              </>
            )}
            {paymentReturn === 'failed' && (
              <>
                <p className="text-sm font-sans text-[#ede8df] mb-1">Your payment didn't go through.</p>
                <p className="text-[11px] text-[#858076] mb-4">No charge was made. You can try again whenever you're ready.</p>
                <button type="button" onClick={() => { setPaymentReturn(null); openPricing('payment_failure'); }} className="w-full min-h-[44px] rounded-lg bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-sm font-sans font-semibold cursor-pointer">Try again</button>
                <button type="button" onClick={() => setPaymentReturn(null)} className="w-full mt-2 min-h-[40px] rounded-lg text-[#a8a398] hover:text-[#f5f2ec] text-xs font-sans cursor-pointer">Not now</button>
              </>
            )}
          </div>
        </div>
      )}

      {isManagePlanOpen && (
        <ManagePlanErrorBoundary onClose={() => setIsManagePlanOpen(false)}>
          <Suspense fallback={null}>
            <ManagePlanScreen
              isOpen={isManagePlanOpen}
              onClose={() => setIsManagePlanOpen(false)}
              onOpenPricing={() => openPricing('manage_plan')}
              creditBalance={creditBalance}
            />
          </Suspense>
        </ManagePlanErrorBoundary>
      )}

      {showOnboarding && (
        <Suspense fallback={null}>
          <OnboardingFlow
            isOpen={showOnboarding}
            onClose={() => setOnboardingDismissed(true)}
            user={session?.user}
            onStartTrial={() => {
              setOnboardingDismissed(true);
              openPricing('onboarding_trial');
            }}
            trialPriceLabel={
              billingPlans && billingPlans.length > 0
                ? `$${(Math.min(...billingPlans.map((pl) => pl.price_cents)) / 100).toFixed(2)}/month`
                : undefined
            }
          />
        </Suspense>
      )}

      {/* Full-Screen Legal Screen Overlay */}
      {isLegalOpen && (
        <Suspense fallback={null}>
          <LegalScreen
            isOpen={isLegalOpen}
            initialSlug={legalSlug}
            onClose={() => setIsLegalOpen(false)}
          />
        </Suspense>
      )}

    </div>
  );
}
