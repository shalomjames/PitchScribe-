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

import { isBlack, keyPos, MIRROR_SUM, mod12 } from './keyboard';
import type { ChordGroup, FingerSuggestion, HandSide, HandthesiaNote, OneBasedFinger } from './types';

export const TRILL_GAP_T = 0.24;
export const TRILL_CHORD_T = 0.035;
export const TRILL_MIN_NOTES = 6;
export const TRILL_NEAR = 7;

export const W_SCALE = 0.75;
export const W_CHROM = 3.0;
export const W_ARP = 5.0;
export const W_OCT = 4.0;
export const W_THIRDS = 3.0;
export const W_SIXTHS = 2.0;
export const W_REP = 1.5;
export const W_TRILL = 2.0;
export const W_SCALE_LONG = 3.0;
export const SCALE_LONG = 9;
export const W_REP_LEAP = 25.0;
export const W_REP_RUN = 6.0;
export const FIGURE_GAP = 0.6;
export const INNER_HELD_T = 0.05;
export const INNER_LOOKBACK_T = 4.0;

const PC: Record<string, number> = {
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
};

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const HARM = [0, 2, 3, 5, 7, 8, 11];
const NAT = [0, 2, 3, 5, 7, 8, 10];
const MELU = [0, 2, 3, 5, 7, 9, 11];

const MAJ_NAME: Record<number, string> = {
  0: 'C',
  1: 'Db',
  2: 'D',
  3: 'Eb',
  4: 'E',
  5: 'F',
  6: 'F#',
  7: 'G',
  8: 'Ab',
  9: 'A',
  10: 'Bb',
  11: 'B',
};

const MIN_NAME: Record<number, string> = {
  0: 'C',
  1: 'C#',
  2: 'D',
  3: 'Eb',
  4: 'E',
  5: 'F',
  6: 'F#',
  7: 'G',
  8: 'G#',
  9: 'A',
  10: 'Bb',
  11: 'B',
};

const THUMBS: Record<string, [string, string]> = {
  'C:maj': ['C F', 'C G'],
  'G:maj': ['G C', 'G D'],
  'D:maj': ['D G', 'D A'],
  'A:maj': ['A D', 'A E'],
  'E:maj': ['E A', 'E B'],
  'B:maj': ['B E', 'E B'],
  'F#:maj': ['B F', 'B F'],
  'Db:maj': ['F C', 'F C'],
  'Ab:maj': ['C F', 'C G'],
  'Eb:maj': ['F C', 'G D'],
  'Bb:maj': ['C F', 'D A'],
  'F:maj': ['F C', 'C F'],
  'A:min': ['A D', 'A E'],
  'E:min': ['E A', 'E B'],
  'B:min': ['B E', 'E B'],
  'F#:min': ['A D', 'B F'],
  'C#:min': ['E A', 'E C'],
  'G#:min': ['B E', 'B G'],
  'Eb:min': ['F B', 'F B'],
  'Bb:min': ['C F', 'C F'],
  'F:min': ['F C', 'C F'],
  'C:min': ['C F', 'C G'],
  'G:min': ['G C', 'G D'],
  'D:min': ['D G', 'D A'],
};

const MEL_UP: Record<string, [string, string]> = {
  'Eb:min': ['F C', 'F C'],
  'G#:min': ['B F', 'B G'],
  'F#:min': ['A D#', 'B F'],
  'C#:min': ['E A#', 'E C'],
};

const MEL_DOWN: Record<string, [string, string]> = {
  'Eb:min': ['F B', 'F B'],
  'G#:min': ['E B', 'B E'],
  'F#:min': ['A D', 'B E'],
  'C#:min': ['E A', 'E B'],
};

const KK_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function parsePcs(spec: string): Set<number> {
  return new Set(spec.split(' ').map((tok) => PC[tok]));
}

export function keyScale(
  keyName: string,
  mode: 'maj' | 'min',
  melodic: boolean = false
): [number[], number[]] {
  const t = PC[keyName];
  if (mode === 'maj') {
    const s = MAJOR.map((x) => (t + x) % 12).sort((a, b) => a - b);
    return [s, s];
  }
  if (melodic) {
    return [
      MELU.map((x) => (t + x) % 12).sort((a, b) => a - b),
      NAT.map((x) => (t + x) % 12).sort((a, b) => a - b),
    ];
  }
  const s = HARM.map((x) => (t + x) % 12).sort((a, b) => a - b);
  return [s, s];
}

function pearsonCorr(a: readonly number[], b: readonly number[]): number {
  const ma = a.reduce((s, x) => s + x, 0) / 12;
  const mb = b.reduce((s, x) => s + x, 0) / 12;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < 12; i++) {
    const xa = a[i] - ma;
    const yb = b[i] - mb;
    num += xa * yb;
    da += xa * xa;
    db += yb * yb;
  }
  const den = Math.sqrt(da * db) || 1.0;
  return num / den;
}

export function findKey(
  runPcs: ReadonlySet<number>,
  contextHist: readonly number[],
  first?: number,
  last?: number
): { name: string; mode: 'maj' | 'min'; melodic: boolean } | null {
  let bestScore = -Infinity;
  let bestRes: { name: string; mode: 'maj' | 'min'; melodic: boolean } | null = null;

  for (let t = 0; t < 12; t++) {
    const modes: Array<{ mode: 'maj' | 'min'; prof: readonly number[] }> = [
      { mode: 'maj', prof: KK_MAJ },
      { mode: 'min', prof: KK_MIN },
    ];
    for (const { mode, prof } of modes) {
      const forms: Array<{ scale: Set<number>; mel: boolean }> =
        mode === 'maj'
          ? [{ scale: new Set(MAJOR.map((x) => (t + x) % 12)), mel: false }]
          : [
              { scale: new Set(HARM.map((x) => (t + x) % 12)), mel: false },
              {
                scale: new Set([
                  ...MELU.map((x) => (t + x) % 12),
                  ...NAT.map((x) => (t + x) % 12),
                ]),
                mel: true,
              },
            ];

      for (const { scale, mel } of forms) {
        let subset = true;
        runPcs.forEach((pc) => {
          if (!scale.has(pc)) subset = false;
        });
        if (!subset) continue;

        const rot = prof.map((_, i) => prof[(((i - t) % 12) + 12) % 12]);
        let s = pearsonCorr(contextHist, rot);
        s += 0.15 * ((first === t ? 1 : 0) + (last === t ? 1 : 0));
        if (mel) s -= 0.05;

        if (bestRes === null || s > bestScore) {
          bestScore = s;
          bestRes = {
            name: mode === 'maj' ? MAJ_NAME[t] : MIN_NAME[t],
            mode,
            melodic: mel,
          };
        }
      }
    }
  }
  return bestRes;
}

function thumbSets(
  keyId: string,
  hand: HandSide,
  melodic: boolean
): [Set<number>, Set<number>] {
  const h = hand === 'R' ? 0 : 1;
  if (melodic && MEL_UP[keyId]) {
    return [parsePcs(MEL_UP[keyId][h]), parsePcs(MEL_DOWN[keyId][h])];
  }
  const base = parsePcs(THUMBS[keyId][h]);
  return [base, base];
}

export function scaleFingering(
  ps: readonly number[],
  thumbsUp: ReadonlySet<number>,
  hand: HandSide,
  thumbsDown: ReadonlySet<number>,
  scales: readonly [number[], number[]],
  opening: boolean = true
): Array<OneBasedFinger | null> {
  const n = ps.length;
  const goingUp = ps.map((_, i) => (i + 1 < n ? ps[i + 1] > ps[i] : ps[i] > ps[i - 1]));
  const arriveUp = ps.map((_, i) => (i > 0 ? ps[i] > ps[i - 1] : goingUp[0]));
  const allPcs = Array.from(new Set(ps.map((p) => mod12(p)))).sort((a, b) => a - b);
  const unionThumbs = new Set<number>([...thumbsUp, ...thumbsDown]);
  const [upPcs, dnPcs] = scales;

  const steps = (
    pc: number,
    pcsIn: readonly number[],
    thumbs: ReadonlySet<number>,
    direction: number,
    skipSelf: boolean = false
  ): number | null => {
    const pcs = pcsIn.includes(pc)
      ? pcsIn
      : Array.from(new Set([...pcsIn, pc])).sort((a, b) => a - b);
    const k = pcs.indexOf(pc);
    const len = pcs.length;
    for (let s = skipSelf ? 1 : 0; s < 8; s++) {
      const idx = (((k + direction * s) % len) + len) % len;
      if (thumbs.has(pcs[idx])) return s;
    }
    return null;
  };

  const out = new Array<OneBasedFinger | null>(n).fill(null);
  if (opening && hand === 'R' && n > 1 && goingUp[0] && !thumbsUp.has(mod12(ps[0]))) {
    let k = 0;
    while (
      k < n &&
      k < 3 &&
      !thumbsUp.has(mod12(ps[k])) &&
      (k === 0 || ps[k] > ps[k - 1])
    ) {
      out[k] = (2 + k) as OneBasedFinger;
      k += 1;
    }
  }

  for (let i = 0; i < n; i++) {
    if (out[i] !== null) continue;
    const pc = mod12(ps[i]);
    const up = arriveUp[i];
    const pcs = up ? upPcs : dnPcs;
    const thumbs = up ? thumbsUp : thumbsDown;
    const top = i > 0 && i < n - 1 && ps[i - 1] < ps[i] && ps[i] > ps[i + 1];
    const bot = i > 0 && i < n - 1 && ps[i - 1] > ps[i] && ps[i] < ps[i + 1];

    let k: number | null;
    if (hand === 'R') {
      if (top && out[i - 1] !== null) {
        out[i] = Math.min(5, (out[i - 1] as number) + 1) as OneBasedFinger;
        continue;
      }
      k = steps(pc, pcs, thumbs, -1);
      if (k === null || k > 4) {
        k = steps(pc, allPcs, unionThumbs, -1);
      }
    } else {
      if (bot && out[i - 1] !== null) {
        out[i] = Math.min(5, (out[i - 1] as number) + 1) as OneBasedFinger;
        continue;
      }
      if (i === 0 && goingUp[0] && opening) {
        k = steps(pc, upPcs, thumbsUp, +1, true);
      } else {
        k = steps(pc, pcs, thumbs, +1);
        if (k === null || k > 4) {
          k = steps(pc, allPcs, unionThumbs, +1);
        }
      }
    }
    out[i] = k === null || k > 4 ? null : ((1 + k) as OneBasedFinger);
  }
  return out;
}

const CHROM_R: Record<number, OneBasedFinger> = {
  0: 2,
  1: 3,
  2: 1,
  3: 3,
  4: 1,
  5: 2,
  6: 3,
  7: 1,
  8: 3,
  9: 1,
  10: 3,
  11: 1,
};

const CHROM_L: Record<number, OneBasedFinger> = {
  0: 1,
  1: 3,
  2: 1,
  3: 3,
  4: 2,
  5: 1,
  6: 3,
  7: 1,
  8: 3,
  9: 1,
  10: 3,
  11: 2,
};

export function chromaticFingering(ps: readonly number[], hand: HandSide): OneBasedFinger[] {
  const m = hand === 'R' ? CHROM_R : CHROM_L;
  const f = ps.map((p) => m[mod12(p)]);
  const n = ps.length;
  for (let i = 0; i < n; i++) {
    const peak = i > 0 && i < n - 1 && ps[i - 1] < ps[i] && ps[i] > ps[i + 1];
    if (hand === 'R' && peak && mod12(ps[i]) === 0) {
      if (f[i - 1] === 4 || mod12(ps[i - 1]) === 11) f[i] = 5;
    }
  }
  // start_thumb rule ("thumb")
  const vps = ps.map((p) => (hand === 'R' ? p : MIRROR_SUM - p));
  const lo = Math.min(...vps);
  const loPc = mod12(hand === 'R' ? lo : MIRROR_SUM - lo);
  if (!isBlack(lo) && m[loPc] !== 1) {
    for (let i = 0; i < vps.length; i++) {
      if (vps[i] === lo) f[i] = 1;
    }
  }
  return f;
}

const ARP: Record<string, [string, OneBasedFinger, string, OneBasedFinger]> = {
  'C:maj': ['C1 E2 G3', 1, 'C1 G2 E4', 5],
  'A:min': ['A1 C2 E3', 1, 'A1 E2 C4', 5],
  'F:maj': ['F1 A2 C3', 1, 'F1 C2 A4', 5],
  'D:min': ['D1 F2 A3', 1, 'D1 A2 F4', 5],
  'Bb:maj': ['D1 F2 Bb4', 2, 'F1 D2 Bb3', 3],
  'G:min': ['G1 Bb2 D3', 1, 'G1 D2 Bb4', 5],
  'Eb:maj': ['G1 Bb2 Eb4', 2, 'G1 Eb2 Bb4', 3],
  'C:min': ['C1 Eb2 G3', 1, 'C1 G2 Eb4', 5],
  'Ab:maj': ['C1 Eb2 Ab4', 2, 'C1 Ab2 Eb4', 3],
  'F:min': ['F1 Ab2 C3', 1, 'F1 C2 Ab4', 5],
  'Db:maj': ['F1 Ab2 Db4', 2, 'F1 Db2 Ab4', 2],
  'Bb:min': ['F1 Bb2 Db3', 2, 'F1 Db2 Bb3', 3],
  'F#:maj': ['F#1 Bb2 Db3', 1, 'F#1 Db2 Bb3', 5],
  'Eb:min': ['Eb1 F#2 Bb3', 1, 'Eb1 Bb2 F#4', 5],
  'B:maj': ['B1 Eb2 F#3', 1, 'B1 F#2 Eb3', 5],
  'G#:min': ['B1 Eb2 G#4', 2, 'B1 G#2 Eb4', 3],
  'E:maj': ['E1 G#2 B3', 1, 'E1 B2 G#3', 5],
  'C#:min': ['E1 G#2 C#4', 2, 'E1 C#2 G#4', 3],
  'A:maj': ['A1 C#2 E3', 1, 'A1 E2 C#3', 5],
  'F#:min': ['A1 C#2 F#4', 2, 'A1 F#2 C#4', 3],
  'D:maj': ['D1 F#2 A3', 1, 'D1 A2 F#3', 5],
  'B:min': ['B1 D2 F#3', 1, 'B1 F#2 D4', 5],
  'G:maj': ['G1 B2 D3', 1, 'G1 D2 B4', 5],
  'E:min': ['E1 G2 B3', 1, 'E1 B2 G4', 5],
};

const TRIADS: Record<string, 'maj' | 'min' | 'dim' | 'aug'> = {
  '0,4,7': 'maj',
  '0,3,7': 'min',
  '0,3,6': 'dim',
  '0,4,8': 'aug',
};

const SEVENTHS: Record<string, 'dom7' | 'maj7' | 'min7' | 'dim7' | 'hdim7' | 'minmaj7'> = {
  '0,4,7,10': 'dom7',
  '0,4,7,11': 'maj7',
  '0,3,7,10': 'min7',
  '0,3,6,9': 'dim7',
  '0,3,6,10': 'hdim7',
  '0,3,7,11': 'minmaj7',
};

function chordOf(pcs: ReadonlySet<number>): { root: number; kind: string } | null {
  const sortedRoots = Array.from(pcs).sort((a, b) => a - b);
  for (const r of sortedRoots) {
    const rel = sortedRoots
      .map((p) => (((p - r) % 12) + 12) % 12)
      .sort((a, b) => a - b)
      .join(',');
    if (TRIADS[rel]) return { root: r, kind: TRIADS[rel] };
    if (SEVENTHS[rel]) return { root: r, kind: SEVENTHS[rel] };
  }
  return null;
}

function parseFmap(spec: string): Map<number, OneBasedFinger> {
  const out = new Map<number, OneBasedFinger>();
  for (const tok of spec.split(' ')) {
    const f = parseInt(tok.slice(-1), 10) as OneBasedFinger;
    const pc = PC[tok.slice(0, -1)];
    out.set(pc, f);
  }
  return out;
}

function cyclicCost(
  orderPcs: readonly number[],
  fmap: ReadonlyMap<number, OneBasedFinger>
): number {
  let c = 0.0;
  const fs = orderPcs.map((p) => fmap.get(p) as OneBasedFinger);
  const ivs = orderPcs.map((_, k) =>
    (((orderPcs[(k + 1) % orderPcs.length] - orderPcs[k]) % 12) + 12) % 12
  );
  const comfyMap: Record<string, number> = {
    '1,2': 4,
    '2,3': 3,
    '3,4': 2,
    '2,4': 5,
    '1,3': 7,
  };
  for (let k = 0; k < fs.length - 1; k++) {
    const lim = comfyMap[`${fs[k]},${fs[k + 1]}`] ?? 4;
    c += 0.6 * Math.max(0, ivs[k] - lim);
  }
  const cross = ivs[ivs.length - 1];
  c += 0.5 * Math.max(0, cross - 3) + (cross > 5 ? 0.8 : 0.0);
  if (isBlack(orderPcs[0])) c += 1.5;
  if (fs.includes(4)) c += 0.3;
  return c;
}

function arpeggioMap(
  pcsOrder: readonly number[],
  vp: (p: number) => number
): Map<number, OneBasedFinger> | null {
  const pcs = Array.from(new Set(pcsOrder)).sort((a, b) => a - b);
  if (pcs.length !== 3 && pcs.length !== 4) return null;
  const frame = pcs.slice().sort((a, b) => vp(a + 60) - vp(b + 60));
  let bestCost = Infinity;
  let bestMap: Map<number, OneBasedFinger> | null = null;
  const fingerOpts: OneBasedFinger[][] =
    frame.length === 3 ? [[1, 2, 3], [1, 2, 4]] : [[1, 2, 3, 4]];

  for (let s = 0; s < frame.length; s++) {
    const rot = [...frame.slice(s), ...frame.slice(0, s)];
    for (const fingers of fingerOpts) {
      const fmap = new Map<number, OneBasedFinger>();
      const orderFrame: number[] = [];
      const orderFrameMap = new Map<number, OneBasedFinger>();
      for (let i = 0; i < rot.length; i++) {
        fmap.set(rot[i], fingers[i]);
        const fpc = mod12(vp(rot[i] + 60));
        orderFrame.push(fpc);
        orderFrameMap.set(fpc, fingers[i]);
      }
      const c = cyclicCost(orderFrame, orderFrameMap);
      if (c < bestCost) {
        bestCost = c;
        bestMap = fmap;
      }
    }
  }
  return bestMap;
}

function arpFingers(
  sp: readonly number[],
  hand: HandSide,
  root: number,
  kind: string,
  pcs: ReadonlySet<number>,
  vp: (p: number) => number
): Array<OneBasedFinger | null> | null {
  const n = sp.length;
  let fmap: Map<number, OneBasedFinger> | null = null;
  let start: OneBasedFinger | null = null;

  if (kind === 'maj' || kind === 'min') {
    const name = (kind === 'maj' ? MAJ_NAME : MIN_NAME)[root];
    const alt: Record<string, string> = {
      Db: 'C#',
      'C#': 'Db',
      'F#': 'Gb',
      Eb: 'D#',
      Ab: 'G#',
      'G#': 'Ab',
      Bb: 'A#',
    };
    const key = ARP[`${name}:${kind}`]
      ? `${name}:${kind}`
      : `${alt[name] ?? name}:${kind}`;
    if (ARP[key] && mod12(sp[0]) === root) {
      const [rh, rs, lh, ls] = ARP[key];
      if (hand === 'R') {
        fmap = parseFmap(rh);
        start = rs;
      } else {
        fmap = parseFmap(lh);
        start = ls;
      }
    }
  }
  if (fmap === null && pcs.size === 4 && mod12(sp[0]) === root) {
    const order = Array.from(pcs).sort(
      (a, b) => (((a - root) % 12) + 12) % 12 - ((((b - root) % 12) + 12) % 12)
    );
    const m: OneBasedFinger[] = hand === 'R' ? [1, 2, 3, 4] : [1, 4, 3, 2];
    fmap = new Map<number, OneBasedFinger>();
    order.forEach((p, k) => fmap!.set(p, m[k]));
    start = hand === 'R' ? 1 : 5;
  }
  if (fmap === null) {
    fmap = arpeggioMap(Array.from(pcs).sort((a, b) => a - b), vp);
    if (fmap === null) return null;
  }

  const f: Array<OneBasedFinger | null> = sp.map((p) => fmap!.get(mod12(p)) ?? null);
  for (let i = 0; i < n; i++) {
    const peak =
      (i > 0 && i < n - 1 && sp[i - 1] < sp[i] && sp[i] > sp[i + 1]) ||
      (i === n - 1 && n > 1 && sp[i] > sp[i - 1]);
    const low =
      (i > 0 && i < n - 1 && sp[i - 1] > sp[i] && sp[i] < sp[i + 1]) ||
      (i === n - 1 && n > 1 && sp[i] < sp[i - 1]);
    if (hand === 'R' && peak && f[i] === 1) f[i] = 5;
    if (hand === 'L' && low && f[i] === 1) f[i] = 5;
  }
  const rising = n > 1 && sp[1] > sp[0];
  if (start !== null && rising) {
    f[0] = start;
  } else if (
    n > 1 &&
    f[0] === 1 &&
    ((hand === 'R' && !rising) || (hand === 'L' && rising))
  ) {
    f[0] = 5;
  }
  return f;
}

function octavePair(lo: number, hi: number, hand: HandSide): [OneBasedFinger, OneBasedFinger] {
  if (hand === 'R') {
    return [1, isBlack(hi) ? 4 : 5];
  }
  return [isBlack(lo) ? 4 : 5, 1];
}

function buildHist(notes: readonly HandthesiaNote[], t0: number, t1: number): number[] {
  const h = new Array<number>(12).fill(0);
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.end > t0 && n.start < t1) {
      h[mod12(n.pitch)] += Math.min(1.0, n.end - n.start) + 0.1;
    }
  }
  return h;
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

/** Finds trills across all notes (used by handSplit to keep trills in one hand). */
export function findTrills(notes: readonly HandthesiaNote[]): HandthesiaNote[][] {
  const onsets = notes.slice().sort((a, b) => a.start - b.start);
  const starts = onsets.map((n) => n.start);

  const inChord = (n: HandthesiaNote): boolean => {
    let near = 0;
    let i = lowerBound(starts, n.start - TRILL_CHORD_T);
    while (i < onsets.length && starts[i] <= n.start + TRILL_CHORD_T) {
      const m = onsets[i];
      if (m.index !== n.index && Math.abs(m.pitch - n.pitch) <= TRILL_NEAR) {
        near += 1;
      }
      i += 1;
    }
    return near >= 2;
  };

  const byPitch = new Map<number, HandthesiaNote[]>();
  for (const n of notes) {
    if (!inChord(n)) {
      let arr = byPitch.get(n.pitch);
      if (!arr) {
        arr = [];
        byPitch.set(n.pitch, arr);
      }
      arr.push(n);
    }
  }

  const runs = (seq: readonly HandthesiaNote[]): HandthesiaNote[][] => {
    const out: HandthesiaNote[][] = [];
    let run: HandthesiaNote[] = [];
    for (let i = 0; i <= seq.length; i++) {
      const n = i < seq.length ? seq[i] : null;
      if (
        n !== null &&
        run.length > 0 &&
        n.pitch !== run[run.length - 1].pitch &&
        n.start - run[run.length - 1].start > TRILL_CHORD_T &&
        n.start - run[run.length - 1].start <= TRILL_GAP_T
      ) {
        run.push(n);
        continue;
      }
      if (run.length >= TRILL_MIN_NOTES) out.push(run);
      run = n !== null ? [n] : [];
    }
    return out;
  };

  const found: HandthesiaNote[][] = [];
  const pitches = Array.from(byPitch.keys()).sort((a, b) => a - b);
  for (const p of pitches) {
    for (const q of [p + 1, p + 2]) {
      const qb = byPitch.get(q);
      if (qb) {
        const merged = [...(byPitch.get(p) ?? []), ...qb].sort(
          (a, b) => a.start - b.start || a.pitch - b.pitch
        );
        found.push(...runs(merged));
      }
    }
  }
  found.sort((a, b) => b.length - a.length);
  const used = new Set<number>();
  const out: HandthesiaNote[][] = [];
  for (const run of found) {
    for (const r of runs(run.filter((n) => !used.has(n.index)))) {
      r.forEach((n) => used.add(n.index));
      out.push(r);
    }
  }
  out.sort((a, b) => a[0].start - b[0].start);
  return out;
}

const STRONG_TRILL_LO: ReadonlySet<OneBasedFinger> = new Set([1, 2, 3]);
const STRONG_TRILL_HI: ReadonlySet<OneBasedFinger> = new Set([2, 3, 4]);
const OCT_FLEX: ReadonlySet<OneBasedFinger> = new Set([4, 5]);

/**
 * Recognizes idiomatic piano figures (scales, chromatic runs, arpeggios, repeated notes,
 * trills, octaves, thirds, sixths) and returns soft fingering suggestions.
 */
export function detectFigures(
  groups: readonly ChordGroup[],
  hand: HandSide,
  context?: readonly HandthesiaNote[],
  vpitch?: (p: number) => number
): Map<number, FingerSuggestion> {
  const vp = vpitch ?? ((p: number) => p);
  const ctxNotes = context ?? groups.flatMap((g) => g.notes);
  const out = new Map<number, FingerSuggestion>();

  const put = (
    n: HandthesiaNote,
    f: OneBasedFinger | ReadonlySet<OneBasedFinger> | null,
    w: number
  ) => {
    if (f === null) return;
    if (typeof f === 'number' && (f < 1 || f > 5)) return;
    const old = out.get(n.index);
    if (!old || w > old.weight) {
      out.set(n.index, { finger: f, weight: w });
    }
  };

  // --- Single-note runs
  const singles: number[][] = [];
  let cur: number[] = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const { start: t, notes: ns } = groups[gi];
    if (ns.length === 1 && (cur.length === 0 || t - groups[cur[cur.length - 1]].start <= FIGURE_GAP)) {
      cur.push(gi);
    } else {
      if (cur.length > 1) singles.push(cur);
      cur = ns.length === 1 ? [gi] : [];
    }
  }
  if (cur.length > 1) singles.push(cur);

  for (const run of singles) {
    const notes = run.map((g) => groups[g].notes[0]);
    const ps = notes.map((n) => n.pitch);
    const ts = notes.map((n) => n.start);
    const g0 = run[0];
    const carriesOn =
      g0 > 0 &&
      ts[0] - groups[g0 - 1].start <= FIGURE_GAP &&
      groups[g0 - 1].notes.some((n) => {
        const d = Math.abs(n.pitch - ps[0]);
        return d >= 1 && d <= 2;
      });

    detectRepeatedAndTrills(notes, ps, ts, hand, put);
    detectStepwise(notes, ps, ts, hand, ctxNotes, put, carriesOn);
    detectArpeggios(notes, ps, hand, vp, put);
    detectBrokenOctaves(notes, ps, hand, put);
  }

  // --- Double notes (thirds, sixths)
  const dyads: number[][] = [];
  cur = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const { start: t, notes: ns } = groups[gi];
    if (ns.length === 2 && (cur.length === 0 || t - groups[cur[cur.length - 1]].start <= FIGURE_GAP)) {
      cur.push(gi);
    } else {
      if (cur.length > 0) dyads.push(cur);
      cur = ns.length === 2 ? [gi] : [];
    }
  }
  if (cur.length > 0) dyads.push(cur);
  for (const run of dyads) {
    const pairs = run.map(
      (g) => groups[g].notes.slice().sort((a, b) => a.pitch - b.pitch) as [HandthesiaNote, HandthesiaNote]
    );
    detectDoubleNotes(pairs, hand, ctxNotes, put);
  }

  // --- Octaves
  const octs: Array<[number, HandthesiaNote[]]> = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const ns = groups[gi].notes;
    if (ns.length >= 2) {
      const s = ns.slice().sort((a, b) => a.pitch - b.pitch);
      if (s[s.length - 1].pitch - s[0].pitch === 12) {
        octs.push([gi, s]);
      }
    }
  }
  const inRun = new Set<number>();
  for (let k = 0; k + 1 < octs.length; k++) {
    const g1 = octs[k][0];
    const g2 = octs[k + 1][0];
    if (g2 === g1 + 1 && groups[g2].start - groups[g1].start <= FIGURE_GAP) {
      inRun.add(g1);
      inRun.add(g2);
    }
  }
  for (const [gi, s] of octs) {
    const w = W_OCT * (s.length === 2 ? 1.0 : 0.6);
    const [a0, b0] = octavePair(s[0].pitch, s[s.length - 1].pitch, hand);
    let a: OneBasedFinger | ReadonlySet<OneBasedFinger> = a0;
    let b: OneBasedFinger | ReadonlySet<OneBasedFinger> = b0;
    if (innerNoteDown(groups, gi, s[0].pitch, s[s.length - 1].pitch)) {
      if (hand === 'R') {
        a = 1;
        b = 5;
      } else {
        a = 5;
        b = 1;
      }
    } else if (!inRun.has(gi)) {
      if (hand === 'R') b = OCT_FLEX;
      else a = OCT_FLEX;
    }
    put(s[0], a, w);
    put(s[s.length - 1], b, w);
  }

  return out;
}

function innerNoteDown(
  groups: readonly ChordGroup[],
  gi: number,
  lo: number,
  hi: number
): boolean {
  const t = groups[gi].start;
  if (groups[gi].notes.some((n) => n.pitch > lo && n.pitch < hi)) return true;
  for (let gj = gi - 1; gj >= 0; gj--) {
    const { start: tj, notes: ns } = groups[gj];
    if (t - tj > INNER_LOOKBACK_T) break;
    if (ns.some((n) => n.pitch > lo && n.pitch < hi && n.end > t + INNER_HELD_T)) {
      return true;
    }
  }
  return false;
}

function detectRepeatedAndTrills(
  notes: readonly HandthesiaNote[],
  ps: readonly number[],
  ts: readonly number[],
  hand: HandSide,
  put: (
    n: HandthesiaNote,
    f: OneBasedFinger | ReadonlySet<OneBasedFinger> | null,
    w: number
  ) => void
): void {
  const n = ps.length;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && ps[j + 1] === ps[i] && ts[j + 1] - ts[j] < 0.25) {
      j += 1;
    }
    if (j > i) {
      const L = j - i + 1;
      let cyc: OneBasedFinger[] | null =
        L % 4 === 0 && L % 3 !== 0 ? [4, 3, 2, 1] : [3, 2, 1];
      if (L === 2) {
        cyc = null;
        const nxt = j + 1 < n && ts[j + 1] - ts[j] < 0.3 ? ps[j + 1] : null;
        const outDir =
          nxt === null ? null : hand === 'R' ? nxt - ps[j] : ps[j] - nxt;
        const leap = outDir !== null && outDir >= 5;
        if (leap || ts[j] - ts[i] < 0.15) cyc = [2, 1];
        if (leap) {
          put(notes[i], 2, W_REP_LEAP);
          put(notes[j], 1, W_REP_LEAP);
        }
      }
      if (cyc) {
        const w = L >= 3 ? W_REP_RUN : W_REP;
        for (let k = 0; k < L; k++) {
          put(notes[i + k], cyc[k % cyc.length], w);
        }
      }
      i = j + 1;
      continue;
    }
    i += 1;
  }

  i = 0;
  while (i + 3 < n) {
    const a = ps[i];
    const b = ps[i + 1];
    const d = Math.abs(a - b);
    if ((d === 1 || d === 2) && ts[i + 1] - ts[i] < TRILL_GAP_T) {
      let j = i + 1;
      while (j + 1 < n && ps[j + 1] === ps[j - 1] && ts[j + 1] - ts[j] < TRILL_GAP_T) {
        j += 1;
      }
      if (j - i + 1 >= TRILL_MIN_NOTES) {
        const lo = Math.min(a, b);
        const lowF = hand === 'R' ? STRONG_TRILL_LO : STRONG_TRILL_HI;
        const highF = hand === 'R' ? STRONG_TRILL_HI : STRONG_TRILL_LO;
        for (let k = i; k <= j; k++) {
          put(notes[k], ps[k] === lo ? lowF : highF, W_TRILL);
        }
        i = j + 1;
        continue;
      }
    }
    i += 1;
  }
}

function isStep(ps: readonly number[], k: number): boolean {
  const d = Math.abs(ps[k + 1] - ps[k]);
  if (d === 1 || d === 2) return true;
  if (d !== 3) return false;
  const up = ps[k + 1] > ps[k];
  const step = (j: number) =>
    j >= 0 &&
    j < ps.length - 1 &&
    Math.abs(ps[j + 1] - ps[j]) >= 1 &&
    Math.abs(ps[j + 1] - ps[j]) <= 2 &&
    ps[j + 1] > ps[j] === up;
  const before = step(k - 1);
  const after = step(k + 1);
  return (before || k === 0) && (after || k === ps.length - 2) && (before || after);
}

function detectStepwise(
  notes: readonly HandthesiaNote[],
  ps: readonly number[],
  ts: readonly number[],
  hand: HandSide,
  context: readonly HandthesiaNote[],
  put: (
    n: HandthesiaNote,
    f: OneBasedFinger | ReadonlySet<OneBasedFinger> | null,
    w: number
  ) => void,
  carriesOn: boolean = false
): void {
  const n = ps.length;
  let i = 0;
  while (i < n - 1) {
    if (!isStep(ps, i)) {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j + 1 < n && isStep(ps, j)) j += 1;
    const seg: number[] = [];
    for (let k = i; k <= j; k++) seg.push(k);
    i = j;

    let best = 1;
    let cur = 1;
    for (let k = 1; k < seg.length - 1; k++) {
      const same = ps[seg[k + 1]] > ps[seg[k]] === ps[seg[k]] > ps[seg[k - 1]];
      cur = same ? cur + 1 : 1;
      if (cur > best) best = cur;
    }
    best += 1;

    const sp = seg.map((k) => ps[k]);
    const chrom = new Array<boolean>(seg.length).fill(false);
    let k = 0;
    while (k < seg.length - 1) {
      if (Math.abs(sp[k + 1] - sp[k]) === 1) {
        let m = k;
        while (m + 1 < seg.length && sp[m + 1] - sp[m] === sp[k + 1] - sp[k]) {
          m += 1;
        }
        if (m - k >= 4) {
          for (let q = k; q <= m; q++) chrom[q] = true;
        }
        k = Math.max(m, k + 1);
      } else {
        k += 1;
      }
    }

    if (chrom.some(Boolean)) {
      const cps = sp.filter((_, q) => chrom[q]);
      const cf = chromaticFingering(cps, hand);
      let ci = 0;
      for (let q = 0; q < seg.length; q++) {
        if (chrom[q]) {
          put(notes[seg[q]], cf[ci++], W_CHROM);
        }
      }
    }

    if (best < 6) continue;

    const blocks: number[][] = [];
    let b: number[] = [];
    for (let q = 0; q < seg.length; q++) {
      if (!chrom[q]) b.push(q);
      else if (b.length > 0) {
        blocks.push(b);
        b = [];
      }
    }
    if (b.length > 0) blocks.push(b);

    for (const blk of blocks) {
      if (blk.length < 5) continue;
      const bp = blk.map((q) => sp[q]);
      const pcs = new Set(bp.map((p) => mod12(p)));
      const t0 = ts[seg[blk[0]]];
      const t1 = ts[seg[blk[blk.length - 1]]];
      const hist = buildHist(context, t0 - 2.0, t1 + 2.0);
      const found = findKey(pcs, hist, mod12(bp[0]), mod12(bp[bp.length - 1]));
      if (!found) continue;
      const keyId = `${found.name}:${found.mode}`;
      if (!THUMBS[keyId]) continue;

      const [tu, td] = thumbSets(keyId, hand, found.melodic);
      const opening =
        seg[blk[0]] === 0
          ? !carriesOn
          : blk[0] === 0 || Math.abs(sp[blk[0]] - ps[seg[blk[0]] - 1]) > 2;
      const fs = scaleFingering(
        bp,
        tu,
        hand,
        td,
        keyScale(found.name, found.mode, found.melodic),
        opening
      );
      const nxt = seg[blk[blk.length - 1]] + 1;
      const endsOpen = nxt >= n || Math.abs(ps[nxt] - bp[bp.length - 1]) > 2;
      if (
        endsOpen &&
        fs.length > 1 &&
        fs[fs.length - 1] === 1 &&
        (fs[fs.length - 2] === 3 || fs[fs.length - 2] === 4)
      ) {
        if (
          (hand === 'R' && bp[bp.length - 1] > bp[bp.length - 2]) ||
          (hand === 'L' && bp[bp.length - 1] < bp[bp.length - 2])
        ) {
          fs[fs.length - 1] = ((fs[fs.length - 2] as number) + 1) as OneBasedFinger;
        }
      }
      const w = best >= SCALE_LONG ? W_SCALE_LONG : W_SCALE;
      for (let idx = 0; idx < blk.length; idx++) {
        put(notes[seg[blk[idx]]], fs[idx], w);
      }
    }
  }
}

function detectArpeggios(
  notes: readonly HandthesiaNote[],
  ps: readonly number[],
  hand: HandSide,
  vp: (p: number) => number,
  put: (
    n: HandthesiaNote,
    f: OneBasedFinger | ReadonlySet<OneBasedFinger> | null,
    w: number
  ) => void
): void {
  const n = ps.length;
  let i = 0;
  while (i < n - 2) {
    let j = i;
    while (j + 1 < n) {
      const diff = Math.abs(ps[j + 1] - ps[j]);
      if (diff < 1 || diff > 5) break;
      const pcSet = new Set<number>();
      for (let q = i; q <= j + 1; q++) pcSet.add(mod12(ps[q]));
      if (pcSet.size > 4 || (diff < 3 && pcSet.size !== 4)) break;
      j += 1;
    }
    if (j - i >= 3) {
      const seg: number[] = [];
      for (let q = i; q <= j; q++) seg.push(q);
      const sp = seg.map((k) => ps[k]);
      const pcs = new Set(sp.map((p) => mod12(p)));
      const ch = pcs.size === 3 || pcs.size === 4 ? chordOf(pcs) : null;
      const span = Math.max(...sp) - Math.min(...sp);
      if (ch && span > 13) {
        let root = ch.root;
        if (
          (ch.kind === 'dim7' || ch.kind === 'aug' || ch.kind === 'dim') &&
          pcs.has(mod12(sp[0]))
        ) {
          root = mod12(sp[0]);
        }
        const fs = arpFingers(sp, hand, root, ch.kind, pcs, vp);
        if (fs) {
          for (let q = 0; q < seg.length; q++) {
            put(notes[seg[q]], fs[q], W_ARP);
          }
        }
      }
      i = j;
    } else {
      i += 1;
    }
  }
}

function detectBrokenOctaves(
  notes: readonly HandthesiaNote[],
  ps: readonly number[],
  hand: HandSide,
  put: (
    n: HandthesiaNote,
    f: OneBasedFinger | ReadonlySet<OneBasedFinger> | null,
    w: number
  ) => void
): void {
  const n = ps.length;
  const repeated = (k: number) =>
    (k - 1 >= 0 && ps[k - 1] === ps[k]) || (k + 1 < n && ps[k + 1] === ps[k]);

  for (let i = 0; i < n; i++) {
    const p = ps[i];
    const nb = [i - 1, i + 1].filter((j) => j >= 0 && j < n);
    let role: 'high' | 'low' | null = null;
    if (nb.some((j) => ps[j] === p - 12)) role = 'high';
    else if (nb.some((j) => ps[j] === p + 12)) role = 'low';
    if (role === null) continue;
    const partnerRep = nb.some((k) => Math.abs(ps[k] - p) === 12 && repeated(k));
    const outer: OneBasedFinger = partnerRep || !isBlack(p) ? 5 : 4;
    const f =
      hand === 'R'
        ? role === 'low'
          ? 1
          : outer
        : role === 'low'
          ? outer
          : 1;
    put(notes[i], f, W_OCT * 0.8);
  }
}

const CHROM3_R: Array<[OneBasedFinger, OneBasedFinger]> = [
  [1, 3],
  [2, 4],
  [1, 3],
  [2, 4],
  [3, 5],
  [1, 3],
  [2, 4],
  [1, 3],
  [2, 4],
  [1, 3],
  [2, 4],
  [3, 5],
];

const CHROM3_L: Array<[OneBasedFinger, OneBasedFinger]> = [
  [4, 2],
  [3, 1],
  [5, 3],
  [4, 2],
  [3, 1],
  [4, 2],
  [3, 1],
  [4, 2],
  [3, 1],
  [5, 3],
  [4, 2],
  [3, 1],
];

const THIRDS_4GROUP: Record<string, string> = {
  'C:maj': 'C',
  'G:maj': 'G',
  'D:maj': 'D',
  'A:maj': 'D',
  'E:maj': 'A',
  'F:maj': 'F',
  'Bb:maj': 'C',
  'Eb:maj': 'F',
  'Ab:maj': 'Bb',
  'A:min': 'A',
  'D:min': 'G',
  'G:min': 'C',
};

const T4R: Array<[OneBasedFinger, OneBasedFinger]> = [
  [1, 2],
  [1, 3],
  [2, 4],
  [3, 5],
];
const T3R: Array<[OneBasedFinger, OneBasedFinger]> = [
  [1, 3],
  [2, 4],
  [3, 5],
];
const T4L: Array<[OneBasedFinger, OneBasedFinger]> = [
  [5, 3],
  [4, 2],
  [3, 1],
  [2, 1],
];
const T3L: Array<[OneBasedFinger, OneBasedFinger]> = [
  [5, 3],
  [4, 2],
  [3, 1],
];

function detectDoubleNotes(
  pairs: ReadonlyArray<[HandthesiaNote, HandthesiaNote]>,
  hand: HandSide,
  context: readonly HandthesiaNote[],
  put: (
    n: HandthesiaNote,
    f: OneBasedFinger | ReadonlySet<OneBasedFinger> | null,
    w: number
  ) => void
): void {
  const n = pairs.length;
  const ivs = pairs.map(([a, b]) => b.pitch - a.pitch);
  const lows = pairs.map(([a]) => a.pitch);

  // Chromatic thirds
  let i = 0;
  while (i < n) {
    if (ivs[i] === 3 || ivs[i] === 4) {
      let j = i;
      while (
        j + 1 < n &&
        (ivs[j + 1] === 3 || ivs[j + 1] === 4) &&
        Math.abs(lows[j + 1] - lows[j]) === 1 &&
        (j === i || lows[j + 1] - lows[j] === lows[j] - lows[j - 1])
      ) {
        j += 1;
      }
      if (j - i >= 3) {
        const tab = hand === 'R' ? CHROM3_R : CHROM3_L;
        for (let k = i; k <= j; k++) {
          const [a, b] = pairs[k];
          const [fl, fh] = tab[mod12(a.pitch)];
          put(a, fl, W_THIRDS);
          put(b, fh, W_THIRDS);
        }
        i = j + 1;
        continue;
      }
    }
    i += 1;
  }

  // Scales in thirds
  i = 0;
  while (i < n) {
    if (ivs[i] === 3 || ivs[i] === 4) {
      let j = i;
      while (
        j + 1 < n &&
        (ivs[j + 1] === 3 || ivs[j + 1] === 4) &&
        Math.abs(lows[j + 1] - lows[j]) >= 1 &&
        Math.abs(lows[j + 1] - lows[j]) <= 2 &&
        (j === i || lows[j + 1] > lows[j] === lows[j] > lows[j - 1])
      ) {
        j += 1;
      }
      if (j - i >= 3) {
        const pcs = new Set<number>();
        for (let k = i; k <= j; k++) {
          pcs.add(mod12(pairs[k][0].pitch));
          pcs.add(mod12(pairs[k][1].pitch));
        }
        const hist = buildHist(context, pairs[i][0].start - 2, pairs[j][0].start + 2);
        const kFound = findKey(pcs, hist);
        if (kFound && (kFound.mode === 'maj' || kFound.mode === 'min')) {
          const [up] = keyScale(kFound.name, kFound.mode, false);
          const tonic = PC[kFound.name];
          const scale = up.slice().sort(
            (a, b) => (((a - tonic) % 12) + 12) % 12 - ((((b - tonic) % 12) + 12) % 12)
          );
          const keyId = `${kFound.name}:${kFound.mode}`;
          const g4 = THIRDS_4GROUP[keyId] ? scale.indexOf(PC[THIRDS_4GROUP[keyId]]) : 0;
          for (let q = i; q <= j; q++) {
            const [a, b] = pairs[q];
            const pc = mod12(a.pitch);
            const idxInScale = scale.indexOf(pc);
            if (idxInScale < 0) continue;
            const kk = (((idxInScale - g4) % 7) + 7) % 7;
            const [fl, fh] =
              kk < 4
                ? (hand === 'R' ? T4R : T4L)[kk]
                : (hand === 'R' ? T3R : T3L)[kk - 4];
            put(a, fl, W_THIRDS * 1.7);
            put(b, fh, W_THIRDS * 1.7);
          }
        }
        i = j + 1;
        continue;
      }
    }
    i += 1;
  }

  // Trills in thirds
  i = 0;
  while (i + 3 < n) {
    if (
      (ivs[i] === 3 || ivs[i] === 4) &&
      (ivs[i + 1] === 3 || ivs[i + 1] === 4) &&
      Math.abs(lows[i] - lows[i + 1]) >= 1 &&
      Math.abs(lows[i] - lows[i + 1]) <= 2
    ) {
      let j = i + 1;
      while (j + 1 < n && lows[j + 1] === lows[j - 1] && (ivs[j + 1] === 3 || ivs[j + 1] === 4)) {
        j += 1;
      }
      if (j - i + 1 >= 4) {
        const lo = Math.min(lows[i], lows[i + 1]);
        for (let k = i; k <= j; k++) {
          const [a, b] = pairs[k];
          const lower = a.pitch === lo;
          const [fl, fh]: [OneBasedFinger, OneBasedFinger] =
            hand === 'R'
              ? lower
                ? [1, 3]
                : [2, 4]
              : lower
                ? [4, 2]
                : [3, 1];
          put(a, fl, W_THIRDS);
          put(b, fh, W_THIRDS);
        }
        i = j + 1;
        continue;
      }
    }
    i += 1;
  }

  // Thirds inside one hand position
  const pos: Array<[OneBasedFinger, OneBasedFinger]> =
    hand === 'R'
      ? [
          [1, 3],
          [2, 4],
          [3, 5],
        ]
      : [
          [5, 3],
          [4, 2],
          [3, 1],
        ];
  i = 0;
  while (i < n) {
    if (ivs[i] !== 3 && ivs[i] !== 4) {
      i += 1;
      continue;
    }
    let j = i;
    let loK = keyPos(lows[i]);
    let hiK = loK;
    while (j + 1 < n && (ivs[j + 1] === 3 || ivs[j + 1] === 4)) {
      const kp = keyPos(lows[j + 1]);
      if (Math.max(hiK, kp) - Math.min(loK, kp) > 2.2) break;
      loK = Math.min(loK, kp);
      hiK = Math.max(hiK, kp);
      j += 1;
    }
    if (j - i >= 2 && hiK - loK >= 0.9) {
      for (let q = i; q <= j; q++) {
        const [a, b] = pairs[q];
        const r = Math.round(keyPos(a.pitch) - loK);
        if (r >= 0 && r <= 2) {
          put(a, pos[r][0], W_THIRDS * 0.7);
          put(b, pos[r][1], W_THIRDS * 0.7);
        }
      }
    }
    i = j + 1;
  }

  // Trills in sixths / fourths
  const isSixthFourth = (iv: number) => iv === 5 || iv === 6 || iv === 8 || iv === 9;
  i = 0;
  while (i + 3 < n) {
    if (
      isSixthFourth(ivs[i]) &&
      isSixthFourth(ivs[i + 1]) &&
      lows[i] !== lows[i + 1] &&
      Math.abs(lows[i] - lows[i + 1]) <= 2
    ) {
      let j = i + 1;
      while (j + 1 < n && lows[j + 1] === lows[j - 1] && ivs[j + 1] === ivs[j - 1]) {
        j += 1;
      }
      if (j - i + 1 >= 4) {
        const lo = Math.min(lows[i], lows[i + 1]);
        for (let k = i; k <= j; k++) {
          const [a, b] = pairs[k];
          const lower = a.pitch === lo;
          const [fl, fh]: [OneBasedFinger, OneBasedFinger] =
            hand === 'R'
              ? lower
                ? [1, 4]
                : [2, 5]
              : lower
                ? [5, 2]
                : [4, 1];
          put(a, fl, W_SIXTHS);
          put(b, fh, W_SIXTHS);
        }
        i = j + 1;
        continue;
      }
    }
    i += 1;
  }

  // Other sixths
  for (const [a, b] of pairs) {
    const iv = b.pitch - a.pitch;
    if (iv === 8 || iv === 9) {
      const fl: OneBasedFinger = hand === 'R' ? 1 : isBlack(a.pitch) ? 4 : 5;
      const fh: OneBasedFinger = hand === 'R' ? (isBlack(b.pitch) ? 4 : 5) : 1;
      put(a, fl, W_SIXTHS);
      put(b, fh, W_SIXTHS);
    }
  }
}
