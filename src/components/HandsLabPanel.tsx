import React from 'react';
import { BENCHMARK_SEQUENCES } from '../hands/reference/benchmarks';
import type { BenchmarkSequence } from '../hands/reference/types';
import type { HandSize } from '../hands/spec';
import type { FingeringEngineMode } from '../hands/handthesiaAdapter';
import type { HandsEngineMode, HandsLabMetrics } from './PianoHandsOverlay';

export interface HandsLabPanelProps {
  isOpen: boolean;
  engineMode: HandsEngineMode;
  onEngineModeChange: (mode: HandsEngineMode) => void;
  fingeringEngine: FingeringEngineMode;
  onFingeringEngineChange: (engine: FingeringEngineMode) => void;
  handSize: HandSize;
  onHandSizeChange: (size: HandSize) => void;
  tempoScale: number;
  onTempoChange: (tempo: number) => void;
  showTargetMarkers: boolean;
  onToggleTargetMarkers: () => void;
  activeBenchmarkId: string | null;
  onSelectBenchmark: (benchmark: BenchmarkSequence) => void;
  metrics: HandsLabMetrics | null;
}

const TEMPO_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5] as const;

export const HandsLabPanel: React.FC<HandsLabPanelProps> = ({
  isOpen,
  engineMode,
  onEngineModeChange,
  fingeringEngine,
  onFingeringEngineChange,
  handSize,
  onHandSizeChange,
  tempoScale,
  onTempoChange,
  showTargetMarkers,
  onToggleTargetMarkers,
  activeBenchmarkId,
  onSelectBenchmark,
  metrics,
}) => {
  if (!isOpen) return null;

  return (
    <div className="bg-[#0f1015] border-t border-b border-white/[0.08] px-3 sm:px-4 py-3 text-xs font-sans text-[#ede8df]">
      <div className="flex flex-col gap-3">
        {/* Top Controls Row: Engine, Fingering, Hand Size, Tempo, Markers */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {/* Rig Engine */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#858076] whitespace-nowrap">
              Hands
            </span>
            <div className="inline-flex border border-white/[0.1] rounded overflow-hidden bg-[#16171d]">
              {(
                [
                  ['mhr-etude', 'MHR + Etude'],
                  ['legacy', 'Legacy GLB'],
                  ['side-by-side', 'Compare'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onEngineModeChange(id)}
                  className={`px-2.5 py-1 text-[11px] whitespace-nowrap cursor-pointer transition-colors ${
                    engineMode === id
                      ? 'bg-[#c5a059] text-[#09090b] font-semibold'
                      : 'text-[#b5b0a6] hover:text-[#f5f2ec] hover:bg-white/[0.04]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Fingering Planner */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#858076] whitespace-nowrap">
              Fingering
            </span>
            <div className="inline-flex border border-white/[0.1] rounded overflow-hidden bg-[#16171d]">
              {(
                [
                  ['handthesia', 'Hand-thesia'],
                  ['etude', 'Etude Viterbi'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onFingeringEngineChange(id)}
                  className={`px-2.5 py-1 text-[11px] whitespace-nowrap cursor-pointer transition-colors ${
                    fingeringEngine === id
                      ? 'bg-[#c5a059] text-[#09090b] font-semibold'
                      : 'text-[#b5b0a6] hover:text-[#f5f2ec] hover:bg-white/[0.04]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Hand Span Size */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#858076] whitespace-nowrap">
              Span
            </span>
            <div className="inline-flex border border-white/[0.1] rounded overflow-hidden bg-[#16171d]">
              {(['small', 'medium', 'large'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => onHandSizeChange(sz)}
                  className={`px-2 py-1 text-[11px] capitalize whitespace-nowrap cursor-pointer transition-colors ${
                    handSize === sz
                      ? 'bg-[#c5a059] text-[#09090b] font-semibold'
                      : 'text-[#b5b0a6] hover:text-[#f5f2ec] hover:bg-white/[0.04]'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
          </div>

          {/* Tempo Scaling */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#858076] whitespace-nowrap">
              Tempo
            </span>
            <div className="inline-flex border border-white/[0.1] rounded overflow-hidden bg-[#16171d]">
              {TEMPO_PRESETS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => onTempoChange(t)}
                  className={`px-2 py-1 text-[11px] tabular-nums whitespace-nowrap cursor-pointer transition-colors ${
                    Math.abs(tempoScale - t) < 0.01
                      ? 'bg-[#c5a059] text-[#09090b] font-semibold'
                      : 'text-[#b5b0a6] hover:text-[#f5f2ec] hover:bg-white/[0.04]'
                  }`}
                >
                  {t}x
                </button>
              ))}
            </div>
          </div>

          {/* Target Markers */}
          <button
            type="button"
            onClick={onToggleTargetMarkers}
            className={`px-2.5 py-1 text-[11px] rounded border whitespace-nowrap cursor-pointer transition-colors ${
              showTargetMarkers
                ? 'bg-[#1c2420] border-[#34d399]/50 text-[#a7f3d0]'
                : 'bg-[#16171d] border-white/[0.1] text-[#b5b0a6] hover:text-[#f5f2ec]'
            }`}
          >
            {showTargetMarkers ? 'Targets: On' : 'Targets: Off'}
          </button>
        </div>

        {/* 7 Benchmark Sequences */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] uppercase tracking-wider text-[#858076]">
            Pianist Benchmarks (7 Passages)
          </span>
          <div className="flex flex-wrap gap-1.5">
            {BENCHMARK_SEQUENCES.map((bm) => {
              const active = activeBenchmarkId === bm.id;
              return (
                <button
                  key={bm.id}
                  type="button"
                  onClick={() => onSelectBenchmark(bm)}
                  title={bm.focusSummary}
                  className={`px-2.5 py-1 text-[11px] rounded border whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#c5a059]/20 border-[#c5a059] text-[#f5e4bb] font-medium'
                      : 'bg-[#15161c] border-white/[0.08] text-[#b8b3a8] hover:border-white/[0.2] hover:text-[#f5f2ec]'
                  }`}
                >
                  {bm.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Diagnostics Bar */}
        {metrics && (
          <div className="grid grid-cols-2 sm:grid-cols-8 gap-2 pt-2 border-t border-white/[0.06] text-[11px] tabular-nums">
            <div className="flex flex-col">
              <span className="text-[#787369] text-[10px] uppercase">Render Rate</span>
              <span className="text-[#f5f2ec] font-medium">{metrics.fps} fps</span>
            </div>
            <div className="flex flex-col">
              <span className="text-[#787369] text-[10px] uppercase">Worker Bake</span>
              <span className="text-[#f5f2ec] font-medium">
                {metrics.bakeDone}/{metrics.bakeTotal || 0} chunks{metrics.bakeWhole ? '' : ' (first look)'}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-[#787369] text-[10px] uppercase">Pose Buffer</span>
              <span className="text-[#f5f2ec] font-medium">{metrics.bufferMemoryKb} KB</span>
            </div>
            <div className="flex flex-col">
              <span className="text-[#787369] text-[10px] uppercase">Tip Miss Max</span>
              <span
                className={`font-medium ${
                  metrics.maxTipMissMm <= 2.0 ? 'text-[#6ee7b7]' : 'text-[#fbbf24]'
                }`}
              >
                {metrics.maxTipMissMm.toFixed(2)} mm
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-[#787369] text-[10px] uppercase">Key Penetration</span>
              <span
                className={`font-medium ${
                  metrics.maxPenetrationMm <= 0.1 ? 'text-[#6ee7b7]' : 'text-[#fca5a5]'
                }`}
              >
                {metrics.maxPenetrationMm.toFixed(2)} mm
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-[#787369] text-[10px] uppercase">Notes L / R</span>
              <span className="text-[#f5f2ec] font-medium">
                {metrics.summary.leftNotes} / {metrics.summary.rightNotes}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-[#787369] text-[10px] uppercase">Chords L / R</span>
              <span className="text-[#f5f2ec] font-medium">
                {metrics.summary.leftChords} / {metrics.summary.rightChords}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-[#787369] text-[10px] uppercase">Trills / Span</span>
              <span className="text-[#f5f2ec] font-medium">
                {metrics.summary.trills} · {metrics.handSize}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
