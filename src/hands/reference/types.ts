import type { MIDINote } from '../../data/sampleSongs';

export const TECHNIQUE_CATEGORIES = [
  'scales',
  'arpeggios',
  'chords',
  'progressions',
  'octaves',
  'trills',
  'fast-passages',
  'thumb-crossings',
  'jumps',
  'legato',
  'staccato',
  'two-hand',
] as const;

export type TechniqueCategory = (typeof TECHNIQUE_CATEGORIES)[number];

export interface BenchmarkSequence {
  id: string;
  title: string;
  shortLabel: string;
  primaryCategory: TechniqueCategory;
  bpm: number;
  durationMs: number;
  focusSummary: string;
  notes: MIDINote[];
}

export interface ReferenceStudy {
  id: string;
  title: string;
  category: TechniqueCategory;
  description: string;
  /** Optional offline-extracted reference landmark trace. */
  mediapipeTrace?: readonly unknown[];
}
