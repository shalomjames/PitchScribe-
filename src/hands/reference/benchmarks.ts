import type { MIDINote } from '../../data/sampleSongs';
import {
  TECHNIQUE_CATEGORIES,
  type BenchmarkSequence,
  type ReferenceStudy,
  type TechniqueCategory,
} from './types';

interface RawEvent {
  /** Start time in beats (quarter note = 1 beat). */
  beat: number;
  /** Duration in beats. */
  beats: number;
  pitches: number[];
  channel?: number;
}

function compose(
  bpm: number,
  events: RawEvent[]
): { notes: MIDINote[]; durationMs: number } {
  const msPerBeat = 60000 / bpm;
  const notes: MIDINote[] = [];
  let endMs = 0;

  for (const ev of events) {
    const time = Math.round(ev.beat * msPerBeat);
    const duration = Math.max(40, Math.round(ev.beats * msPerBeat));
    for (const pitch of ev.pitches) {
      notes.push({
        note: pitch,
        time,
        duration,
        velocity: 82,
        channel: ev.channel ?? 0,
      });
    }
    if (time + duration > endMs) endMs = time + duration;
  }

  notes.sort((a, b) => a.time - b.time || a.note - b.note);
  return { notes, durationMs: endMs + 900 };
}

const C_MAJOR_TWO_OCT = [
  60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84,
];

const ARPEGGIO_TWO_OCT = [
  60, 64, 67, 72, 76, 79, 84, 79, 76, 72, 67, 64, 60,
];

function buildScale(): BenchmarkSequence {
  const step = 0.5;
  const events: RawEvent[] = [];
  C_MAJOR_TWO_OCT.forEach((pitch, i) => {
    events.push({ beat: i * step, beats: 0.46, pitches: [pitch], channel: 0 });
  });
  C_MAJOR_TWO_OCT.forEach((pitch, i) => {
    events.push({ beat: i * step, beats: 0.46, pitches: [pitch - 12], channel: 1 });
  });
  const { notes, durationMs } = compose(96, events);
  return {
    id: 'benchmark-c-scale',
    title: 'C Major Scale — Two Octaves',
    shortLabel: '2-Oct C Scale',
    primaryCategory: 'scales',
    bpm: 96,
    durationMs,
    focusSummary: 'Parallel two-octave C major scale: thumb-under crossings and even finger alternation.',
    notes,
  };
}

function buildArpeggio(): BenchmarkSequence {
  const step = 0.375;
  const events: RawEvent[] = [];
  ARPEGGIO_TWO_OCT.forEach((pitch, i) => {
    events.push({ beat: i * step, beats: 0.35, pitches: [pitch], channel: 0 });
    events.push({ beat: i * step, beats: 0.35, pitches: [pitch - 12], channel: 1 });
  });
  const { notes, durationMs } = compose(100, events);
  return {
    id: 'benchmark-c-arpeggio',
    title: 'C Major Arpeggio — Two Octaves',
    shortLabel: 'C Arpeggio',
    primaryCategory: 'arpeggios',
    bpm: 100,
    durationMs,
    focusSummary: 'Broken-chord arpeggio spanning two octaves with thumb crossings and wide hand shifts.',
    notes,
  };
}

function buildChordProgression(): BenchmarkSequence {
  const events: RawEvent[] = [
    { beat: 0, beats: 1.9, pitches: [48], channel: 1 },
    { beat: 0, beats: 1.9, pitches: [60, 64, 67], channel: 0 },
    { beat: 2, beats: 1.9, pitches: [53], channel: 1 },
    { beat: 2, beats: 1.9, pitches: [65, 69, 72], channel: 0 },
    { beat: 4, beats: 1.9, pitches: [43], channel: 1 },
    { beat: 4, beats: 1.9, pitches: [55, 59, 62, 65], channel: 0 },
    { beat: 6, beats: 1.9, pitches: [48], channel: 1 },
    { beat: 6, beats: 1.9, pitches: [60, 64, 67], channel: 0 },
  ];
  const { notes, durationMs } = compose(84, events);
  return {
    id: 'benchmark-chord-progression',
    title: 'I – IV – V7 – I Progression',
    shortLabel: 'I-IV-V7-I',
    primaryCategory: 'progressions',
    bpm: 84,
    durationMs,
    focusSummary: 'Block chords in C major with a dominant seventh voicing and balanced L/R voicing.',
    notes,
  };
}

function buildWideOctaves(): BenchmarkSequence {
  const upper = [60, 62, 64, 65, 67, 69, 71, 72];
  const path = [...upper, ...upper.slice(0, -1).reverse()];
  const events: RawEvent[] = [];
  path.forEach((pitch, i) => {
    events.push({
      beat: i * 0.75,
      beats: 0.7,
      pitches: [pitch, pitch + 12],
      channel: 0,
    });
    events.push({
      beat: i * 0.75,
      beats: 0.7,
      pitches: [pitch - 12, pitch],
      channel: 1,
    });
  });
  const { notes, durationMs } = compose(92, events);
  return {
    id: 'benchmark-wide-octaves',
    title: 'Wide Octaves — C Major Scale',
    shortLabel: 'Wide Octaves',
    primaryCategory: 'octaves',
    bpm: 92,
    durationMs,
    focusSummary: 'Parallel octaves requiring a cupped palm arch and controlled wrist rotation.',
    notes,
  };
}

function buildMinuetInG(): BenchmarkSequence {
  // Simplified first phrase of Bach's Minuet in G major (BWV Anh. 114).
  const melody: Array<[number, number, number]> = [
    [74, 0, 1], [67, 1, 1], [69, 2, 1],
    [71, 3, 1], [72, 4, 1], [74, 5, 1],
    [67, 6, 2], [67, 8, 1],
    [76, 9, 1], [72, 10, 1], [74, 11, 1],
    [76, 12, 1], [78, 13, 1], [79, 14, 1],
    [67, 15, 2], [67, 17, 1],
  ];
  const events: RawEvent[] = melody.map(([pitch, beat, beats]) => ({
    beat,
    beats: beats * 0.92,
    pitches: [pitch],
    channel: 0,
  }));
  // Light left-hand waltz accompaniment (bass + chord on beats 2 & 3).
  const bars: Array<{ beat: number; bass: number; chord: number[] }> = [
    { beat: 0, bass: 43, chord: [55, 59] },
    { beat: 3, bass: 50, chord: [54, 57] },
    { beat: 6, bass: 43, chord: [55, 59] },
    { beat: 9, bass: 50, chord: [54, 57] },
    { beat: 12, bass: 38, chord: [50, 54] },
    { beat: 15, bass: 43, chord: [55, 59] },
  ];
  for (const bar of bars) {
    events.push({ beat: bar.beat, beats: 0.9, pitches: [bar.bass], channel: 1 });
    events.push({ beat: bar.beat + 1, beats: 1.8, pitches: bar.chord, channel: 1 });
  }
  const { notes, durationMs } = compose(108, events);
  return {
    id: 'benchmark-minuet-g',
    title: 'Minuet in G — Phrase',
    shortLabel: 'Minuet in G',
    primaryCategory: 'two-hand',
    bpm: 108,
    durationMs,
    focusSummary: 'Two-hand melody and waltz accompaniment with independent phrase shaping.',
    notes,
  };
}

function buildFastTwoHand(): BenchmarkSequence {
  const step = 0.25;
  const path = [...C_MAJOR_TWO_OCT, ...C_MAJOR_TWO_OCT.slice(0, -1).reverse()];
  const events: RawEvent[] = [];
  path.forEach((pitch, i) => {
    events.push({ beat: i * step, beats: 0.23, pitches: [pitch], channel: 0 });
    events.push({ beat: i * step, beats: 0.23, pitches: [pitch - 12], channel: 1 });
  });
  const { notes, durationMs } = compose(132, events);
  return {
    id: 'benchmark-fast-two-hand',
    title: 'Fast Two-Hand Scale Run',
    shortLabel: 'Fast 2-Hand',
    primaryCategory: 'fast-passages',
    bpm: 132,
    durationMs,
    focusSummary: 'Rapid 16th-note scale in both hands testing wrist leading and finger economy.',
    notes,
  };
}

function buildTrillsChromatic(): BenchmarkSequence {
  const events: RawEvent[] = [];
  for (let i = 0; i < 16; i++) {
    events.push({
      beat: i * 0.25,
      beats: 0.23,
      pitches: [i % 2 === 0 ? 72 : 74],
      channel: 0,
    });
  }
  for (let i = 0; i < 25; i++) {
    events.push({
      beat: 4 + i * 0.25,
      beats: 0.23,
      pitches: [60 + i],
      channel: 0,
    });
  }
  for (let i = 0; i < 12; i++) {
    events.push({
      beat: i,
      beats: 0.9,
      pitches: [i < 6 ? 48 : 43],
      channel: 1,
    });
  }
  const { notes, durationMs } = compose(112, events);
  return {
    id: 'benchmark-trills-chromatic',
    title: 'Trill & Chromatic Passage',
    shortLabel: 'Trills/Chromatic',
    primaryCategory: 'trills',
    bpm: 112,
    durationMs,
    focusSummary: 'Rapid two-finger trill followed by a chromatic run with independent left-hand support.',
    notes,
  };
}

export const BENCHMARK_SEQUENCES: readonly BenchmarkSequence[] = [
  buildScale(),
  buildArpeggio(),
  buildChordProgression(),
  buildWideOctaves(),
  buildMinuetInG(),
  buildFastTwoHand(),
  buildTrillsChromatic(),
];

const REFERENCE_TITLES: Record<TechniqueCategory, string> = {
  scales: 'Major & Minor Scale Cycles',
  arpeggios: 'Broken-Chord Arpeggio Patterns',
  chords: 'Triads & Seventh Chord Voicings',
  progressions: 'Functional Harmony Progressions',
  octaves: 'Parallel Octave Scales',
  trills: 'Finger Trill Exercises',
  'fast-passages': 'Fast Passagework & Runs',
  'thumb-crossings': 'Thumb-Under & Cross-Over Studies',
  jumps: 'Leaps & Position Shifts',
  legato: 'Legato Connection Studies',
  staccato: 'Staccato Articulation Studies',
  'two-hand': 'Two-Hand Independence Studies',
};

export const REFERENCE_LIBRARY: readonly ReferenceStudy[] = TECHNIQUE_CATEGORIES.map(
  (category) => ({
    id: `ref-${category}`,
    title: REFERENCE_TITLES[category],
    category,
    description: `Reference study covering ${REFERENCE_TITLES[category].toLowerCase()} for offline technique comparison.`,
    mediapipeTrace: [],
  })
);

export function getReferenceCategoriesCoverage(): TechniqueCategory[] {
  return Array.from(new Set(REFERENCE_LIBRARY.map((r) => r.category)));
}
