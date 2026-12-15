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

import { findTrills } from './figures';
import { DEFAULT_MAX_SPEED, keyPos, MOVE_SHARE, travelTime } from './keyboard';
import type { HandSide, HandthesiaNote } from './types';

const CHORD_TOL = 0.035;
const BEAM = 32;

const SPAN_FREE = 12;
const SPAN_MAX = 16;
const SPAN_HELD_MAX = 19;
const SPAN_OVER = 12.0;

const HAND_WK = 7.0;
const TOO_FAST = 60.0;
const MOVE_COST = 0.06;
const SPEED_COST = 0.25;
const CHORD_COST = 0.5;
const REPEAT_SHAPE = 0.3;
const HELD_TOL = 0.03;

const TRACK_T = 1.5;
const TRACK_SWITCH = 12.0;
const CROWD_GAP = 5;
const CROWD = 1.5;
const REPEAT_T = 0.5;
const REPEAT_SPLIT = 4.0;

const TRACK_PRIOR = 200.0;
const TRACK_PRIOR_SOFT = 1.0;
const TRACK_FREE_T = 0.5;
const TOO_FAST_TRACK = 0.5;
const WIDE_T = 0.15;
const WIDE_STREAK = 4;

const INSIDE = 40.0;
const INSIDE_T = 0.04;

interface HeldTuple {
  end: number;
  pitch: number;
  start: number;
}

class SplitHandState {
  constructor(
    public readonly center: number,
    public readonly lastT: number = -Infinity,
    public readonly lastLo: number | null = null,
    public readonly lastHi: number | null = null,
    public readonly held: readonly HeldTuple[] = [],
    public readonly lastPs: readonly number[] = []
  ) {}

  after(t: number, notes: readonly HandthesiaNote[]): SplitHandState {
    const held = this.held.filter((h) => h.end > t + HELD_TOL);
    if (notes.length === 0) {
      return new SplitHandState(this.center, this.lastT, this.lastLo, this.lastHi, held, this.lastPs);
    }
    const ps = notes.map((n) => n.pitch);
    const m = ps.reduce((s, p) => s + p, 0) / ps.length;
    const c = this.lastLo === null ? m : 0.7 * m + 0.3 * this.center;
    const added = notes.map((n) => ({ end: n.end, pitch: n.pitch, start: n.start }));
    return new SplitHandState(c, t, Math.min(...ps), Math.max(...ps), [...held, ...added], ps);
  }
}

class SplitPart {
  readonly ps: number[];
  readonly lo: number;
  readonly hi: number;
  readonly m: number;
  readonly n: number;
  readonly span: number;
  readonly span1: number | null;
  readonly span2: number | null;
  readonly chord: number | null;
  readonly pref: number;

  constructor(public readonly notes: readonly HandthesiaNote[], side: HandSide) {
    if (notes.length === 0) {
      this.ps = [];
      this.lo = 0;
      this.hi = 0;
      this.m = 0;
      this.n = 0;
      this.span = 0;
      this.span1 = null;
      this.span2 = null;
      this.chord = null;
      this.pref = 0;
      return;
    }
    const ps = notes.map((n) => n.pitch);
    this.ps = ps;
    const lo = ps[0];
    const hi = ps[ps.length - 1];
    this.lo = lo;
    this.hi = hi;
    this.n = ps.length;
    this.m = ps.reduce((s, p) => s + p, 0) / ps.length;
    const span = hi - lo;
    this.span = span;
    this.span1 = span > SPAN_FREE ? 2.5 * (span - SPAN_FREE) : null;
    this.span2 = span > SPAN_MAX ? SPAN_OVER + 3.0 * (span - SPAN_MAX) : null;

    if (ps.length > 1) {
      const size = hi - lo <= 5 ? 0.0 : hi - lo <= 9 ? 0.5 : 1.0;
      this.chord = CHORD_COST * size * Math.pow(ps.length - 1, 1.5);
    } else {
      this.chord = null;
    }

    if (side === 'R') {
      this.pref = 0.02 * ps.reduce((s, p) => s + Math.max(0, 55 - p), 0);
    } else {
      this.pref = 0.02 * ps.reduce((s, p) => s + Math.max(0, p - 67), 0);
    }
  }
}

function groupForSplit(
  notes: readonly HandthesiaNote[]
): Array<{ t: number; ns: HandthesiaNote[] }> {
  const out: Array<{ t: number; ns: HandthesiaNote[] }> = [];
  const sorted = notes.slice().sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    const last = out[out.length - 1];
    if (last && n.start - last.t <= CHORD_TOL) {
      last.ns.push(n);
    } else {
      out.push({ t: n.start, ns: [n] });
    }
  }
  for (let i = 0; i < out.length; i++) {
    out[i].ns.sort((a, b) => a.pitch - b.pitch);
  }
  return out;
}

function tooFast(
  hand: SplitHandState,
  t: number,
  lo: number,
  hi: number,
  maxSpeed: number
): number {
  if (hand.lastLo === null || hand.lastHi === null) return 0.0;
  const dt = Math.max(1e-3, t - hand.lastT);
  const wasLo = keyPos(hand.lastHi) - HAND_WK;
  const wasHi = keyPos(hand.lastLo);
  const nowLo = keyPos(hi) - HAND_WK;
  const nowHi = keyPos(lo);
  const gap = Math.max(0.0, nowLo - wasHi, wasLo - nowHi);
  if (gap <= 0) return 0.0;
  return Math.max(0.0, travelTime(gap, maxSpeed) / Math.max(1e-3, MOVE_SHARE * dt) - 1.0);
}

function handCost(
  hand: SplitHandState,
  t: number,
  part: SplitPart,
  side: HandSide,
  other: SplitHandState,
  maxSpeed: number
): number {
  if (part.notes.length === 0) return 0.0;
  const { ps, lo, hi } = part;
  let c = 0.0;

  const held = hand.held.filter((h) => h.end > t + HELD_TOL).map((h) => h.pitch);
  const nall = part.n + held.length;
  if (part.n > 5) c += 100.0;
  else if (nall > 5) c += 8.0 * (nall - 5);

  const span = part.span;
  if (part.span1 !== null) c += part.span1;
  if (part.span2 !== null) c += part.span2;

  if (held.length > 0) {
    const spanH = Math.max(hi, ...held) - Math.min(lo, ...held);
    if (spanH > Math.max(span, SPAN_FREE)) {
      c += 0.8 * (spanH - Math.max(span, SPAN_FREE));
    }
    if (spanH > SPAN_HELD_MAX) c += 20.0;
  }

  if (part.chord !== null) {
    const dtH = hand.lastLo !== null ? t - hand.lastT : 1.0;
    const newCount = ps.reduce((s, p) => s + (hand.lastPs.includes(p) ? 0 : 1), 0);
    const newShare = newCount / ps.length;
    c +=
      part.chord *
      Math.min(3.0, 0.4 / Math.max(1e-3, dtH)) *
      (REPEAT_SHAPE + (1.0 - REPEAT_SHAPE) * newShare);
  }

  if (hand.lastLo === null || hand.lastHi === null) {
    c += MOVE_COST * Math.abs(part.m - hand.center);
  } else {
    const dt = Math.max(1e-3, t - hand.lastT);
    const lh = hand.lastHi;
    const ll = hand.lastLo;
    let d = 0.0;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      d = Math.max(d, Math.max(0.0, p - lh, ll - p));
    }
    const shift = Math.abs(part.m - hand.center);
    const fade = Math.exp(-dt / 1.5);
    c += fade * MOVE_COST * shift;
    const r = tooFast(hand, t, lo, hi, maxSpeed);
    if (r > 0) c += TOO_FAST * (r + r * r);
    c += (SPEED_COST * d) / Math.max(dt, 0.05) / 40.0;
  }

  if (other.lastLo !== null && t - other.lastT < 1.0) {
    if (side === 'R' && lo < other.center - 2) c += 0.25 * (other.center - 2 - lo);
    if (side === 'L' && hi > other.center + 2) c += 0.25 * (hi - other.center - 2);
  }

  c += part.pref;
  return c;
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

function trackWeights(
  groups: ReadonlyArray<{ t: number; ns: HandthesiaNote[] }>,
  prefer: ReadonlyMap<number, HandSide>,
  maxSpeed: number
): Map<number, number> {
  let rh = new SplitHandState(67.0);
  let lh = new SplitHandState(48.0);
  const bad: number[] = [];
  const wide: Record<HandSide, number[]> = { R: [], L: [] };

  for (const { t, ns } of groups) {
    for (const side of ['R', 'L'] as const) {
      const mine = ns.filter((n) => prefer.get(n.index) === side);
      if (mine.length === 0) continue;
      const ps = mine.map((n) => n.pitch);
      const minP = Math.min(...ps);
      const maxP = Math.max(...ps);
      const h = side === 'R' ? rh : lh;
      if (tooFast(h, t, minP, maxP, maxSpeed) > TOO_FAST_TRACK) {
        bad.push(t);
      }
      if (
        h.lastLo !== null &&
        h.lastHi !== null &&
        t - h.lastT < WIDE_T &&
        Math.max(h.lastHi, maxP) - Math.min(h.lastLo, minP) > SPAN_MAX
      ) {
        wide[side].push(t);
        if (wide[side].length >= WIDE_STREAK) {
          bad.push(...wide[side]);
          wide[side] = wide[side].slice(-1);
        }
      } else {
        wide[side] = [];
      }
      if (side === 'R') rh = h.after(t, mine);
      else lh = h.after(t, mine);
    }
  }

  bad.sort((a, b) => a - b);
  const out = new Map<number, number>();
  for (const { t, ns } of groups) {
    const i = lowerBound(bad, t - TRACK_FREE_T);
    const near = i < bad.length && bad[i] <= t + TRACK_FREE_T;
    const w = near ? TRACK_PRIOR_SOFT : TRACK_PRIOR;
    for (const n of ns) out.set(n.index, w);
  }
  return out;
}

function crowdingCost(
  rn: readonly HandthesiaNote[],
  ln: readonly HandthesiaNote[]
): number {
  if (rn.length === 1 && ln.length === 1) {
    const gap = rn[0].pitch - ln[0].pitch;
    return CROWD * Math.max(0, CROWD_GAP - gap);
  }
  return 0.0;
}

function insideCost(
  rh: SplitHandState,
  lh: SplitHandState,
  t: number,
  rn: readonly HandthesiaNote[],
  ln: readonly HandthesiaNote[]
): number {
  const rd = rh.held
    .filter((h) => h.end > t + HELD_TOL && t - h.start <= INSIDE_T + 1e-9)
    .map((h) => h.pitch);
  const ld = lh.held
    .filter((h) => h.end > t + HELD_TOL && t - h.start <= INSIDE_T + 1e-9)
    .map((h) => h.pitch);
  const rnp = rn.map((n) => n.pitch);
  const lnp = ln.map((n) => n.pitch);
  const rAll = [...rd, ...rnp];
  const lAll = [...ld, ...lnp];
  if (rAll.length < 2 && lAll.length < 2) return 0.0;

  const inside = (keys: readonly number[], p: number): number => {
    if (keys.length < 2) return 0;
    let mn = keys[0];
    let mx = keys[0];
    for (let i = 1; i < keys.length; i++) {
      if (keys[i] < mn) mn = keys[i];
      if (keys[i] > mx) mx = keys[i];
    }
    return p > mn && p < mx ? 1 : 0;
  };

  let k = 0;
  for (const p of rnp) k += inside(lAll, p);
  for (const p of lnp) k += inside(rAll, p);
  if (lnp.length > 0) for (const q of rd) k += inside(lAll, q);
  if (rnp.length > 0) for (const q of ld) k += inside(rAll, q);
  return INSIDE * k;
}

/**
 * Splits a list of notes into Left ('L') and Right ('R') hands using Hand-thesia's
 * beam search over simultaneous note groups (max reach, hand speed, trills, tracks,
 * crowding, interleaving). Returns Map<note.index, 'L' | 'R'>.
 */
export function splitHands(
  notes: readonly HandthesiaNote[],
  prefer?: ReadonlyMap<number, HandSide>,
  maxSpeed: number = DEFAULT_MAX_SPEED
): Map<number, HandSide> {
  const groups = groupForSplit(notes);
  if (groups.length === 0) return new Map();

  const hasPrefer = prefer !== undefined && prefer.size > 0;
  const weight = hasPrefer ? trackWeights(groups, prefer!, maxSpeed) : new Map<number, number>();

  const first = groups
    .slice(0, 40)
    .flatMap((g) => g.ns.map((n) => n.pitch))
    .sort((a, b) => a - b);
  let hiC = first.length > 3 ? first[Math.floor((3 * first.length) / 4)] : 67.0;
  let loC = first.length > 3 ? first[Math.floor(first.length / 4)] : 48.0;
  if (hiC - loC < 7) {
    hiC = Math.max(hiC, 60.0);
    loC = Math.min(loC, 53.0);
  }

  const unpreferredTracks = new Set<number>();
  for (const g of groups) {
    for (const n of g.ns) {
      if (!hasPrefer || !prefer!.has(n.index)) {
        unpreferredTracks.add(n.track);
      }
    }
  }
  const multi = unpreferredTracks.size > 1;

  const allGroupedNotes = groups.flatMap((g) => g.ns);
  const trillOf = new Map<number, number>();
  const trillEnd = new Map<number, number>();
  const trills = findTrills(allGroupedNotes);
  trills.forEach((run, e) => {
    for (const n of run) trillOf.set(n.index, e);
    trillEnd.set(e, run[run.length - 1].start);
  });

  interface BeamEntry {
    cost: number;
    rh: SplitHandState;
    lh: SplitHandState;
    pk: number | null;
    tr: Map<number, [HandSide, number]>;
    th: Map<number, HandSide>;
  }

  let beam: BeamEntry[] = [
    {
      cost: 0.0,
      rh: new SplitHandState(hiC),
      lh: new SplitHandState(loC),
      pk: null,
      tr: new Map(),
      th: new Map(),
    },
  ];
  const history: Array<Array<[number, number]>> = [];
  let lastGroup: { t: number; pitches: number[] } | null = null;

  for (let gi = 0; gi < groups.length; gi++) {
    const { t, ns } = groups[gi];
    const pitches = ns.map((n) => n.pitch);
    const repeat =
      lastGroup !== null &&
      t - lastGroup.t < REPEAT_T &&
      lastGroup.pitches.length === pitches.length &&
      lastGroup.pitches.every((p, idx) => p === pitches[idx]);
    lastGroup = { t, pitches };

    const splits: Array<{ k: number; ln: HandthesiaNote[]; rn: HandthesiaNote[] }> = [];
    for (let k = 0; k <= ns.length; k++) {
      splits.push({ k, ln: ns.slice(0, k), rn: ns.slice(k) });
    }
    if (hasPrefer && ns.every((n) => prefer!.has(n.index))) {
      const ln = ns.filter((n) => prefer!.get(n.index) === 'L');
      const matchesPrefix =
        ln.length <= ns.length && ln.every((n, i) => n.index === ns[i].index);
      if (!matchesPrefix) {
        splits.push({
          k: -1,
          ln,
          rn: ns.filter((n) => prefer!.get(n.index) !== 'L'),
        });
      }
    }

    const parts = splits.map((s) => ({
      rp: new SplitPart(s.rn, 'R'),
      lp: new SplitPart(s.ln, 'L'),
    }));

    const trillHands = splits.map((s) => {
      const d = new Map<number, HandSide>();
      for (const n of s.ln) {
        const e = trillOf.get(n.index);
        if (e !== undefined) {
          const prev = d.get(e);
          if (prev !== undefined && prev !== 'L') return null;
          d.set(e, 'L');
        }
      }
      for (const n of s.rn) {
        const e = trillOf.get(n.index);
        if (e !== undefined) {
          const prev = d.get(e);
          if (prev !== undefined && prev !== 'R') return null;
          d.set(e, 'R');
        }
      }
      return d;
    });

    interface Cand {
      c: number;
      bi: number;
      k: number;
      ln: HandthesiaNote[];
      rn: HandthesiaNote[];
      d: Map<number, HandSide>;
    }
    const cand: Cand[] = [];

    for (let bi = 0; bi < beam.length; bi++) {
      const { cost, rh, lh, pk, tr, th } = beam[bi];
      for (let si = 0; si < splits.length; si++) {
        const d = trillHands[si];
        if (d === null) continue;
        let trillConflict = false;
        d.forEach((h, e) => {
          const heldH = th.get(e);
          if (heldH !== undefined && heldH !== h) trillConflict = true;
        });
        if (trillConflict) continue;

        const { k, ln, rn } = splits[si];
        const { rp, lp } = parts[si];
        let c =
          cost +
          handCost(rh, t, rp, 'R', lh, maxSpeed) +
          handCost(lh, t, lp, 'L', rh, maxSpeed);
        if (repeat && k !== pk) c += REPEAT_SPLIT;
        c += crowdingCost(rn, ln);
        c += insideCost(rh, lh, t, rn, ln);

        if (hasPrefer) {
          for (const n of ln) {
            if ((prefer!.get(n.index) ?? 'L') !== 'L') c += weight.get(n.index) ?? TRACK_PRIOR;
          }
          for (const n of rn) {
            if ((prefer!.get(n.index) ?? 'R') !== 'R') c += weight.get(n.index) ?? TRACK_PRIOR;
          }
        }
        if (multi) {
          for (const n of ln) {
            if (hasPrefer && prefer!.has(n.index)) continue;
            const prev = tr.get(n.track);
            if (prev && prev[0] !== 'L' && t - prev[1] < TRACK_T) c += TRACK_SWITCH;
          }
          for (const n of rn) {
            if (hasPrefer && prefer!.has(n.index)) continue;
            const prev = tr.get(n.track);
            if (prev && prev[0] !== 'R' && t - prev[1] < TRACK_T) c += TRACK_SWITCH;
          }
        }
        cand.push({ c, bi, k, ln, rn, d });
      }
    }

    cand.sort((a, b) => a.c - b.c);
    const nextBeam: BeamEntry[] = [];
    const seen = new Set<string>();
    const stepHist: Array<[number, number]> = [];

    for (let ci = 0; ci < cand.length; ci++) {
      const { c, bi, k, ln, rn, d } = cand[ci];
      const prev = beam[bi];
      let nextTh = prev.th;
      if (d.size > 0 || prev.th.size > 0) {
        const merged = new Map(prev.th);
        d.forEach((h, e) => merged.set(e, h));
        nextTh = new Map();
        merged.forEach((h, e) => {
          if ((trillEnd.get(e) ?? -Infinity) > t + 1e-9) nextTh.set(e, h);
        });
      }

      const nr = prev.rh.after(t, rn);
      const nl = prev.lh.after(t, ln);

      let nextTr = prev.tr;
      let handsKey = '';
      if (multi) {
        const m = new Map(prev.tr);
        for (const n of ln) m.set(n.track, ['L', t]);
        for (const n of rn) m.set(n.track, ['R', t]);
        nextTr = m;
        handsKey = Array.from(m.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([trk, [h]]) => `${trk}:${h}`)
          .join(',');
      }

      const thKey =
        nextTh.size > 0
          ? Array.from(nextTh.entries())
              .sort((a, b) => a[0] - b[0])
              .map(([e, h]) => `${e}:${h}`)
              .join(',')
          : '';

      const key = `${Math.round(nr.center)}|${Math.round(nl.center)}|${k}|${handsKey}|${thKey}`;
      if (seen.has(key)) continue;
      seen.add(key);

      nextBeam.push({ cost: c, rh: nr, lh: nl, pk: k, tr: nextTr, th: nextTh });
      stepHist.push([bi, k]);
      if (nextBeam.length >= BEAM) break;
    }

    history.push(stepHist);
    beam = nextBeam;
  }

  const out = new Map<number, HandSide>();
  let j = 0;
  for (let gi = groups.length - 1; gi >= 0; gi--) {
    const [bi, k] = history[gi][j];
    const ns = groups[gi].ns;
    for (let i = 0; i < ns.length; i++) {
      const n = ns[i];
      if (k === -1) {
        out.set(n.index, prefer?.get(n.index) === 'L' ? 'L' : 'R');
      } else {
        out.set(n.index, i < k ? 'L' : 'R');
      }
    }
    j = bi;
  }
  return out;
}
