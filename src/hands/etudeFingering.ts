import {
  assignChordFingering,
  type FingeredEvent,
  type HandFingeringSchedule,
  type HandSide,
  type InputNoteWithOptionalFingering,
} from '../lib/pianoFingering';
import {
  groupNotes,
  isCrossing,
  mirrorPitch,
  splitHands,
  type HandSide as HtHandSide,
  type HandthesiaNote,
} from '../lib/handthesia';

/**
 * Lightweight alternative fingering planner ("Etude Viterbi" mode in the UI).
 *
 * It reuses the Hand-thesia hand splitter to decide which hand owns each note,
 * then chooses each chord's fingering with the reach-cost dynamic-programming
 * helper from pianoFingering.ts. Kept local and deterministic so the Hands Lab
 * can compare two ergonomically distinct fingerings without any worker setup.
 */
export function buildEtudeFingeringSchedule(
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
      const explicitSide: HandSide = n.channel === 1 ? 'L' : 'R';
      prefer.set(i, explicitSide);
      explicitHands.set(i, explicitSide);
    }
  }

  let handMap: Map<number, HtHandSide>;
  if (prefer.size === 0) {
    let minPitch = Infinity;
    let maxPitch = -Infinity;
    for (const n of allHtNotes) {
      if (n.pitch < minPitch) minPitch = n.pitch;
      if (n.pitch > maxPitch) maxPitch = n.pitch;
    }
    const rawGroups = groupNotes(allHtNotes);
    let maxGroupSize = 0;
    let maxGroupSpan = 0;
    for (const g of rawGroups) {
      if (g.notes.length > maxGroupSize) maxGroupSize = g.notes.length;
      if (g.notes.length >= 2) {
        const span = g.notes[g.notes.length - 1].pitch - g.notes[0].pitch;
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
    const side: HandSide =
      explicitHands.get(n.index) ?? handMap.get(n.index) ?? (n.pitch < 60 ? 'L' : 'R');
    byHand[side].push(n);
  }

  const solveHand = (side: HandSide): FingeredEvent[] => {
    const list = byHand[side];
    if (list.length === 0) return [];

    const isLeft = side === 'L';
    const vp = isLeft ? mirrorPitch : (p: number) => p;
    const groups = groupNotes(list, vp);
    const events: FingeredEvent[] = [];
    let prevWristX: number | null = null;

    for (const grp of groups) {
      const pairs = grp.notes
        .slice()
        .sort((a, b) => a.pitch - b.pitch)
        .slice(0, 5);
      if (pairs.length === 0) continue;

      const ns = pairs.map((p) => p.pitch);
      const xs = ns.map((m) => getKeyX(m));
      const assigned = assignChordFingering(xs, ns, side, prevWristX);
      const fs = assigned.fingers;
      prevWristX = assigned.wristX;

      const d = Math.max(
        0.04,
        pairs.reduce((mx, p) => Math.max(mx, p.end - p.start), 0.04)
      );
      const thumbTucks = new Array<boolean>(pairs.length).fill(false);
      const crossOvers = new Array<boolean>(pairs.length).fill(false);

      const prevEv = events[events.length - 1];
      if (prevEv && grp.start - prevEv.t <= 0.65) {
        for (let k = 0; k < pairs.length; k++) {
          const curVp = vp(pairs[k].pitch);
          const curF1 = Math.max(1, Math.min(5, Math.round(fs[k] + 1))) as 1 | 2 | 3 | 4 | 5;

          let bestPrevIdx = 0;
          let bestDist = Infinity;
          for (let j = 0; j < prevEv.ns.length; j++) {
            const dist = Math.abs(prevEv.ns[j] - pairs[k].pitch);
            if (dist < bestDist) {
              bestDist = dist;
              bestPrevIdx = j;
            }
          }

          const prevVp = vp(prevEv.ns[bestPrevIdx]);
          const prevF1 = Math.max(
            1,
            Math.min(5, Math.round(prevEv.fs[bestPrevIdx] + 1))
          ) as 1 | 2 | 3 | 4 | 5;
          if (isCrossing(prevVp, prevF1, curVp, curF1)) {
            if (curF1 === 1) thumbTucks[k] = true;
            else crossOvers[k] = true;
          }
        }
      }

      events.push({
        t: grp.start,
        d,
        ns,
        fs,
        a: assigned.wristX,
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
