/**
 * Adapted from Hand-thesia (https://github.com/V9011N/pygame-piano-animator)
 *
 * MIT License
 *
 * Copyright (c) 2026 V9011N
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { detectFigures } from './figures';
import {
  bridgeFrom,
  clusterOk,
  clusterShape,
  DEFAULT_MAX_SPEED,
  findSlips,
  fingerRuns,
  groupNotes,
  HAND_SLACK,
  isBlack,
  isCrossing,
  keyPos,
  mirrorPitch,
  MOVE_SHARE,
  NATURAL_FINGER_OFFSETS,
  rangeGap,
  smudgeLike,
  travelTime,
} from './keyboard';
import type {
  ChordGroup,
  FingeringPlanResult,
  HandSide,
  HandthesiaNote,
  OneBasedFinger,
} from './types';

export const BEAM = 32;
export const IMPOSSIBLE = 60.0;

export interface FingeringWeights {
  stretch: number;
  cramp: number;
  leap: number;
  leap_dist: number;
  cross: number;
  cross_2: number;
  cross_4: number;
  cross_wide: number;
  cross_max: number;
  cross_thumb_black: number;
  awkward: number;
  same_finger: number;
  same_finger_dist: number;
  same_key_new_finger: number;
  repeat_fast: number;
  repeat_t: number;
  repeat_very_fast: number;
  thumb_black: number;
  pinky_black: number;
  finger_4: number;
  finger_5: number;
  chord_stretch: number;
  chord_cramp: number;
  chord_stretch_adj: number;
  figure: number;
  thumb_double: number;
  pinky_double: number;
  finger_double: number;
  finger_triple: number;
  smudge_one: number;
  smudge_split: number;
  same_shape: number;
  shape_shift: number;
  octave_4_white: number;
  same_finger_t: number;
  same_finger_fast: number;
  shift_base: number;
  shift_cross: number;
  shift_speed: number;
  shift_cost: number;
  steal: number;
  held_tol: number;
  velocity: number;
  too_fast: number;
  inner_room: number;
  inner_finger: number;
}

export const W_TEXTBOOK: FingeringWeights = {
  stretch: 0.35,
  cramp: 0.5,
  leap: 4.0,
  leap_dist: 0.15,
  cross: 3.2,
  cross_2: 0.6,
  cross_4: 0.8,
  cross_wide: 0.8,
  cross_max: 4.0,
  cross_thumb_black: 2.4,
  awkward: 9.6,
  same_finger: 3.0,
  same_finger_dist: 0.4,
  same_key_new_finger: 0.8,
  repeat_fast: 0.6,
  repeat_t: 0.2,
  repeat_very_fast: 8.0,
  thumb_black: 1.92,
  pinky_black: 0.96,
  finger_4: 0.12,
  finger_5: 0.05,
  chord_stretch: 0.4,
  chord_cramp: 0.4,
  chord_stretch_adj: 1.2,
  figure: 1.0,
  thumb_double: 15.0,
  pinky_double: 16.0,
  finger_double: 16.0,
  finger_triple: 4.0,
  smudge_one: 0.3,
  smudge_split: 3.0,
  same_shape: 1.5,
  shape_shift: 0.5,
  octave_4_white: 1.5,
  same_finger_t: 0.35,
  same_finger_fast: 6.0,
  shift_base: 1.0,
  shift_cross: 3.5,
  shift_speed: 8.0,
  shift_cost: 1.2,
  steal: 1.5,
  held_tol: 0.06,
  velocity: 0.05,
  too_fast: 40.0,
  inner_room: 12.0,
  inner_finger: 4.0,
};

/** Calibrated default weights learned from real pianist repertoire (PIG dataset). */
export const DEFAULT_WEIGHTS: FingeringWeights = {
  ...W_TEXTBOOK,
  cramp: 0.125,
  leap_dist: 0.3,
  cross: 6.4,
  cross_2: 0.3,
  cross_4: 3.2,
  cross_wide: 1.6,
  same_finger: 6.0,
  same_finger_dist: 0.2,
  same_key_new_finger: 4.8,
  repeat_fast: 0.3,
  thumb_black: 0.24,
  pinky_black: 1.152,
  finger_4: 0.24,
  chord_stretch: 1.6,
  chord_stretch_adj: 5.76,
  octave_4_white: 3.0,
  shift_base: 2.0,
  shift_speed: 2.0,
  shift_cost: 2.4,
  steal: 12.0,
  velocity: 0.1,
};

export const MAX_SPAN: Record<string, number> = {
  '1,2': 5.5,
  '1,3': 6.5,
  '1,4': 7.2,
  '1,5': 8.3,
  '2,3': 2.7,
  '2,4': 4.6,
  '2,5': 6.0,
  '3,4': 2.4,
  '3,5': 4.3,
  '4,5': 2.6,
};

const RELAXED: Record<OneBasedFinger, number> = {
  1: -2.97,
  2: -1.19,
  3: 0.0,
  4: 1.19,
  5: 2.38,
};

const FINGER_STRENGTH: Record<OneBasedFinger, number> = {
  1: 1.1,
  2: 1.0,
  3: 1.1,
  4: 0.9,
  5: 0.8,
};

const BLACK_EASE: Record<OneBasedFinger, number> = {
  1: 0.3,
  2: 1.0,
  3: 1.1,
  4: 0.8,
  5: 0.7,
};

const INNER_2_TOP = 0.5;
const INNER_3_TOP = 0.72;

function getMaxSpan(a: OneBasedFinger, b: OneBasedFinger): number {
  const lo = a < b ? a : b;
  const hi = a < b ? b : a;
  return MAX_SPAN[`${lo},${hi}`] ?? 12.0;
}

function combinations<T>(items: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (k > items.length) return [];
  const out: T[][] = [];
  const pick = (start: number, cur: T[]) => {
    if (cur.length === k) {
      out.push([...cur]);
      return;
    }
    for (let i = start; i <= items.length - (k - cur.length); i++) {
      cur.push(items[i]);
      pick(i + 1, cur);
      cur.pop();
    }
  };
  pick(0, []);
  return out;
}

function product<T>(items: readonly T[], repeat: number): T[][] {
  if (repeat === 0) return [[]];
  const sub = product(items, repeat - 1);
  const out: T[][] = [];
  for (const x of items) {
    for (const s of sub) out.push([x, ...s]);
  }
  return out;
}

const FINGERS_1_TO_5: readonly OneBasedFinger[] = [1, 2, 3, 4, 5];

function clusterCost(
  ps: readonly number[],
  f: OneBasedFinger,
  ns: readonly HandthesiaNote[] | null,
  W: FingeringWeights
): number {
  const shape = clusterShape(ps);
  if (shape === null || (shape === 'blacks' && f !== 1)) return IMPOSSIBLE;
  if (ns !== null && shape !== 'blacks' && smudgeLike(ns)) return W.smudge_one;
  const c =
    f === 1 ? W.thumb_double : f === 5 ? W.pinky_double : W.finger_double;
  return c + (shape === 'triple' ? W.finger_triple : 0.0);
}

function unaryCost(pitch: number, f: OneBasedFinger, W: FingeringWeights): number {
  let c = f === 4 ? W.finger_4 : f === 5 ? W.finger_5 : 0.0;
  if (isBlack(pitch)) {
    if (f === 1) c += W.thumb_black;
    else if (f === 5) c += W.pinky_black;
  }
  return c;
}

function leapCost(d: number, W: FingeringWeights): number {
  return W.leap + W.leap_dist * Math.abs(d);
}

function pairCost(
  p1: number,
  f1: OneBasedFinger,
  p2: number,
  f2: OneBasedFinger,
  W: FingeringWeights
): number {
  const d = keyPos(p2) - keyPos(p1);
  if (f1 === f2) {
    return p1 === p2 ? 0.0 : W.same_finger + W.same_finger_dist * Math.abs(d);
  }
  if (Math.abs(d) < 1e-9) return W.same_key_new_finger;
  if (isCrossing(p1, f1, p2, f2)) {
    if (Math.abs(d) > W.cross_max) return leapCost(d, W);
    const other = f2 === 1 ? f1 : f2;
    let c = W.cross + (other === 2 ? W.cross_2 : other === 4 ? W.cross_4 : 0.0);
    c += W.cross_wide * Math.max(0.0, Math.abs(d) - 2.0);
    if (f2 === 1 && isBlack(p2)) c += W.cross_thumb_black;
    return c;
  }
  if ((d > 0) === (f2 > f1)) {
    const rel = Math.abs(d);
    const nat = Math.abs(NATURAL_FINGER_OFFSETS[f2] - NATURAL_FINGER_OFFSETS[f1]);
    const c =
      W.stretch * Math.max(0.0, rel - nat) + W.cramp * Math.max(0.0, nat - rel);
    const limit = getMaxSpan(f1, f2);
    if (rel > limit) return leapCost(d, W);
    return c;
  }
  return W.awkward + Math.abs(d);
}

function chordPairCost(
  pl: number,
  fl: OneBasedFinger,
  ph: number,
  fh: OneBasedFinger,
  W: FingeringWeights
): number {
  const rel = keyPos(ph) - keyPos(pl);
  const nat = NATURAL_FINGER_OFFSETS[fh] - NATURAL_FINGER_OFFSETS[fl];
  if (fl >= fh) {
    if (fl === fh && clusterOk([pl, ph], fl)) {
      return clusterCost([pl, ph], fl, null, W);
    }
    if (fl === fh) return IMPOSSIBLE;
    return (
      W.cross * 2 +
      W.chord_stretch * Math.abs(rel) +
      (rel > getMaxSpan(fh, fl) ? IMPOSSIBLE : 0.0)
    );
  }
  let c =
    W.chord_stretch * Math.max(0.0, rel - nat) +
    W.chord_cramp * Math.max(0.0, nat - rel);
  if (fh - fl === 1 && fl !== 1) {
    c += W.chord_stretch_adj * Math.max(0.0, rel - 1.2);
  }
  if (rel > getMaxSpan(fl, fh)) c += IMPOSSIBLE;
  // Physical rig calibration: without an articulated Thumb CMC opposition bone and under
  // ±15° MCP splay, Thumb (1) + Pinky (5) cannot squeeze closer than ~4.55 white keys,
  // whereas 1-4 or 2-5 reaches 3.5–4.2-key fifths cleanly with near-zero IK error.
  if (fl === 1 && fh === 5 && rel < 4.55) {
    c += 11.0 * (4.55 - rel);
  }
  if (fl === 1 && fh === 4 && rel >= 6.0 && !isBlack(ph)) {
    c += W.octave_4_white;
  }
  return c;
}

function innerRoomCost(
  pairs: ReadonlyArray<[number, OneBasedFinger]>,
  W: FingeringWeights
): number {
  let lo = Infinity;
  let hasThumb = false;
  let hi = -Infinity;
  let fh: OneBasedFinger = 5;
  let hasTop = false;

  for (const [p, f] of pairs) {
    if (f === 1) {
      hasThumb = true;
      if (p < lo) lo = p;
    }
    if (f === 4 || f === 5) {
      if (!hasTop || p > hi || (p === hi && f > fh)) {
        hi = p;
        fh = f;
        hasTop = true;
      }
    }
  }
  if (!hasThumb || !hasTop || hi - lo < 11) return 0.0;

  const inner = pairs.filter(([p, f]) => p > lo && p < hi && f !== 1 && f !== fh);
  if (inner.length === 0) return 0.0;

  let c = fh === 4 ? W.inner_room : 0.0;
  if (inner.length >= fh - 2) return c;

  const span = keyPos(hi) - keyPos(lo);
  for (const [p, f] of inner) {
    const r = (keyPos(p) - keyPos(lo)) / span;
    const want: OneBasedFinger = r < INNER_2_TOP ? 2 : r < INNER_3_TOP ? 3 : 4;
    if (f !== want) c += W.inner_finger;
  }
  return c;
}

export function shapeCost(pairsIn: ReadonlyArray<[number, OneBasedFinger]>): number {
  const pairs = pairsIn.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const ps = pairs.map(([p]) => p);
  const fs = pairs.map(([, f]) => f);

  for (const [i, j] of fingerRuns(fs)) {
    if (j - i > 1 && !clusterOk(ps.slice(i, j), fs[i])) {
      return IMPOSSIBLE;
    }
  }

  let c = 0.0;
  for (let k = 0; k + 1 < pairs.length; k++) {
    let [p1, f1] = pairs[k];
    const [p2, f2] = pairs[k + 1];
    if (f1 === f2) continue;
    p1 = bridgeFrom(ps, fs, k);
    if (f2 < f1) {
      if ((f1 === 1 || f2 === 1) && keyPos(p2) - keyPos(p1) <= 2.5) {
        c += 3.0;
        continue;
      }
      return IMPOSSIBLE;
    }
    if (keyPos(p2) - keyPos(p1) > getMaxSpan(f1, f2)) return IMPOSSIBLE;
  }
  return c;
}

const rangeCache = new Map<string, [number, number]>();

export function handRange(
  ps: readonly number[],
  st: readonly OneBasedFinger[]
): [number, number] {
  const key = `${ps.join(',')}|${st.join(',')}`;
  const cached = rangeCache.get(key);
  if (cached) return cached;
  if (rangeCache.size > 50000) rangeCache.clear();

  let lo = -Infinity;
  let hi = Infinity;
  for (let i = 0; i < ps.length; i++) {
    const base = keyPos(ps[i]) - NATURAL_FINGER_OFFSETS[st[i]];
    if (base - HAND_SLACK > lo) lo = base - HAND_SLACK;
    if (base + HAND_SLACK < hi) hi = base + HAND_SLACK;
  }
  let res: [number, number];
  if (lo > hi) {
    const pairs = ps.map((p, i) => [p, st[i]] as [number, OneBasedFinger]);
    if (shapeCost(pairs) < IMPOSSIBLE) res = [hi, lo];
    else {
      const mid = (lo + hi) * 0.5;
      res = [mid, mid];
    }
  } else {
    res = [lo, hi];
  }
  rangeCache.set(key, res);
  return res;
}

function speedCost(
  pps: readonly number[],
  pf: readonly OneBasedFinger[],
  ps: readonly number[],
  st: readonly OneBasedFinger[],
  dt: number,
  W: FingeringWeights
): number {
  const avail = Math.max(1e-3, MOVE_SHARE * dt);
  let need = travelTime(
    rangeGap(handRange(pps, pf), handRange(ps, st)),
    DEFAULT_MAX_SPEED
  );
  for (let i = 0; i < ps.length; i++) {
    const p2 = ps[i];
    const f2 = st[i];
    for (let j = 0; j < pps.length; j++) {
      if (pf[j] === f2 && pps[j] !== p2) {
        const tNeed = travelTime(keyPos(p2) - keyPos(pps[j]), DEFAULT_MAX_SPEED);
        if (tNeed > need) need = tNeed;
      }
    }
  }
  return need > avail ? W.too_fast * (need / avail - 1.0) : 0.0;
}

function transitionCost(
  pps: readonly number[],
  pf: readonly OneBasedFinger[],
  ps: readonly number[],
  st: readonly OneBasedFinger[],
  dt: number,
  W: FingeringWeights
): number {
  if (ps.length > 1 && pps.length === ps.length) {
    const moves = ps.map((b, i) => b - pps[i]);
    const minM = Math.min(...moves);
    const maxM = Math.max(...moves);
    if (maxM === minM && minM !== 0) {
      const d = Math.abs(keyPos(ps[0]) - keyPos(pps[0]));
      const over = d - (W.shift_base + W.shift_speed * dt);
      let c = W.shape_shift + 0.1 * d + (over > 0 ? W.shift_cost * over : 0.0);
      let changed = 0;
      for (let i = 0; i < pf.length; i++) if (pf[i] !== st[i]) changed += 1;
      c += 0.3 * changed;
      const sameShape =
        pf.length === st.length && pf.every((f, i) => f === st[i]);
      if (sameShape && ps[ps.length - 1] - ps[0] < 7 && Math.abs(minM) <= 2) {
        c += W.same_shape;
      }
      return c + speedCost(pps, pf, ps, st, dt, W);
    }
  }

  let c = 0.0;
  let cross = false;
  for (let i = 0; i < ps.length; i++) {
    const p2 = ps[i];
    const f2 = st[i];
    let bestJ = 0;
    let bestDiff = Math.abs(pps[0] - p2);
    for (let j = 1; j < pps.length; j++) {
      const diff = Math.abs(pps[j] - p2);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestJ = j;
      }
    }
    const p1 = pps[bestJ];
    const f1 = pf[bestJ];
    c += pairCost(p1, f1, p2, f2, W);

    if (f1 === f2) {
      if (p1 !== p2 && dt < W.same_finger_t) {
        c +=
          W.same_finger_fast *
          (1.0 - dt / W.same_finger_t) *
          (1 + 0.2 * Math.abs(p2 - p1));
      } else if (p1 === p2 && dt < 0.2) {
        c += W.repeat_fast;
        if (dt < W.repeat_t) {
          c += W.repeat_very_fast * (1.0 - dt / W.repeat_t);
        }
      }
    } else if (p1 === p2 && dt < W.repeat_t) {
      c -= W.same_key_new_finger * (1.0 - dt / W.repeat_t);
    }

    if (!cross) {
      for (let q = 0; q < pps.length; q++) {
        if (isCrossing(pps[q], pf[q], p2, f2)) {
          cross = true;
          break;
        }
      }
    }
  }

  c = (c / ps.length) * (ps.length === 1 ? 1.0 : 1.3);
  if (W.velocity) {
    const a1 = keyPos(pps[0]) - RELAXED[pf[0]];
    let v = 0.0;
    for (let i = 0; i < ps.length; i++) {
      const p2 = ps[i];
      const f2 = st[i];
      let sp = Math.abs(keyPos(p2) - (a1 + RELAXED[f2])) / (dt + 0.1) / FINGER_STRENGTH[f2];
      if (isBlack(p2)) sp /= BLACK_EASE[f2];
      v += sp;
    }
    c += (W.velocity * v) / ps.length;
  }

  c += speedCost(pps, pf, ps, st, dt, W);

  const a1 =
    pps.reduce((s, p, i) => s + (keyPos(p) - NATURAL_FINGER_OFFSETS[pf[i]]), 0) /
    pps.length;
  const a2 =
    ps.reduce((s, p, i) => s + (keyPos(p) - NATURAL_FINGER_OFFSETS[st[i]]), 0) /
    ps.length;
  const over =
    Math.abs(a2 - a1) -
    ((cross ? W.shift_cross : W.shift_base) + W.shift_speed * dt);
  if (over > 0) c += W.shift_cost * over;
  return c;
}

function partitions(ps: readonly number[], i: number = 0): Array<Array<[number, number]>> {
  if (i === ps.length) return [[]];
  const out: Array<Array<[number, number]>> = [];
  for (const length of [1, 2, 3]) {
    const j = i + length;
    if (j > ps.length) break;
    if (length > 1) {
      const shape = clusterShape(ps.slice(i, j));
      if (shape === null || (shape === 'blacks' && i !== 0)) continue;
    }
    for (const rest of partitions(ps, j)) {
      out.push([[i, j], ...rest]);
    }
  }
  return out;
}

function generateStates(
  given: ReadonlyArray<OneBasedFinger | undefined>,
  ps?: readonly number[]
): OneBasedFinger[][] {
  const k = given.length;
  let states: OneBasedFinger[][] = [];

  if (!ps) {
    states = k <= 5 ? combinations(FINGERS_1_TO_5, k) : [];
  } else {
    for (const part of partitions(ps)) {
      const m = part.length;
      if (m > 5) continue;
      for (const fs of combinations(FINGERS_1_TO_5, m)) {
        if (
          part[0][1] - part[0][0] === 2 &&
          clusterShape(ps.slice(part[0][0], part[0][1])) === 'blacks' &&
          fs[0] !== 1
        ) {
          continue;
        }
        const st: OneBasedFinger[] = [];
        for (let pi = 0; pi < part.length; pi++) {
          const [i, j] = part[pi];
          for (let q = i; q < j; q++) st.push(fs[pi]);
        }
        states.push(st);
      }
    }
  }

  if (states.length === 0) {
    states = [FINGERS_1_TO_5.slice(0, k)];
  }
  if (!given.some((g) => g !== undefined)) {
    return states;
  }

  const fixed = states.filter((st) =>
    given.every((g, i) => g === undefined || g === st[i])
  );
  if (fixed.length > 0) return fixed;

  const free: number[] = [];
  for (let i = 0; i < k; i++) if (given[i] === undefined) free.push(i);
  const left = FINGERS_1_TO_5.filter((f) => !given.includes(f));
  const pools =
    left.length >= free.length
      ? combinations(left, free.length)
      : product(FINGERS_1_TO_5, free.length);

  const out: OneBasedFinger[][] = [];
  for (const pool of pools) {
    const st = given.slice() as OneBasedFinger[];
    free.forEach((idx, pi) => {
      st[idx] = pool[pi];
    });
    out.push(st);
  }
  return out.length > 0 ? out : [given.map((g) => g ?? 1)];
}

/**
 * Plans optimal per-note fingering for one hand's chord groups using Hand-thesia's
 * beam search and figure recognition.
 */
export function planFingering(
  groups: readonly ChordGroup[],
  options: {
    vpitch?: (p: number) => number;
    hand?: HandSide;
    context?: readonly HandthesiaNote[];
    beam?: number;
    useFigures?: boolean;
    weights?: FingeringWeights;
    repair?: boolean;
  } = {}
): FingeringPlanResult {
  const result = new Map<number, OneBasedFinger>();
  const costs = new Map<number, number>();
  if (groups.length === 0) return { fingers: result, costs };

  const vp = options.vpitch ?? ((p: number) => p);
  const hand: HandSide = options.hand ?? (vp(60) !== 60 ? 'L' : 'R');
  const beamWidth = options.beam ?? BEAM;
  const W = options.weights ?? DEFAULT_WEIGHTS;
  const useFigures = options.useFigures ?? true;
  const repair = options.repair ?? false;

  const suggest = useFigures
    ? detectFigures(groups, hand, options.context, vp)
    : new Map();

  interface HeldItem {
    end: number;
    vpitch: number;
    finger: OneBasedFinger;
  }
  interface BeamEntry {
    cost: number;
    pf: OneBasedFinger[] | null;
    held: HeldItem[];
  }

  let beam: BeamEntry[] = [{ cost: 0.0, pf: null, held: [] }];
  const history: Array<Array<{ bi: number; st: OneBasedFinger[]; cost: number }>> = [];
  let prevPs: number[] | null = null;
  let prevStart: number | null = null;

  for (let gi = 0; gi < groups.length; gi++) {
    const { start, notes: ns } = groups[gi];
    const ps = ns.map((n) => vp(n.pitch));
    const given = ns.map((n) => n.finger);
    const sug = ns.map((n) => suggest.get(n.index));

    const splitIdx: number[] = [];
    for (let k = 1; k < ns.length; k++) {
      if (
        clusterShape([ps[k - 1], ps[k]]) === 'pair' &&
        smudgeLike([ns[k - 1], ns[k]])
      ) {
        splitIdx.push(k);
      }
    }

    const computeChordCosts = (candStates: OneBasedFinger[][]): number[] => {
      return candStates.map((st) => {
        let c = 0.0;
        for (let i = 0; i < ps.length; i++) {
          c += unaryCost(ps[i], st[i], W);
        }
        for (let i = 0; i < sug.length; i++) {
          const s = sug[i];
          if (!s) continue;
          const f = st[i];
          const match =
            typeof s.finger === 'number' ? s.finger === f : s.finger.has(f);
          if (!match) c += W.figure * s.weight;
        }
        for (const [i, j] of fingerRuns(st)) {
          if (j - i > 1) {
            c += clusterCost(ps.slice(i, j), st[i], ns.slice(i, j), W);
          }
        }
        for (let k = 1; k < st.length; k++) {
          if (st[k] === st[k - 1]) continue;
          c += chordPairCost(
            bridgeFrom(ps, st, k - 1),
            st[k - 1],
            ps[k],
            st[k],
            W
          );
        }
        for (const k of splitIdx) {
          if (st[k] !== st[k - 1]) c += W.smudge_split;
        }
        c += innerRoomCost(
          ps.map((p, i) => [p, st[i]]),
          W
        );
        for (let i = 0; i < st.length; i++) {
          for (let j = i + 2; j < st.length; j++) {
            const fl = st[i];
            const fh = st[j];
            if (fl < fh) {
              const rel = keyPos(ps[j]) - keyPos(ps[i]);
              if (rel > getMaxSpan(fl, fh)) {
                c += IMPOSSIBLE;
              }
              if (fl === 1 && fh === 5 && rel < 4.55) {
                c += 11.0 * (4.55 - rel);
              }
            }
          }
        }
        return c;
      });
    };

    let states = generateStates(given, ps);
    let local = computeChordCosts(states);

    if (repair && ns.length > 1 && given.some((g) => g !== undefined) && Math.min(...local) >= IMPOSSIBLE) {
      const idx = given
        .map((g, i) => (g !== undefined ? i : -1))
        .filter((i) => i >= 0);
      for (let drop = 1; drop <= idx.length; drop++) {
        let bestLocal = Infinity;
        let bestStates: OneBasedFinger[][] | null = null;
        let bestLocals: number[] | null = null;
        for (const out of combinations(idx, drop)) {
          const outSet = new Set(out);
          const g2 = given.map((g, i) => (outSet.has(i) ? undefined : g));
          const st2 = generateStates(g2, ps);
          const loc2 = computeChordCosts(st2);
          const minLoc2 = Math.min(...loc2);
          if (minLoc2 < IMPOSSIBLE && minLoc2 < bestLocal) {
            bestLocal = minLoc2;
            bestStates = st2;
            bestLocals = loc2;
          }
        }
        if (bestStates && bestLocals) {
          states = bestStates;
          local = bestLocals;
          break;
        }
      }
    }

    const dt = prevStart !== null ? start - prevStart : 1.0;
    const cand: Array<{ c: number; bi: number; si: number; keep: boolean }> = [];
    const transCache = new Map<string, number>();

    for (let bi = 0; bi < beam.length; bi++) {
      const { cost, pf, held } = beam[bi];
      const heldNow = held.filter((h) => h.end > start + W.held_tol);
      const heldMap = new Map<OneBasedFinger, Set<number>>();
      for (const h of heldNow) {
        let s = heldMap.get(h.finger);
        if (!s) {
          s = new Set();
          heldMap.set(h.finger, s);
        }
        s.add(h.vpitch);
      }

      const pfKey = pf ? pf.join(',') : '';

      for (let si = 0; si < states.length; si++) {
        const st = states[si];
        let c = cost + local[si];
        let keep = true;

        if (heldNow.length > 0) {
          let stealCount = 0;
          for (let k = 0; k < st.length; k++) {
            const heldPitches = heldMap.get(st[k]);
            if (heldPitches && !heldPitches.has(ps[k])) stealCount += 1;
          }
          c += W.steal * stealCount;

          const stSet = new Set(st);
          const rest = heldNow
            .filter((h) => !stSet.has(h.finger))
            .map((h) => [h.vpitch, h.finger] as [number, OneBasedFinger]);
          if (rest.length > 0) {
            const curPairs = ps.map((p, i) => [p, st[i]] as [number, OneBasedFinger]);
            const combined = [...rest, ...curPairs];
            let sc = shapeCost(combined) - shapeCost(curPairs);
            if (sc > W.steal * rest.length) {
              sc = W.steal * rest.length;
              keep = false;
            }
            c += Math.max(0.0, sc);
            if (keep) {
              c += innerRoomCost(combined, W) - innerRoomCost(curPairs, W);
            }
          }
        }

        if (pf !== null && prevPs !== null) {
          const cacheKey = `${pfKey}>${st.join(',')}`;
          let tc = transCache.get(cacheKey);
          if (tc === undefined) {
            tc = transitionCost(prevPs, pf, ps, st, dt, W);
            transCache.set(cacheKey, tc);
          }
          c += tc;
        }
        cand.push({ c, bi, si, keep });
      }
    }

    cand.sort((a, b) => a.c - b.c);
    const nextBeam: BeamEntry[] = [];
    const seen = new Set<string>();
    const stepHist: Array<{ bi: number; st: OneBasedFinger[]; cost: number }> = [];

    for (let ci = 0; ci < cand.length; ci++) {
      const { c, bi, si, keep } = cand[ci];
      const prev = beam[bi];
      const st = states[si];
      const stSet = new Set(st);
      const heldNow = keep
        ? prev.held.filter((h) => h.end > start + W.held_tol && !stSet.has(h.finger))
        : [];
      const heldKey = heldNow
        .map((h) => `${h.finger}:${h.vpitch}`)
        .sort()
        .join(';');
      const key = `${st.join(',')}|${heldKey}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const added: HeldItem[] = ns.map((n, k) => ({
        end: n.end,
        vpitch: ps[k],
        finger: st[k],
      }));
      nextBeam.push({
        cost: c,
        pf: st,
        held: [...heldNow, ...added],
      });
      stepHist.push({ bi, st, cost: c });
      if (nextBeam.length >= beamWidth) break;
    }

    history.push(stepHist);
    beam = nextBeam;
    prevPs = ps;
    prevStart = start;
  }

  let j = 0;
  for (let gi = groups.length - 1; gi >= 0; gi--) {
    const { bi, st, cost } = history[gi][j];
    const groupNotesList = groups[gi].notes;
    for (let k = 0; k < groupNotesList.length; k++) {
      result.set(groupNotesList[k].index, st[k]);
    }
    const prevCost = gi > 0 ? history[gi - 1][bi].cost : 0.0;
    const stepCost = Math.max(0.0, cost - prevCost);
    for (let k = 0; k < groupNotesList.length; k++) {
      costs.set(groupNotesList[k].index, stepCost);
    }
    j = bi;
  }

  return { fingers: result, costs };
}

/**
 * Convenience wrapper matching Hand-thesia's finger_hand / plan_with_slips:
 * filters slip notes, plans chord/melody fingerings (mirroring LH about D4),
 * and re-attaches slips to their host finger.
 */
export function fingerHand(
  notes: readonly HandthesiaNote[],
  options: {
    left?: boolean;
    beam?: number;
    context?: readonly HandthesiaNote[];
    weights?: FingeringWeights;
    repair?: boolean;
  } = {}
): Map<number, OneBasedFinger> {
  if (notes.length === 0) return new Map();
  const left = options.left ?? false;
  const vp = left ? mirrorPitch : undefined;
  const slips = findSlips(notes, vp);
  const rest = notes.filter((n) => !slips.has(n.index));
  const groups = groupNotes(rest, vp);
  const planned = planFingering(groups, {
    vpitch: vp,
    hand: left ? 'L' : 'R',
    context: options.context,
    beam: options.beam,
    weights: options.weights,
    repair: options.repair,
  });
  const out = new Map(planned.fingers);
  slips.forEach((host, slipIdx) => {
    const hostFinger = out.get(host.index);
    if (hostFinger !== undefined) {
      out.set(slipIdx, hostFinger);
    }
  });
  return out;
}
