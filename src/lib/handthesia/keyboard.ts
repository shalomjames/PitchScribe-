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

import type { ChordGroup, HandthesiaNote, OneBasedFinger } from './types';

export const MIRROR_SUM = 2 * 62; // reflect about D4: 124 - pitch

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);
const WHITE_IDX: Record<number, number> = { 0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6 };
const BLACK_POS: Record<number, number> = {
  1: 1 - 0.072,
  3: 2 + 0.072,
  6: 4 - 0.084,
  8: 5.0,
  10: 6 + 0.084,
};

export const NATURAL_FINGER_OFFSETS: Record<OneBasedFinger, number> = {
  1: 0,
  2: 1,
  3: 2,
  4: 3,
  5: 4,
};

export const WHITE_KEY_M = (6.5 / 7) * 0.0254;
export const PEAK_RATIO = 1.875;
export const DEFAULT_MAX_SPEED = 3.0;
export const HAND_SLACK = 1.5;
export const MOVE_SHARE = 0.75;
export const CHORD_TOL = 0.03;
export const RUN_SPLIT_T = 0.008;

export const SMUDGE_VEL = 0.7;
export const SMUDGE_LEN = 0.5;
export const SMUDGE_LEN_T = 0.15;
export const SMUDGE_TOL = 0.05;
export const SMUDGE_LATE_VEL = 0.6;
export const SMUDGE_LATE_T = 0.08;
export const SLIP_T = 0.4;
export const SLIP_VEL = 0.75;
export const SLIP_LEN_T = 0.15;
export const SLIP_HOLD_T = 0.03;

export type ClusterShape = 'pair' | 'triple' | 'blacks';

export function mod12(pitch: number): number {
  return ((pitch % 12) + 12) % 12;
}

export function isBlack(pitch: number): boolean {
  return BLACK_PCS.has(mod12(pitch));
}

function computeKeyPos(pitch: number): number {
  const octave = Math.floor(pitch / 12);
  const pc = pitch - octave * 12;
  const wi = WHITE_IDX[pc];
  return octave * 7 + (wi !== undefined ? wi + 0.5 : BLACK_POS[pc]);
}

const KEY_POS_CACHE = new Float64Array(384);
for (let p = -128; p < 256; p++) {
  KEY_POS_CACHE[p + 128] = computeKeyPos(p);
}

/** Horizontal position of a key's centre, in white-key widths. */
export function keyPos(pitch: number): number {
  if (pitch >= -128 && pitch < 256 && Number.isInteger(pitch)) {
    return KEY_POS_CACHE[pitch + 128];
  }
  return computeKeyPos(pitch);
}

export function mirrorPitch(pitch: number): number {
  return MIRROR_SUM - pitch;
}

/** Seconds to travel distWk white keys without exceeding top speed (m/s). */
export function travelTime(distWk: number, maxSpeed: number = DEFAULT_MAX_SPEED): number {
  return (PEAK_RATIO * Math.abs(distWk) * WHITE_KEY_M) / maxSpeed;
}

/** Thumb passing under (going up) or a finger passing over the thumb (going down). */
export function isCrossing(
  p1: number,
  f1: OneBasedFinger,
  p2: number,
  f2: OneBasedFinger
): boolean {
  const d = keyPos(p2) - keyPos(p1);
  return (
    (d > 0 && f2 === 1 && (f1 === 2 || f1 === 3 || f1 === 4)) ||
    (d < 0 && f1 === 1 && (f2 === 2 || f2 === 3 || f2 === 4))
  );
}

export function thumbPair(a: number, b: number): boolean {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (lo === hi) return false;
  if (isBlack(lo) !== isBlack(hi)) return false;
  if (!isBlack(lo)) {
    return hi - lo <= 2 && Math.abs(keyPos(hi) - keyPos(lo) - 1.0) < 1e-6;
  }
  return hi - lo === 2 || hi - lo === 3;
}

export function pinkyPair(a: number, b: number): boolean {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return (
    lo !== hi &&
    !isBlack(lo) &&
    !isBlack(hi) &&
    hi - lo <= 2 &&
    Math.abs(keyPos(hi) - keyPos(lo) - 1.0) < 1e-6
  );
}

export function clusterShape(ps: readonly number[]): ClusterShape | null {
  if (ps.length === 2) {
    const a = ps[0];
    const b = ps[1];
    if (b - a === 1) return 'pair';
    if (!isBlack(a) && !isBlack(b) && Math.abs(keyPos(b) - keyPos(a) - 1.0) < 1e-6) {
      return 'pair';
    }
    if (isBlack(a) && isBlack(b) && (b - a === 2 || b - a === 3)) {
      return 'blacks';
    }
    return null;
  }
  if (ps.length === 3) {
    const a = ps[0];
    const b = ps[1];
    const c = ps[2];
    if (b - a === 1 && c - b === 1 && isBlack(b)) return 'triple';
  }
  return null;
}

export function clusterOk(ps: readonly number[], f: OneBasedFinger): boolean {
  const shape = clusterShape(ps);
  return shape !== null && (shape !== 'blacks' || f === 1);
}

export function fingerRuns(st: readonly OneBasedFinger[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let i = 0;
  while (i < st.length) {
    let j = i + 1;
    while (j < st.length && st[j] === st[i]) {
      j += 1;
    }
    out.push([i, j]);
    i = j;
  }
  return out;
}

export function minFingers(ps: readonly number[]): number {
  const best = new Array<number>(ps.length + 1).fill(Infinity);
  best[0] = 0;
  for (let j = 1; j <= ps.length; j++) {
    for (const length of [1, 2, 3]) {
      const i = j - length;
      if (i < 0) break;
      const shape = length > 1 ? clusterShape(ps.slice(i, j)) : 'one';
      if (shape === null || (shape === 'blacks' && i !== 0)) continue;
      best[j] = Math.min(best[j], best[i] + 1);
    }
  }
  return best[ps.length];
}

export function thumbBridge(a: number, b: number): boolean {
  return thumbPair(a, b) && isBlack(a) && isBlack(b);
}

export function bridgeFrom(
  ps: readonly number[],
  fs: readonly OneBasedFinger[],
  k: number
): number {
  if (
    fs[k] === 1 &&
    k > 0 &&
    fs[k - 1] === 1 &&
    thumbBridge(ps[k - 1], ps[k])
  ) {
    return ps[k - 1];
  }
  return ps[k];
}

function dur(n: HandthesiaNote): number {
  return n.end - n.start;
}

export function smudgeLike(ns: readonly HandthesiaNote[], late: boolean = false): boolean {
  if (ns.length < 2) return false;
  let main = ns[0];
  let mv = main.velocity ?? 64;
  let md = dur(main);
  for (let i = 1; i < ns.length; i++) {
    const cur = ns[i];
    const v = cur.velocity ?? 64;
    const d = dur(cur);
    if (v > mv || (v === mv && d > md)) {
      main = cur;
      mv = v;
      md = d;
    }
  }
  for (let i = 0; i < ns.length; i++) {
    const n = ns[i];
    if (n === main) continue;
    const v = n.velocity ?? 64;
    const d = dur(n);
    const ok = late
      ? (v <= SMUDGE_LATE_VEL * mv && d <= md) ||
        (d <= SMUDGE_LATE_T && d <= SMUDGE_LEN * md)
      : v <= SMUDGE_VEL * mv || (d <= SMUDGE_LEN_T && d <= SMUDGE_LEN * md);
    if (!ok) return false;
  }
  return true;
}

function lowerBound(arr: readonly number[], target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Finds slip notes (noteIndex -> hostNote) played by a finger slipping onto a neighbouring key.
 */
export function findSlips(
  notes: readonly HandthesiaNote[],
  vpitch?: (p: number) => number
): Map<number, HandthesiaNote> {
  const vp = vpitch ?? ((p: number) => p);
  const ns = notes.slice().sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  const starts = ns.map((n) => n.start);
  const rawOut = new Map<number, HandthesiaNote>();
  const riders = new Map<number, HandthesiaNote[]>();

  for (let idx = 0; idx < ns.length; idx++) {
    const n = ns[idx];
    const nv = n.velocity ?? 64;
    const nd = dur(n);
    let best: HandthesiaNote | null = null;
    let bestV = -1;
    let bestD = -1;

    const lo = lowerBound(starts, n.start - SLIP_T);
    const hi = lowerBound(starts, n.start - SMUDGE_TOL);

    for (let mi = lo; mi < hi; mi++) {
      const m = ns[mi];
      if (
        m.index === n.index ||
        rawOut.has(m.index) ||
        m.end <= n.start ||
        n.end > m.end + SLIP_HOLD_T
      ) {
        continue;
      }
      const pair = [vp(m.pitch), vp(n.pitch)].sort((a, b) => a - b);
      if (clusterShape(pair) !== 'pair') continue;

      const mv = m.velocity ?? 64;
      const md = dur(m);
      const quiet = nv <= SLIP_VEL * mv;
      const short = nd <= SLIP_LEN_T && nd <= SMUDGE_LEN * md;
      if (!(quiet && short) || n.start - m.start <= SMUDGE_TOL) continue;

      const riderNotes = riders.get(m.index) ?? [];
      const keys = [vp(m.pitch), ...riderNotes.map((r) => vp(r.pitch)), vp(n.pitch)].sort(
        (a, b) => a - b
      );
      const shape = clusterShape(keys);
      if (shape !== 'pair' && shape !== 'triple') continue;

      if (n.finger !== undefined && m.finger !== undefined && n.finger !== m.finger) {
        continue;
      }
      if (best === null || mv > bestV || (mv === bestV && md > bestD)) {
        best = m;
        bestV = mv;
        bestD = md;
      }
    }

    if (best !== null) {
      rawOut.set(n.index, best);
      let rList = riders.get(best.index);
      if (!rList) {
        rList = [];
        riders.set(best.index, rList);
      }
      rList.push(n);
    }
  }

  const out = new Map<number, HandthesiaNote>();
  rawOut.forEach((m, k) => {
    if (!rawOut.has(m.index)) {
      out.set(k, m);
    }
  });
  return out;
}

function isNextInRun(group: readonly HandthesiaNote[], n: HandthesiaNote): boolean {
  if (group.length !== 1) return false;
  const prev = group[0];
  const dPitch = Math.abs(n.pitch - prev.pitch);
  return n.start - prev.start >= RUN_SPLIT_T && dPitch >= 1 && dPitch <= 2;
}

/**
 * Groups simultaneously struck notes into chords, ordered by vpitch (so fingers rise along the chord).
 */
export function groupNotes(
  notes: readonly HandthesiaNote[],
  vpitch?: (p: number) => number,
  tolerance: number = CHORD_TOL
): ChordGroup[] {
  const vp = vpitch ?? ((p: number) => p);
  const sorted = notes.slice().sort((a, b) => a.start - b.start || a.pitch - b.pitch);

  const smudgeOf = (group: readonly HandthesiaNote[], n: HandthesiaNote): boolean => {
    if (n.start - group[0].start > SMUDGE_TOL) return false;
    return group.some((m) => {
      const pair = [vp(m.pitch), vp(n.pitch)].sort((a, b) => a - b);
      return clusterShape(pair) === 'pair' && smudgeLike([m, n], true);
    });
  };

  const groups: Array<{ start: number; notes: HandthesiaNote[] }> = [];
  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    const last = groups[groups.length - 1];
    if (
      last &&
      ((n.start - last.start <= tolerance && !isNextInRun(last.notes, n)) ||
        smudgeOf(last.notes, n))
    ) {
      last.notes.push(n);
    } else {
      groups.push({ start: n.start, notes: [n] });
    }
  }

  return groups.map(({ start, notes: ns }) => {
    const ordered = ns.slice().sort((a, b) => vp(a.pitch) - vp(b.pitch));
    while (ordered.length > 5 && minFingers(ordered.map((n) => vp(n.pitch))) > 5) {
      ordered.splice(Math.floor(ordered.length / 2), 1);
    }
    return { start, notes: ordered };
  });
}

export function rangeGap(a: readonly [number, number], b: readonly [number, number]): number {
  return Math.max(0.0, b[0] - a[1], a[0] - b[1]);
}
