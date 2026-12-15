import React, { useEffect, useRef } from 'react';
import type { MIDINote, SongChord } from '../data/sampleSongs';

interface LiveSheetMusicStripProps {
  songTitle: string;
  activeNotes: MIDINote[];
  allChords: SongChord[];
  bpm: number;
  accidentalPreference: 'sharp' | 'flat' | 'mixed';
  currentTimeMsRef: React.MutableRefObject<number>;
  isFullscreen?: boolean;
  onBoardTap?: () => void;
  onBoardDoubleTap?: () => void;
}

interface StaffStepInfo {
  step: number; // Diatonic step (C4 = 28, E4 = 30, F5 = 38, G2 = 18, A3 = 26)
  accidental: '' | '♯' | '♭';
}

interface DustSpec {
  xFrac: number;
  yFrac: number;
  size: number;
  speedY: number;
  alpha: number;
}

const SHARP_STEPS = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const SHARP_IS_ACC = [false, true, false, true, false, false, true, false, true, false, true, false];
const FLAT_STEPS = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
const FLAT_IS_ACC = [false, true, false, true, false, false, true, false, true, false, true, false];
const MIXED_USE_FLAT = [false, false, false, true, false, false, false, false, true, false, true, false];

function midiToStaffStep(midi: number, pref: 'sharp' | 'flat' | 'mixed'): StaffStepInfo {
  const octave = Math.floor(midi / 12) - 1;
  const pc = ((midi % 12) + 12) % 12;
  let useFlat = false;
  if (pref === 'flat') useFlat = true;
  else if (pref === 'mixed') useFlat = MIXED_USE_FLAT[pc];

  const dia = useFlat ? FLAT_STEPS[pc] : SHARP_STEPS[pc];
  const isAcc = useFlat ? FLAT_IS_ACC[pc] : SHARP_IS_ACC[pc];
  return {
    step: octave * 7 + dia,
    accidental: isAcc ? (useFlat ? '♭' : '♯') : '',
  };
}

function formatChordDisplay(chord: string): string {
  return chord.replace(/b/g, '♭').replace(/#/g, '♯');
}

interface GroupedChordCluster {
  time: number;
  maxEnd: number;
  duration: number;
  notes: Array<{
    midi: number;
    time: number;
    duration: number;
    staffInfo: StaffStepInfo;
  }>;
}

function buildStaffClusters(
  notes: MIDINote[],
  pref: 'sharp' | 'flat' | 'mixed'
): { treble: GroupedChordCluster[]; bass: GroupedChordCluster[] } {
  const trebleRaw: MIDINote[] = [];
  const bassRaw: MIDINote[] = [];

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.note >= 60) trebleRaw.push(n);
    else bassRaw.push(n);
  }

  const groupHand = (list: MIDINote[]): GroupedChordCluster[] => {
    const clusters: GroupedChordCluster[] = [];
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      const staffInfo = midiToStaffStep(n.note, pref);
      const prev = clusters[clusters.length - 1];
      if (prev && Math.abs(n.time - prev.time) <= 45) {
        if (!prev.notes.some((existing) => existing.midi === n.note)) {
          prev.notes.push({ midi: n.note, time: n.time, duration: n.duration, staffInfo });
          prev.duration = Math.max(prev.duration, n.duration);
          prev.maxEnd = Math.max(prev.maxEnd, n.time + n.duration);
        }
      } else {
        clusters.push({
          time: n.time,
          maxEnd: n.time + n.duration,
          duration: n.duration,
          notes: [{ midi: n.note, time: n.time, duration: n.duration, staffInfo }],
        });
      }
    }
    for (let i = 0; i < clusters.length; i++) {
      clusters[i].notes.sort((a, b) => a.staffInfo.step - b.staffInfo.step);
    }
    return clusters;
  };

  return {
    treble: groupHand(trebleRaw),
    bass: groupHand(bassRaw),
  };
}

export const LiveSheetMusicStrip: React.FC<LiveSheetMusicStripProps> = ({
  songTitle,
  activeNotes,
  allChords,
  bpm,
  accidentalPreference,
  currentTimeMsRef,
  isFullscreen = false,
  onBoardTap,
  onBoardDoubleTap,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dustRef = useRef<DustSpec[]>(
    Array.from({ length: 24 }, () => ({
      xFrac: Math.random(),
      yFrac: Math.random(),
      size: 0.7 + Math.random() * 1.4,
      speedY: 0.008 + Math.random() * 0.016,
      alpha: 0.15 + Math.random() * 0.45,
    }))
  );

  const clustersRef = useRef(buildStaffClusters(activeNotes, accidentalPreference));
  clustersRef.current = buildStaffClusters(activeNotes, accidentalPreference);

  const allChordsRef = useRef(allChords);
  allChordsRef.current = allChords;
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId: number | null = null;
    let lastPerf = performance.now();

    const syncSize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w > 0 && h > 0) {
        const targetW = Math.max(1, Math.floor(w * dpr));
        const targetH = Math.max(1, Math.floor(h * dpr));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
      }
      return dpr;
    };

    const observer = new ResizeObserver(() => {
      syncSize();
    });
    observer.observe(canvas);

    const drawLoop = (nowPerf: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (nowPerf - lastPerf) / 1000));
      lastPerf = nowPerf;

      const dpr = syncSize();
      const w = canvas.width;
      const h = canvas.height;
      if (w <= 0 || h <= 0) {
        rafId = requestAnimationFrame(drawLoop);
        return;
      }

      // 1. Atmospheric dark slate/dusk backdrop
      const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
      bgGrad.addColorStop(0, '#181515');
      bgGrad.addColorStop(0.32, '#1f1b19');
      bgGrad.addColorStop(0.68, '#17171b');
      bgGrad.addColorStop(1, '#0d0e12');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Subtle atmospheric horizon illumination behind grand staff
      const staffMist = ctx.createRadialGradient(w * 0.5, h * 0.44, w * 0.05, w * 0.5, h * 0.44, w * 0.65);
      staffMist.addColorStop(0, 'rgba(218, 198, 178, 0.11)');
      staffMist.addColorStop(0.55, 'rgba(130, 120, 114, 0.05)');
      staffMist.addColorStop(1, 'rgba(13, 14, 18, 0)');
      ctx.fillStyle = staffMist;
      ctx.fillRect(0, 0, w, h);

      // Subtle ambient drifting dust motes
      const motes = dustRef.current;
      for (let i = 0; i < motes.length; i++) {
        const m = motes[i];
        m.yFrac -= m.speedY * dt;
        if (m.yFrac < -0.02) {
          m.yFrac = 1.02;
          m.xFrac = Math.random();
        }
        ctx.fillStyle = `rgba(255, 255, 255, ${m.alpha})`;
        ctx.fillRect(m.xFrac * w, m.yFrac * h, m.size * dpr, m.size * dpr);
      }

      // Compute responsive vertical grand-staff geometry
      const lineGap = Math.max(4.5 * dpr, Math.min(11 * dpr, h * 0.048));
      const staffHeight = lineGap * 4;
      const grandGap = Math.max(lineGap * 3.1, Math.min(lineGap * 4.4, h * 0.16));
      const totalGrandH = staffHeight * 2 + grandGap;
      const trebleTopY = Math.max(lineGap * 3.2, (h - totalGrandH) * 0.52);
      const trebleBottomY = trebleTopY + staffHeight;
      const bassTopY = trebleBottomY + grandGap;
      const bassBottomY = bassTopY + staffHeight;

      const clefZoneW = Math.min(w * 0.15, Math.max(38 * dpr, lineGap * 5.2));
      const playheadX = Math.max(clefZoneW + 28 * dpr, w * 0.28);

      // Horizontal time scale (pixels per millisecond) anchored to BPM
      const safeBpm = Math.max(40, bpmRef.current || 120);
      const beatMs = 60000 / safeBpm;
      const measureMs = beatMs * 4;
      const pxPerBeat = Math.max(24 * dpr, Math.min(54 * dpr, w * 0.085));
      const pxPerMs = pxPerBeat / beatMs;

      const curMs = currentTimeMsRef.current;
      const minVisTime = curMs - (playheadX - clefZoneW + 80 * dpr) / pxPerMs;
      const maxVisTime = curMs + (w - playheadX + 80 * dpr) / pxPerMs;

      // 2. Draw crisp white 5-line Treble & Bass Staves
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
      ctx.lineWidth = Math.max(1, 0.9 * dpr);
      ctx.beginPath();
      for (let line = 0; line < 5; line++) {
        const ty = trebleTopY + line * lineGap;
        ctx.moveTo(0, ty);
        ctx.lineTo(w, ty);

        const by = bassTopY + line * lineGap;
        ctx.moveTo(0, by);
        ctx.lineTo(w, by);
      }
      ctx.stroke();

      // 3. Draw scrolling measure barlines
      const firstMeasureIdx = Math.max(0, Math.floor(minVisTime / measureMs));
      const lastMeasureIdx = Math.ceil(maxVisTime / measureMs);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
      ctx.lineWidth = Math.max(1, 1.15 * dpr);
      ctx.beginPath();
      for (let mIdx = firstMeasureIdx; mIdx <= lastMeasureIdx; mIdx++) {
        const mTime = mIdx * measureMs;
        const mx = playheadX + (mTime - curMs) * pxPerMs;
        if (mx < clefZoneW || mx > w) continue;
        ctx.moveTo(mx, trebleTopY);
        ctx.lineTo(mx, bassBottomY);
      }
      ctx.stroke();

      // 4. Draw Chord Symbols above the Treble Staff
      const chords = allChordsRef.current;
      if (chords.length > 0) {
        const chordFontSize = Math.max(11 * dpr, Math.min(18 * dpr, lineGap * 2.0));
        ctx.font = `italic 600 ${chordFontSize}px 'Cormorant Garamond', Georgia, serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        const chordY = trebleTopY - Math.max(8 * dpr, lineGap * 1.15);

        let lastDrawnChordX = -Infinity;
        for (let i = 0; i < chords.length; i++) {
          const c = chords[i];
          if (c.time + c.duration < minVisTime) continue;
          if (c.time > maxVisTime) break;

          const cx = playheadX + (c.time - curMs) * pxPerMs;
          if (cx < clefZoneW - 10 * dpr || cx > w - 12 * dpr) continue;
          if (cx - lastDrawnChordX < 36 * dpr) continue;

          const isCurrent = curMs >= c.time && curMs < c.time + c.duration;
          ctx.fillStyle = isCurrent ? '#ffffff' : 'rgba(244, 240, 232, 0.85)';
          if (isCurrent) {
            ctx.save();
            ctx.shadowColor = 'rgba(255, 255, 255, 0.5)';
            ctx.shadowBlur = 8 * dpr;
            ctx.fillText(formatChordDisplay(c.chord), cx, chordY);
            ctx.restore();
          } else {
            ctx.fillText(formatChordDisplay(c.chord), cx, chordY);
          }
          lastDrawnChordX = cx;
        }
      }

      // Helper to draw a hand's clustered notes on its staff
      const drawStaffClusters = (
        clusters: GroupedChordCluster[],
        bottomLineStep: number,
        bottomLineY: number,
        middleStep: number,
        topLineStep: number
      ) => {
        if (clusters.length === 0) return;

        // Binary search start
        let lo = 0;
        let hi = clusters.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (clusters[mid].maxEnd < minVisTime) lo = mid + 1;
          else hi = mid;
        }

        const stepPx = lineGap * 0.5;
        const noteRx = Math.max(3.4 * dpr, lineGap * 0.64);
        const noteRy = Math.max(2.5 * dpr, lineGap * 0.45);
        const stemLen = Math.max(16 * dpr, lineGap * 3.15);

        for (let i = lo; i < clusters.length; i++) {
          const cl = clusters[i];
          if (cl.time > maxVisTime) break;

          const cx = playheadX + (cl.time - curMs) * pxPerMs;
          if (cx < clefZoneW - 14 * dpr || cx > w + 14 * dpr) continue;

          const isActiveCluster = curMs >= cl.time - 20 && curMs < cl.maxEnd;
          const beats = cl.duration / beatMs;
          const isWhole = beats >= 3.2;
          const isHalf = !isWhole && beats >= 1.5;
          const isHollow = isWhole || isHalf;

          // Determine stem direction based on mean staff step
          let sumStep = 0;
          for (let j = 0; j < cl.notes.length; j++) {
            sumStep += cl.notes[j].staffInfo.step;
          }
          const avgStep = sumStep / cl.notes.length;
          const stemUp = avgStep < middleStep;

          // Compute per-note horizontal collision offsets for seconds (step diff == 1)
          const noteOffsets = new Array<number>(cl.notes.length).fill(0);
          for (let j = 1; j < cl.notes.length; j++) {
            if (cl.notes[j].staffInfo.step - cl.notes[j - 1].staffInfo.step <= 1 && noteOffsets[j - 1] === 0) {
              noteOffsets[j] = stemUp ? noteRx * 1.9 : -noteRx * 1.9;
            }
          }

          ctx.save();
          if (isActiveCluster) {
            ctx.shadowColor = 'rgba(255, 255, 255, 0.72)';
            ctx.shadowBlur = 9 * dpr;
          }

          // Draw stem first (for non-whole notes)
          if (!isWhole && cl.notes.length > 0) {
            const lowStep = cl.notes[0].staffInfo.step;
            const highStep = cl.notes[cl.notes.length - 1].staffInfo.step;
            const lowY = bottomLineY - (lowStep - bottomLineStep) * stepPx;
            const highY = bottomLineY - (highStep - bottomLineStep) * stepPx;

            const stemX = stemUp ? cx + noteRx * 0.92 : cx - noteRx * 0.92;
            const stemStartY = stemUp ? lowY : highY;
            const stemEndY = stemUp
              ? Math.min(highY - stemLen * 0.72, lowY - stemLen)
              : Math.max(lowY + stemLen * 0.72, highY + stemLen);

            ctx.strokeStyle = isActiveCluster ? '#ffffff' : 'rgba(255, 255, 255, 0.9)';
            ctx.lineWidth = Math.max(1.1 * dpr, lineGap * 0.14);
            ctx.beginPath();
            ctx.moveTo(stemX, stemStartY);
            ctx.lineTo(stemX, stemEndY);
            ctx.stroke();

            // Eighth note flag if very short note on single note cluster
            if (beats < 0.68 && cl.notes.length === 1) {
              ctx.beginPath();
              ctx.moveTo(stemX, stemEndY);
              if (stemUp) {
                ctx.quadraticCurveTo(stemX + noteRx * 1.4, stemEndY + noteRy * 1.8, stemX + noteRx * 1.0, stemEndY + noteRy * 3.8);
              } else {
                ctx.quadraticCurveTo(stemX + noteRx * 1.4, stemEndY - noteRy * 1.8, stemX + noteRx * 1.0, stemEndY - noteRy * 3.8);
              }
              ctx.stroke();
            }
          }

          // Draw ledger lines and noteheads
          for (let j = 0; j < cl.notes.length; j++) {
            const item = cl.notes[j];
            const step = item.staffInfo.step;
            const nx = cx + noteOffsets[j];
            const ny = bottomLineY - (step - bottomLineStep) * stepPx;

            // Ledger lines below bottom line or above top line
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
            ctx.lineWidth = Math.max(1, 0.9 * dpr);
            if (step <= bottomLineStep - 2) {
              for (let ls = bottomLineStep - 2; ls >= step; ls -= 2) {
                const ly = bottomLineY - (ls - bottomLineStep) * stepPx;
                ctx.beginPath();
                ctx.moveTo(nx - noteRx * 1.55, ly);
                ctx.lineTo(nx + noteRx * 1.55, ly);
                ctx.stroke();
              }
            } else if (step >= topLineStep + 2) {
              for (let ls = topLineStep + 2; ls <= step; ls += 2) {
                const ly = bottomLineY - (ls - bottomLineStep) * stepPx;
                ctx.beginPath();
                ctx.moveTo(nx - noteRx * 1.55, ly);
                ctx.lineTo(nx + noteRx * 1.55, ly);
                ctx.stroke();
              }
            }

            // Accidental glyph to the left of notehead
            if (item.staffInfo.accidental) {
              const accFontSize = Math.max(9 * dpr, lineGap * 1.75);
              ctx.font = `600 ${accFontSize}px 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif`;
              ctx.textAlign = 'right';
              ctx.textBaseline = 'middle';
              ctx.fillStyle = isActiveCluster ? '#ffffff' : 'rgba(255, 255, 255, 0.88)';
              ctx.fillText(item.staffInfo.accidental, nx - noteRx * 1.28, ny + 0.5 * dpr);
            }

            // Notehead
            ctx.beginPath();
            ctx.ellipse(nx, ny, noteRx, noteRy, -0.26, 0, Math.PI * 2);
            if (isHollow) {
              ctx.fillStyle = isActiveCluster ? 'rgba(255, 255, 255, 0.25)' : 'rgba(18, 18, 22, 0.85)';
              ctx.fill();
              ctx.strokeStyle = isActiveCluster ? '#ffffff' : 'rgba(255, 255, 255, 0.92)';
              ctx.lineWidth = Math.max(1.25 * dpr, lineGap * 0.22);
              ctx.stroke();
            } else {
              ctx.fillStyle = isActiveCluster ? '#ffffff' : 'rgba(248, 248, 252, 0.94)';
              ctx.fill();
            }
          }

          ctx.restore();
        }
      };

      const { treble, bass } = clustersRef.current;
      // Treble: E4 = 30 (bottom), B4 = 34 (mid), F5 = 38 (top)
      drawStaffClusters(treble, 30, trebleBottomY, 34, 38);
      // Bass: G2 = 18 (bottom), D3 = 22 (mid), A3 = 26 (top)
      drawStaffClusters(bass, 18, bassBottomY, 22, 26);

      // 5. Left Pinned Clef Backdrop & Brace + Treble/Bass Clef Symbols
      const clefFadeGrad = ctx.createLinearGradient(0, 0, clefZoneW + 18 * dpr, 0);
      clefFadeGrad.addColorStop(0, 'rgba(19, 18, 21, 0.96)');
      clefFadeGrad.addColorStop(0.75, 'rgba(19, 18, 21, 0.88)');
      clefFadeGrad.addColorStop(1, 'rgba(19, 18, 21, 0)');
      ctx.fillStyle = clefFadeGrad;
      ctx.fillRect(0, trebleTopY - lineGap * 1.2, clefZoneW + 18 * dpr, totalGrandH + lineGap * 2.4);

      // Re-stroke staff lines cleanly inside clef zone so lines stay continuous
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
      ctx.lineWidth = Math.max(1, 0.9 * dpr);
      ctx.beginPath();
      for (let line = 0; line < 5; line++) {
        const ty = trebleTopY + line * lineGap;
        ctx.moveTo(0, ty);
        ctx.lineTo(clefZoneW, ty);
        const by = bassTopY + line * lineGap;
        ctx.moveTo(0, by);
        ctx.lineTo(clefZoneW, by);
      }
      ctx.stroke();

      // Grand staff vertical brace on far left
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.lineWidth = Math.max(1.4 * dpr, lineGap * 0.22);
      ctx.beginPath();
      ctx.moveTo(6 * dpr, trebleTopY);
      ctx.lineTo(6 * dpr, bassBottomY);
      ctx.stroke();

      // Treble & Bass Clef Glyphs
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `${Math.max(20 * dpr, staffHeight * 1.35)}px 'Times New Roman', Georgia, serif`;
      ctx.fillText('𝄞', clefZoneW * 0.52, trebleTopY + staffHeight * 0.54);
      ctx.font = `${Math.max(18 * dpr, staffHeight * 1.05)}px 'Times New Roman', Georgia, serif`;
      ctx.fillText('𝄢', clefZoneW * 0.52, bassTopY + staffHeight * 0.45);

      // 6. Luminous White Vertical Playhead Cursor
      const cursorTop = trebleTopY - Math.max(12 * dpr, lineGap * 1.8);
      const cursorBottom = bassBottomY + Math.max(12 * dpr, lineGap * 1.8);
      ctx.save();
      ctx.shadowColor = 'rgba(255, 255, 255, 0.85)';
      ctx.shadowBlur = 10 * dpr;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.lineWidth = Math.max(1.6 * dpr, 1.8 * dpr);
      ctx.beginPath();
      ctx.moveTo(playheadX, cursorTop);
      ctx.lineTo(playheadX, cursorBottom);
      ctx.stroke();
      ctx.restore();

      rafId = requestAnimationFrame(drawLoop);
    };

    rafId = requestAnimationFrame(drawLoop);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  return (
    <div
      onClick={onBoardTap}
      onDoubleClick={onBoardDoubleTap}
      className={`hands-score-stage relative w-full flex flex-col overflow-hidden bg-[#121318] border-t border-white/25 select-none ${
        isFullscreen ? 'flex-1 min-h-[110px] cursor-pointer' : 'h-[210px] sm:h-[245px] lg:h-[280px]'
      }`}
    >
      {/* Subtle luminous horizon hairline directly beneath the keyboard */}
      <div className="pointer-events-none absolute top-0 inset-x-0 h-[1px] bg-gradient-to-r from-white/10 via-white/45 to-white/10 z-20" />

      {/* Centered Editorial Song Title Strip */}
      <div className="relative z-10 flex items-center justify-center px-4 pt-2 pb-1 bg-gradient-to-b from-[#1d1917]/95 to-transparent shrink-0">
        <h3 className="font-editorial text-sm sm:text-base md:text-lg tracking-wide text-[#f5f2ec] font-normal truncate max-w-[90%] drop-shadow-[0_1px_6px_rgba(0,0,0,0.75)]">
          {songTitle}
        </h3>
      </div>

      {/* Live White-Ink Grand Staff + Chords Canvas */}
      <div className="relative flex-1 min-h-0 w-full">
        <canvas
          ref={canvasRef}
          aria-label={`${songTitle} Live Sheet Music`}
          className="w-full h-full block"
        />
      </div>
    </div>
  );
};
