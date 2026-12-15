import type { MIDINote } from '../data/sampleSongs';
import {
  findTrills,
  groupNotes,
  mirrorPitch,
  splitHands,
  type HandSide as HtHandSide,
  type HandthesiaNote,
} from '../lib/handthesia';
import type { HandSize } from './spec';

export type FingeringEngineMode = 'handthesia' | 'etude';

export interface MusicalFigureSummary {
  trills: number;
  leftNotes: number;
  rightNotes: number;
  totalNotes: number;
  leftChords: number;
  rightChords: number;
  handSize: HandSize;
  engine: FingeringEngineMode;
}

export interface AdaptedPerformanceInput {
  scoreInput: MIDINote[];
  summary: MusicalFigureSummary;
}

function toHandthesiaNotes(notes: readonly MIDINote[]): HandthesiaNote[] {
  return notes.map((n, index) => {
    const start = Math.max(0, n.time / 1000);
    const dur = Math.max(0.04, n.duration / 1000);
    return {
      index,
      pitch: n.note,
      start,
      end: start + dur,
      velocity: n.velocity ?? 80,
      track: n.channel ?? 0,
    };
  });
}

/**
 * Computes lightweight musical-figure diagnostics for the Hands Lab panel.
 * Hand splitting follows the same channel / solo-hand heuristics as the
 * fingering planner so the L/R counts match the rendered hands.
 */
export function summarizeMusicalFigures(
  notes: readonly MIDINote[],
  options: {
    handSize: HandSize;
    fingeringEngine: FingeringEngineMode;
  }
): MusicalFigureSummary {
  const ht = toHandthesiaNotes(notes);
  const channels = new Set(ht.map((n) => n.track));
  const hasExplicitMultiChannelSplit = channels.has(1) && channels.has(0);

  const prefer = new Map<number, HtHandSide>();
  if (hasExplicitMultiChannelSplit) {
    for (const n of ht) prefer.set(n.index, n.track === 1 ? 'L' : 'R');
  }

  let handMap: Map<number, HtHandSide>;
  if (prefer.size > 0) {
    handMap = splitHands(ht, prefer);
  } else {
    let minPitch = Infinity;
    let maxPitch = -Infinity;
    for (const n of ht) {
      if (n.pitch < minPitch) minPitch = n.pitch;
      if (n.pitch > maxPitch) maxPitch = n.pitch;
    }
    const groups = groupNotes(ht);
    let maxGroupSize = 0;
    let maxGroupSpan = 0;
    for (const g of groups) {
      if (g.notes.length > maxGroupSize) maxGroupSize = g.notes.length;
      if (g.notes.length >= 2) {
        const span = g.notes[g.notes.length - 1].pitch - g.notes[0].pitch;
        if (span > maxGroupSpan) maxGroupSpan = span;
      }
    }
    if (minPitch >= 57 && maxGroupSize <= 5 && maxGroupSpan <= 13) {
      handMap = new Map(ht.map((n) => [n.index, 'R' as HtHandSide]));
    } else if (maxPitch <= 59 && minPitch < 55 && maxGroupSize <= 5 && maxGroupSpan <= 13) {
      handMap = new Map(ht.map((n) => [n.index, 'L' as HtHandSide]));
    } else {
      handMap = splitHands(ht);
    }
  }

  const byHand: Record<HtHandSide, HandthesiaNote[]> = { L: [], R: [] };
  for (const n of ht) {
    const side = handMap.get(n.index) ?? (n.pitch < 60 ? 'L' : 'R');
    byHand[side].push(n);
  }

  const chordCount = (list: HandthesiaNote[], left: boolean): number => {
    if (list.length === 0) return 0;
    const groups = groupNotes(list, left ? mirrorPitch : undefined);
    let chords = 0;
    for (const g of groups) {
      if (g.notes.length >= 2) chords++;
    }
    return chords;
  };

  return {
    trills: findTrills(ht).length,
    leftNotes: byHand.L.length,
    rightNotes: byHand.R.length,
    totalNotes: notes.length,
    leftChords: chordCount(byHand.L, true),
    rightChords: chordCount(byHand.R, false),
    handSize: options.handSize,
    engine: options.fingeringEngine,
  };
}

/**
 * Normalises active score notes for the hand planners and computes summary
 * diagnostics. Active notes passed from App are already transposed, so the
 * overlay passes transpose: 0.
 */
export function adaptMidiToPerformanceInput(
  notes: readonly MIDINote[],
  options: {
    transpose?: number;
    handSize: HandSize;
    fingeringEngine: FingeringEngineMode;
  }
): AdaptedPerformanceInput {
  const transpose = options.transpose ?? 0;
  const scoreInput: MIDINote[] =
    transpose === 0
      ? notes.map((n) => ({ ...n }))
      : notes.map((n) => ({ ...n, note: Math.max(0, Math.min(127, n.note + transpose)) }));

  return {
    scoreInput,
    summary: summarizeMusicalFigures(scoreInput, {
      handSize: options.handSize,
      fingeringEngine: options.fingeringEngine,
    }),
  };
}
