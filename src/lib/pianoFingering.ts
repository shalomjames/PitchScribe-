import type { MIDINote } from '../data/sampleSongs';
import {
  fingerHand,
  groupNotes,
  isCrossing,
  mirrorPitch,
  splitHands,
  type HandSide as HtHandSide,
  type HandthesiaNote,
  type OneBasedFinger,
} from './handthesia';

export type HandSide = 'L' | 'R';
export type FingerIndex = 0 | 1 | 2 | 3 | 4;

export interface InputNoteWithOptionalFingering extends MIDINote {
  hand?: HandSide;
  finger?: number;
}

export interface FingeredEvent {
  /** Start time in seconds */
  t: number;
  /** Duration in seconds */
  d: number;
  /** MIDI pitches in this chord/note event (sorted low -> high) */
  ns: number[];
  /** Assigned finger indices (0=Thumb .. 4=Pinky), parallel to ns */
  fs: FingerIndex[];
  /** Ideal wrist X anchor in white-key width units */
  a: number;
  /** True on a note where the thumb tucks under during a scale run */
  thumbTucks: boolean[];
  /** True on a note where a long finger crosses over the thumb */
  crossOvers?: boolean[];
}

export interface HandFingeringSchedule {
  L: FingeredEvent[];
  R: FingeredEvent[];
}

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);
export function isBlackKeyMidi(midi: number): boolean {
  return BLACK_PCS.has(((midi % 12) + 12) % 12);
}

/**
 * Natural relaxed finger X offsets from wrist center in white-key width units
 * for the Right hand (mirrored by -1 for Left hand), calibrated from hand_R.glb / hand_L.glb.
 */
export const REST_FINGER_X_R: readonly number[] = [-3.23, -1.6, -0.03, 0.97, 2.37];

/**
 * Min/max reachable finger X offsets from wrist center under ±15° knuckle splay.
 * Measured directly against the hand_R.glb skeleton geometry (mirrored for Left hand).
 */
export const FINGER_X_MIN_R: readonly number[] = [-3.96, -2.48, -1.01, 0.06, 1.74];
export const FINGER_X_MAX_R: readonly number[] = [-2.37, -0.7, 0.93, 1.85, 2.93];

function fingerSubsetCombos(count: number, from: number = 0): FingerIndex[][] {
  if (count === 0) return [[]];
  const out: FingerIndex[][] = [];
  for (let f = from; f <= 5 - count; f++) {
    for (const rest of fingerSubsetCombos(count - 1, f + 1)) {
      out.push([f as FingerIndex, ...rest]);
    }
  }
  return out;
}

const COMBOS_BY_LEN: Record<number, FingerIndex[][]> = {
  1: fingerSubsetCombos(1),
  2: fingerSubsetCombos(2),
  3: fingerSubsetCombos(3),
  4: fingerSubsetCombos(4),
  5: fingerSubsetCombos(5),
};

/**
 * Computes the best wrist center X that keeps all assigned fingers within their
 * ±15° splay intervals while minimizing stretch from the relaxed hand shape.
 */
export function computeFeasibleWristX(
  xs: number[],
  fingers: FingerIndex[],
  side: HandSide,
  thumbTucks?: boolean[]
): number {
  const dir = side === 'R' ? 1 : -1;
  let sumCenter = 0;
  let lowBound = -Infinity;
  let highBound = Infinity;

  for (let i = 0; i < xs.length; i++) {
    const f = fingers[i];
    const isTuck = Boolean(thumbTucks && thumbTucks[i] && f === 0);
    const relRest = isTuck ? dir * (-2.45) : dir * REST_FINGER_X_R[f];
    sumCenter += xs[i] - relRest;

    const rMin = isTuck
      ? (dir === 1 ? -2.85 : 2.30)
      : (dir === 1 ? FINGER_X_MIN_R[f] : -FINGER_X_MAX_R[f]);
    const rMax = isTuck
      ? (dir === 1 ? -2.30 : 2.85)
      : (dir === 1 ? FINGER_X_MAX_R[f] : -FINGER_X_MIN_R[f]);
    lowBound = Math.max(lowBound, xs[i] - rMax);
    highBound = Math.min(highBound, xs[i] - rMin);
  }

  const avg = sumCenter / Math.max(1, xs.length);
  if (lowBound <= highBound) {
    return Math.max(lowBound, Math.min(highBound, avg));
  }
  return (lowBound + highBound) * 0.5;
}

/**
 * Single-chord ergonomic fingering fallback with rig reach costs.
 */
export function assignChordFingering(
  xs: number[],
  midis: number[],
  side: HandSide,
  prevWristX: number | null
): { cost: number; wristX: number; fingers: FingerIndex[] } {
  const count = Math.min(5, xs.length);
  const combos = COMBOS_BY_LEN[count] || COMBOS_BY_LEN[5];
  const dir = side === 'R' ? 1 : -1;
  let best: { cost: number; wristX: number; fingers: FingerIndex[] } | null = null;

  for (let idx = 0; idx < combos.length; idx++) {
    const baseCombo = combos[idx];
    const fingers = side === 'L' ? ([...baseCombo].reverse() as FingerIndex[]) : baseCombo;
    const wristX = computeFeasibleWristX(xs, fingers, side);

    let cost = 0;
    for (let i = 0; i < count; i++) {
      const f = fingers[i];
      const rel = xs[i] - wristX;
      const restRel = dir * REST_FINGER_X_R[f];
      const diff = rel - restRel;
      cost += diff * diff;

      const rMin = dir === 1 ? FINGER_X_MIN_R[f] : -FINGER_X_MAX_R[f];
      const rMax = dir === 1 ? FINGER_X_MAX_R[f] : -FINGER_X_MIN_R[f];
      if (rel < rMin) cost += 8 * (rMin - rel) * (rMin - rel);
      if (rel > rMax) cost += 8 * (rel - rMax) * (rel - rMax);

      if (f === 0 && isBlackKeyMidi(midis[i])) {
        cost += count === 1 ? 1.8 : 0.7;
      }
    }

    if (count > 1 && !fingers.includes(0)) cost += 0.9;
    if (count > 2 && !fingers.includes(4)) cost += 0.5;
    if (prevWristX !== null) {
      const jump = wristX - prevWristX;
      cost += 0.14 * jump * jump;
    }

    if (!best || cost < best.cost) {
      best = { cost, wristX, fingers };
    }
  }

  return (
    best || {
      cost: 0,
      wristX: xs[0] ?? 0,
      fingers: xs.map((_, i) => Math.min(4, i) as FingerIndex),
    }
  );
}

function clampFinger0(f: number): FingerIndex {
  return Math.max(0, Math.min(4, Math.round(f))) as FingerIndex;
}

function clampFinger1(f: number): OneBasedFinger {
  return Math.max(1, Math.min(5, Math.round(f))) as OneBasedFinger;
}

/**
 * Generates musical, phrase-aware Left/Right hand fingering schedules using
 * Hand-thesia's beam-search hand splitter and figure-aware fingering planner.
 * Memoize on score/key changes (zero per-frame work).
 */
export function buildHandFingeringSchedule(
  notes: InputNoteWithOptionalFingering[],
  getKeyX: (midi: number) => number
): HandFingeringSchedule {
  if (notes.length === 0) return { L: [], R: [] };

  const allHtNotes: HandthesiaNote[] = notes.map((n, index) => {
    const start = Math.max(0, n.time / 1000);
    const dur = Math.max(0.04, n.duration / 1000);
    return {
      index,
      pitch: n.note,
      start,
      end: start + dur,
      velocity: n.velocity ?? 80,
      track: n.channel ?? 0,
      finger:
        typeof n.finger === 'number'
          ? clampFinger1(clampFinger0(n.finger) + 1)
          : undefined,
    };
  });

  const channels = new Set(notes.map((n) => n.channel ?? 0));
  const hasExplicitMultiChannelSplit = channels.has(1) && channels.has(0);
  const prefer = new Map<number, HtHandSide>();
  const explicitHands = new Map<number, HandSide>();

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.hand === 'L' || n.hand === 'R') {
      prefer.set(i, n.hand);
      explicitHands.set(i, n.hand);
    } else if (hasExplicitMultiChannelSplit) {
      const explicitSide = n.channel === 1 ? 'L' : 'R';
      prefer.set(i, explicitSide);
      explicitHands.set(i, explicitSide);
    }
  }

  let handMap: Map<number, HtHandSide>;

  if (prefer.size === 0) {
    // Detect single-hand treble/bass exercises (e.g., solo RH scales/melodies starting >= A3)
    // so Hand-thesia's two-hand splitter does not cut a solo RH scale into LH + RH.
    let minPitch = Infinity;
    let maxPitch = -Infinity;
    for (let i = 0; i < allHtNotes.length; i++) {
      const p = allHtNotes[i].pitch;
      if (p < minPitch) minPitch = p;
      if (p > maxPitch) maxPitch = p;
    }
    const rawGroups = groupNotes(allHtNotes);
    let maxGroupSize = 0;
    let maxGroupSpan = 0;
    for (let i = 0; i < rawGroups.length; i++) {
      const ns = rawGroups[i].notes;
      if (ns.length > maxGroupSize) maxGroupSize = ns.length;
      if (ns.length >= 2) {
        const span = ns[ns.length - 1].pitch - ns[0].pitch;
        if (span > maxGroupSpan) maxGroupSpan = span;
      }
    }

    if (minPitch >= 57 && maxGroupSize <= 5 && maxGroupSpan <= 13) {
      handMap = new Map(allHtNotes.map((n) => [n.index, 'R' as HtHandSide]));
    } else if (maxPitch <= 59 && minPitch < 55 && maxGroupSize <= 5 && maxGroupSpan <= 13) {
      handMap = new Map(allHtNotes.map((n) => [n.index, 'L' as HtHandSide]));
    } else {
      handMap = splitHands(allHtNotes);
    }
  } else {
    handMap = splitHands(allHtNotes, prefer);
  }

  const byHand: Record<HandSide, HandthesiaNote[]> = { L: [], R: [] };
  for (let i = 0; i < allHtNotes.length; i++) {
    const n = allHtNotes[i];
    const side: HandSide = explicitHands.get(n.index) ?? handMap.get(n.index) ?? (n.pitch < 60 ? 'L' : 'R');
    byHand[side].push(n);
  }

  const solveHand = (side: HandSide): FingeredEvent[] => {
    const list = byHand[side];
    if (list.length === 0) return [];

    const isLeft = side === 'L';
    const vp = isLeft ? mirrorPitch : (p: number) => p;
    const fingerMap = fingerHand(list, {
      left: isLeft,
      context: allHtNotes,
      repair: true,
    });

    const groups = groupNotes(list, vp);
    const events: FingeredEvent[] = [];

    for (let gi = 0; gi < groups.length; gi++) {
      const grp = groups[gi];
      // Re-order notes low -> high in actual MIDI pitch to match FingeredEvent contract
      const pairs = grp.notes
        .map((n) => {
          const f1 = fingerMap.get(n.index) ?? n.finger ?? (isLeft ? 3 : 3);
          return {
            note: n,
            f1: clampFinger1(f1),
            f0: clampFinger0(f1 - 1),
          };
        })
        .sort((a, b) => a.note.pitch - b.note.pitch)
        .slice(0, 5);

      if (pairs.length === 0) continue;

      const ns = pairs.map((p) => p.note.pitch);
      const fs = pairs.map((p) => p.f0);
      const xs = ns.map((m) => getKeyX(m));
      const d = Math.max(
        0.04,
        pairs.reduce((mx, p) => Math.max(mx, p.note.end - p.note.start), 0.04)
      );
      const thumbTucks = new Array<boolean>(pairs.length).fill(false);
      const crossOvers = new Array<boolean>(pairs.length).fill(false);

      const prevEv = events[events.length - 1];
      if (prevEv && grp.start - prevEv.t <= 0.65) {
        for (let k = 0; k < pairs.length; k++) {
          const curVp = vp(pairs[k].note.pitch);
          const curF1 = pairs[k].f1;

          // Match against nearest pitch in previous event (matching Hand-thesia's _transition)
          let bestPrevIdx = 0;
          let bestDist = Infinity;
          for (let j = 0; j < prevEv.ns.length; j++) {
            const dist = Math.abs(prevEv.ns[j] - pairs[k].note.pitch);
            if (dist < bestDist) {
              bestDist = dist;
              bestPrevIdx = j;
            }
          }

          const prevVp = vp(prevEv.ns[bestPrevIdx]);
          const prevF1 = clampFinger1(prevEv.fs[bestPrevIdx] + 1);
          if (isCrossing(prevVp, prevF1, curVp, curF1)) {
            if (curF1 === 1) thumbTucks[k] = true;
            else crossOvers[k] = true;
          }
        }
      }

      const wristX = computeFeasibleWristX(xs, fs, side, thumbTucks);

      events.push({
        t: grp.start,
        d,
        ns,
        fs,
        a: wristX,
        thumbTucks,
        crossOvers,
      });
    }

    return events;
  };

  return {
    L: solveHand('L'),
    R: solveHand('R'),
  };
}
