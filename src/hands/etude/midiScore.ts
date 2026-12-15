/**
 * PitchScribe-side bridge: transcribed MIDI (MIDINote[]) -> upstream Étude Score.
 *
 * Vendored from pinned upstream Étude a079336dc75f4193c2bf83cc6db551679d9fdb54
 * (src/hands/etude/*, MIT-0 + MHR Apache-2.0 notices in docs/etude-third-party-notices.txt).
 * This file is PitchScribe's own adapter, not upstream code.
 *
 * Hand assignment is Hand-thesia's (lib/handthesia splitHands, the primary musical
 * intelligence): explicit channel 0/1 splits and explicit note.hand hints are honoured,
 * solo-hand heuristics match handthesiaAdapter.summarizeMusicalFigures, otherwise
 * Hand-thesia's beam split decides. When fingeringEngine === 'handthesia', Hand-thesia's
 * fingerHand() per hand becomes Étude pins (player-chosen fingers); Étude keeps a pin
 * whenever it is playable and reports conflicts otherwise (motion.ts planPerformance).
 * When 'etude', no pins are sent and Étude's own Viterbi fingering decides.
 *
 * Staff convention for the synthetic two-staff part: staff 0 = right hand, staff 1 = left
 * hand, which is exactly upstream notes.ts splitHands/handOf for a two-staff part.
 * Times are score milliseconds (upstream convention: the piece's own tempo, before any
 * practice-tempo factor). Callers pass already-transposed notes (App activeNotes).
 */
import type { MIDINote } from '../../data/sampleSongs';
import {
  fingerHand,
  groupNotes,
  splitHands,
  type HandSide as HtHandSide,
  type HandthesiaNote,
} from '../../lib/handthesia';
import type { FingeringEngineMode } from '../handthesiaAdapter';
import type { Finger } from './rig';
import type { Score, ScoreNote } from './score/types';

export interface EtudeMidiScore {
  score: Score;
  /** Hand-thesia fingers as Étude player pins, keyed by note id (`n<index>`), when requested. */
  pins: Map<string, Finger>;
  /** Hand-thesia hand assignment per source note index. */
  handOfIndex: Map<number, 'left' | 'right'>;
}

type NoteWithHints = MIDINote & { hand?: 'L' | 'R'; finger?: number };

function toHandthesiaNotes(notes: readonly NoteWithHints[]): HandthesiaNote[] {
  return notes.map((n, index) => ({
    index,
    pitch: n.note,
    start: Math.max(0, n.time / 1000),
    end: Math.max(0, n.time / 1000) + Math.max(0.04, n.duration / 1000),
    velocity: n.velocity ?? 80,
    track: n.channel ?? 0,
    ...(n.finger && n.finger >= 1 && n.finger <= 5 ? { finger: n.finger as HandthesiaNote['finger'] } : {}),
  }));
}

/** Hand-thesia hand split, mirroring summarizeMusicalFigures so counts match the lab panel. */
export function splitMidiHands(notes: readonly NoteWithHints[]): Map<number, HtHandSide> {
  const ht = toHandthesiaNotes(notes);
  const prefer = new Map<number, HtHandSide>();
  const channels = new Set(ht.map((n) => n.track));
  const hasExplicitMultiChannelSplit = channels.has(1) && channels.has(0);
  notes.forEach((n, i) => {
    if (n.hand === 'L' || n.hand === 'R') prefer.set(i, n.hand);
    else if (hasExplicitMultiChannelSplit) prefer.set(i, n.channel === 1 ? 'L' : 'R');
  });

  if (prefer.size > 0) return splitHands(ht, prefer);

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
    return new Map(ht.map((n) => [n.index, 'R' as HtHandSide]));
  }
  if (maxPitch <= 59 && minPitch < 55 && maxGroupSize <= 5 && maxGroupSpan <= 13) {
    return new Map(ht.map((n) => [n.index, 'L' as HtHandSide]));
  }
  return splitHands(ht);
}

export function midiToEtudeScore(
  notes: readonly NoteWithHints[],
  options: { fingeringEngine: FingeringEngineMode }
): EtudeMidiScore {
  const handMap = splitMidiHands(notes);
  const handOfIndex = new Map<number, 'left' | 'right'>();
  notes.forEach((_, i) => {
    const side = handMap.get(i) ?? (notes[i].note < 60 ? 'L' : 'R');
    handOfIndex.set(i, side === 'L' ? 'left' : 'right');
  });

  const pins = new Map<string, Finger>();
  if (options.fingeringEngine === 'handthesia' && notes.length) {
    const ht = toHandthesiaNotes(notes);
    for (const side of ['L', 'R'] as const) {
      const mine = ht.filter((n) => handMap.get(n.index) === side || (!handMap.has(n.index) && (side === 'L') === (n.pitch < 60)));
      const fingers = fingerHand(mine, { left: side === 'L' });
      for (const [index, finger] of fingers) pins.set(`n${index}`, finger);
    }
  }

  const scoreNotes: ScoreNote[] = notes
    .map((n, index) => ({
      index,
      note: {
        id: `n${index}`,
        glyph: `n${index}`,
        staff: handOfIndex.get(index) === 'left' ? 1 : 0,
        layer: 0,
        part: 0,
        pitch: Math.max(0, Math.min(127, n.note)),
        onMs: Math.max(0, n.time),
        durMs: Math.max(20, n.duration),
        measure: 0,
        grace: false,
        tied: [] as string[],
        ...(n.finger && n.finger >= 1 && n.finger <= 5 ? { finger: n.finger } : {}),
      },
    }))
    .sort((a, b) => a.note.onMs - b.note.onMs || a.note.pitch - b.note.pitch)
    .map((x) => x.note);

  const endMs = scoreNotes.reduce((m, n) => Math.max(m, n.onMs + n.durMs), 0);
  const pitches = scoreNotes.map((n) => n.pitch);

  const score: Score = {
    parts: [{ index: 0, name: 'Piano', staves: [0, 1], program: 0 }],
    staves: [0, 1],
    measures: [],
    notes: scoreNotes,
    onsets: [],
    tieHead: new Map(),
    byGlyph: new Map(),
    endMs,
    bpm: 120,
    beats: [],
    pedal: [],
    minPitch: pitches.length ? Math.min(...pitches) : 60,
    maxPitch: pitches.length ? Math.max(...pitches) : 60,
  };
  return { score, pins, handOfIndex };
}
