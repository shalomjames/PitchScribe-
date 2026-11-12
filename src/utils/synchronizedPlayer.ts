/**
 * PitchScribe Synchronized Audio/MIDI Playback Engine
 * 
 * Master clock anchored exclusively to AudioContext.currentTime (hardware DAC clock)
 * with explicit Signalsmith Stretch processing latency compensation.
 * Guarantees zero drift between original uploaded audio and transcribed MIDI notes.
 * 
 * Features:
 * - Single master clock with microsecond hardware accuracy & latency alignment
 * - AudioBuffer caching with transparent 60-min R2 presigned URL auto-refresh
 * - Independent sub-bus volume routing:
 *     Original Audio -> SignalsmithStretch -> OriginalAudioGainNode -> MasterOutput
 *     MIDI Synthesizer -> MidiGainNode -> MasterOutput
 * - Signalsmith Stretch (WASM/AudioWorklet) spectral phase vocoder for independent pitch & tempo
 * - One single Signalsmith Stretch instance per song session
 */

import * as Tone from 'tone';
import SignalsmithStretch, { SignalsmithStretchNode } from 'signalsmith-stretch';
import { synthInstance } from './audioSynth';
import { MIDINote } from '../data/sampleSongs';
import { authFetch } from '../lib/authFetch';

export interface AudioPitchTempoCapabilities {
  algorithm: string;
  licensing: string;
  browserCompatibility: string;
  formantPreservation: boolean;
  artifactsDisclosed: string;
  recommendation: string;
  latencySeconds?: number;
}

/**
 * Modular AudioPitchTempoProcessor adapter interface
 */
export interface AudioPitchTempoProcessor {
  id: string;
  name: string;
  setPitch(semitones: number): void;
  setTempo(tempoRatio: number): void;
  getCapabilities(): AudioPitchTempoCapabilities;
}

/**
 * Technical evaluation of time-stretching and pitch-shifting engines for web music production
 */
export const AUDIO_PROCESSOR_RESEARCH = {
  signalsmithStretch: {
    name: 'Signalsmith Stretch (WASM / AudioWorklet Spectral Phase Vocoder — Active)',
    licensing: 'MIT / 0BSD (Permissive, completely free for commercial and proprietary use)',
    pros: 'Purpose-built for polyphonic music; preserves sharp piano percussive attacks and harmonic spectra across independent semitone shifts and 0.75x–1.5x tempo scaling without changing pitch.',
    cons: 'Introduces ~80–120ms STFT processing latency; compensated via await stretch.latency() on the master clock. Quality degrades subtly outside 0.75x–1.5x.',
    safariStatus: 'Full cross-browser support (WebKit/Safari, Chromium, Firefox AudioWorklet).',
    recommendation: 'Active production engine: single WASM/AudioWorklet node per song session handles both pitch shifting and time-stretching in lockstep with MIDI.'
  },
  soundTouch: {
    name: 'SoundTouchJS (WSOLA)',
    licensing: 'LGPL-2.1',
    pros: 'Pure JavaScript, lightweight, modest CPU usage, straightforward buffer processing.',
    cons: 'WSOLA algorithm produces metallic flanging and phase smearing on polyphonic piano harmonics when pitch-shifted > 2 semitones. No formant preservation.',
    safariStatus: 'Compatible (runs in main thread or AudioWorklet).',
    recommendation: 'Evaluated and rejected in favor of Signalsmith Stretch due to WSOLA phase smearing on polyphonic piano.'
  },
  rubberBand: {
    name: 'Rubber Band Library (WebAssembly)',
    licensing: 'GPL-2.0 or later (Strict Copyleft / Requires paid commercial license for proprietary distribution)',
    pros: 'Studio-grade phase vocoder with excellent transient preservation and formant preservation used in commercial DAWs.',
    cons: 'Heavy WASM binary (1.8MB+), significant memory footprint, potential audio thread underruns on mobile devices. Licensing is GPL-2.0+.',
    safariStatus: 'Limited/Unstable in Safari iOS AudioWorklets due to SharedArrayBuffer and WASM memory isolation restrictions.',
    recommendation: 'Evaluated and bypassed due to restrictive GPL copyleft license and heavy WASM memory footprint.'
  },
  nativeVarispeed: {
    name: 'Web Audio Native Hardware Varispeed (Legacy Baseline)',
    licensing: 'W3C Web Audio Standard (Zero dependencies, 100% native)',
    pros: 'Zero CPU overhead and zero latency.',
    cons: 'Pitch of original audio changes proportionally with playbackRate; cannot shift pitch independently or preserve pitch across tempo changes.',
    safariStatus: '100% universal across all browsers.',
    recommendation: 'Replaced by SignalsmithAudioProcessor so original audio tracks key changes and preserves pitch during tempo scaling.'
  }
};

/**
 * Resamples an AudioBuffer to targetSampleRate via OfflineAudioContext if sample rates differ.
 */
async function ensureBufferSampleRate(buffer: AudioBuffer, targetSampleRate: number): Promise<AudioBuffer> {
  if (buffer.sampleRate === targetSampleRate) {
    return buffer;
  }
  const targetLength = Math.max(1, Math.round((buffer.length * targetSampleRate) / buffer.sampleRate));
  const offline = new OfflineAudioContext(buffer.numberOfChannels, targetLength, targetSampleRate);
  const src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start(0);
  return await offline.startRendering();
}

/**
 * Wraps a promise with a bounded timeout so hung WASM/AudioWorklet promises never stall playback.
 */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`${label} (timed out after ${timeoutMs}ms)`));
      }
    }, timeoutMs);

    promise.then(
      (val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      },
      (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      }
    );
  });
}

/**
 * Connects any native Web Audio source node (Signalsmith AudioWorkletNode or fallback AudioBufferSourceNode)
 * cleanly to the end-to-end audio graph:
 *   SourceNode -> originalAudioGainNode -> masterGain -> AudioContext.destination
 */
function connectSourceToOriginalBus(ctx: AudioContext, sourceNode: AudioNode): boolean {
  const gainNode = synthInstance.getOriginalAudioGainNode();
  const masterGain = synthInstance.getMasterGain();

  if (gainNode) {
    // Ensure originalAudioGainNode -> masterGain -> destination wiring is intact
    if (masterGain) {
      try {
        gainNode.connect(masterGain);
      } catch (_) {}
    }

    const nativeGain = ((gainNode as any).input || gainNode) as AudioNode;
    try {
      sourceNode.connect(nativeGain);
      return true;
    } catch (nativeErr) {
      try {
        Tone.connect(sourceNode, gainNode);
        return true;
      } catch (toneErr) {
        console.warn('[SynchronizedPlayer] Failed to connect source to originalAudioGainNode:', nativeErr, toneErr);
      }
    }
  }

  if (masterGain) {
    const nativeMaster = ((masterGain as any).input || masterGain) as AudioNode;
    try {
      sourceNode.connect(nativeMaster);
      return true;
    } catch (_) {}
  }

  try {
    sourceNode.connect(ctx.destination);
    return true;
  } catch (err) {
    console.error('[SynchronizedPlayer] Failed to connect audio source to AudioContext.destination:', err);
    return false;
  }
}

/**
 * Signalsmith Stretch AudioWorklet/WASM Processor
 * Maintains ONE Signalsmith Stretch instance per song session for unified pitch + time-stretching,
 * with explicit readiness tracking, error detection, and automatic fallback flag if AudioWorklet fails.
 */
export class SignalsmithAudioProcessor implements AudioPitchTempoProcessor {
  public id = 'signalsmith-stretch';
  public name = 'Signalsmith Stretch (WASM AudioWorklet)';

  private stretchNode: SignalsmithStretchNode | null = null;
  private activeSessionId: string | null = null;
  private initPromise: Promise<number> | null = null;
  private initSessionId: string | null = null;
  private latencySec: number = 0.085;
  private semitones: number = 0;
  private tempoRatio: number = 1.0;
  private isBufferLoaded: boolean = false;
  private ready: boolean = false;
  private failed: boolean = false;
  private failureReason: string | null = null;

  constructor(private player: SynchronizedAudioPlayer) {}

  public getLatencySeconds(): number {
    return this.ready && !this.failed ? this.latencySec : 0;
  }

  public isReady(): boolean {
    return Boolean(this.stretchNode && this.isBufferLoaded && this.ready && !this.failed);
  }

  public isFallbackActive(): boolean {
    return this.failed;
  }

  public getFailureReason(): string | null {
    return this.failureReason;
  }

  public async ensureReady(): Promise<number> {
    if (this.initPromise) {
      return await this.initPromise;
    }
    return this.getLatencySeconds();
  }

  public renameSession(fromId: string, toId: string): void {
    if (!fromId || !toId || fromId === toId) return;
    if (this.activeSessionId === fromId) {
      this.activeSessionId = toId;
    }
    if (this.initSessionId === fromId) {
      this.initSessionId = toId;
    }
  }

  private markFailed(reason: string, err?: unknown, triggerLiveFallback: boolean = false): void {
    this.failed = true;
    this.ready = false;
    this.isBufferLoaded = false;
    this.failureReason = reason;
    console.error(`[SignalsmithAudioProcessor] ${reason} — activating direct Web Audio fallback.`, err ?? '');

    if (this.stretchNode) {
      try {
        this.stretchNode.onprocessorerror = null;
      } catch (_) {}
      try {
        this.stretchNode.disconnect();
      } catch (_) {}
      this.stretchNode = null;
    }

    if (triggerLiveFallback) {
      this.player.handleProcessorRuntimeFailure(reason);
    }
  }

  /**
   * Initializes (or reuses for the same song session) the single Signalsmith Stretch instance,
   * loads decoded AudioBuffer channels into it, connects to OriginalAudioGainNode, and measures latency.
   * Requires AudioContext to be running (resumed on user gesture) unless already unlocked.
   */
  public async loadBufferForSession(sessionId: string, buffer: AudioBuffer): Promise<number> {
    if (this.activeSessionId !== sessionId) {
      // New song session: reset any previous failure state and dispose old session node
      this.dispose();
      this.failed = false;
      this.failureReason = null;
    } else if (this.failed) {
      return 0;
    }

    if (this.initPromise && this.initSessionId === sessionId) {
      return await this.initPromise;
    }

    const ctx = this.player.getAudioContext();
    if (ctx.state !== 'running') {
      // Never initialize Signalsmith AudioWorklet before a user gesture resumes AudioContext.
      return 0;
    }

    const task = (async () => {
      try {
        this.ready = false;
        this.isBufferLoaded = false;
        this.activeSessionId = sessionId;

        if (
          typeof AudioWorkletNode === 'undefined' ||
          !ctx.audioWorklet ||
          typeof ctx.audioWorklet.addModule !== 'function'
        ) {
          this.markFailed('AudioWorklet API is unavailable in this browser/context');
          return 0;
        }

        const NativeBaseCtx = typeof window !== 'undefined' ? (window as any).BaseAudioContext : null;
        if (NativeBaseCtx && !(ctx instanceof NativeBaseCtx)) {
          this.markFailed('AudioContext is not a native BaseAudioContext compatible with AudioWorkletNode');
          return 0;
        }

        const normalizedBuffer = await ensureBufferSampleRate(buffer, ctx.sampleRate);

        if (!this.stretchNode) {
          // CRITICAL: numberOfInputs MUST be >= 1 (default is 1) because SignalsmithStretch's
          // WasmProcessor.process() reads `inputList[0].length` even in inactive/buffer mode.
          // Passing numberOfInputs: 0 makes inputList[0] === undefined and crashes the worklet!
          const node = await withTimeout(
            SignalsmithStretch(ctx, {
              numberOfInputs: 1,
              numberOfOutputs: 1,
              outputChannelCount: [2],
            }),
            6000,
            'Signalsmith AudioWorklet initialization'
          );

          node.onprocessorerror = (ev: Event) => {
            this.markFailed('AudioWorklet processor runtime error', ev, true);
          };

          const connected = connectSourceToOriginalBus(ctx, node);
          if (!connected) {
            try { node.disconnect(); } catch (_) {}
            this.markFailed('Failed to route SignalsmithStretch node to OriginalAudioGainNode');
            return 0;
          }

          this.stretchNode = node;
        }

        // Drop any previous audio buffers and push fresh copies (preserving cachedAudioBuffer)
        await withTimeout(this.stretchNode.dropBuffers(), 3000, 'Signalsmith dropBuffers');
        const channelCopies: Float32Array[] = [];
        for (let ch = 0; ch < normalizedBuffer.numberOfChannels; ch++) {
          channelCopies.push(new Float32Array(normalizedBuffer.getChannelData(ch)));
        }
        await withTimeout(this.stretchNode.addBuffers(channelCopies), 5000, 'Signalsmith addBuffers');

        // Measure actual STFT processing latency for synchronized clock alignment
        const measuredLatency = await withTimeout(this.stretchNode.latency(), 3000, 'Signalsmith latency');
        this.latencySec = typeof measuredLatency === 'number' && isFinite(measuredLatency) && measuredLatency >= 0
          ? measuredLatency
          : 0.085;

        // Ensure idle state and apply current pitch/tempo parameters
        await withTimeout(
          this.stretchNode.schedule({
            output: ctx.currentTime,
            active: false,
            input: 0,
            rate: this.tempoRatio,
            semitones: this.semitones,
            tonalityHz: 8000,
          }),
          3000,
          'Signalsmith initial schedule'
        );

        this.isBufferLoaded = true;
        this.ready = true;
        this.failed = false;
        this.failureReason = null;
        return this.latencySec;
      } catch (err: any) {
        this.markFailed(err?.message || 'Signalsmith Stretch failed to initialize', err);
        return 0;
      }
    })();

    this.initSessionId = sessionId;
    this.initPromise = task;
    try {
      return await task;
    } finally {
      if (this.initPromise === task) {
        this.initPromise = null;
        this.initSessionId = null;
      }
    }
  }

  /**
   * Starts buffer playback on the single Signalsmith instance at an exact AudioContext timestamp
   * and waits for worklet acknowledgement.
   */
  public async startPlaybackAsync(
    offsetSec: number,
    startContextTime: number,
    rate: number,
    semitones: number
  ): Promise<boolean> {
    this.tempoRatio = Math.max(0.25, Math.min(2.0, rate));
    this.semitones = semitones;

    if (!this.isReady() || !this.stretchNode) return false;
    try {
      await withTimeout(
        this.stretchNode.schedule({
          output: startContextTime,
          active: true,
          input: Math.max(0, offsetSec),
          rate: this.tempoRatio,
          semitones: this.semitones,
          tonalityHz: 8000,
        }),
        2000,
        'Signalsmith startPlayback'
      );
      return true;
    } catch (err: any) {
      this.markFailed(err?.message || 'Signalsmith schedule start failed', err);
      return false;
    }
  }

  public startPlayback(
    offsetSec: number,
    startContextTime: number,
    rate: number,
    semitones: number
  ): void {
    void this.startPlaybackAsync(offsetSec, startContextTime, rate, semitones);
  }

  /**
   * Stops playback cleanly without tearing down the song session's Signalsmith instance
   */
  public stopPlayback(atContextTime?: number): void {
    if (!this.stretchNode || !this.ready) return;
    try {
      const ctx = this.player.getAudioContext();
      void this.stretchNode.schedule({
        output: typeof atContextTime === 'number' ? atContextTime : ctx.currentTime,
        active: false,
      });
    } catch (_) {}
  }

  /**
   * Applies pitch transposition in semitones on the single Signalsmith Stretch instance
   */
  public setTransposeSemitones(semitones: number): void {
    this.semitones = semitones;
    if (!this.isReady() || !this.stretchNode) return;
    try {
      const ctx = this.player.getAudioContext();
      void this.stretchNode.schedule({
        output: ctx.currentTime + this.latencySec,
        semitones: this.semitones,
      });
    } catch (err: any) {
      console.warn('[SignalsmithAudioProcessor] Failed to schedule semitone shift:', err?.message);
    }
  }

  public setPitch(semitones: number): void {
    this.setTransposeSemitones(semitones);
  }

  /**
   * Schedules a glitch-free tempo transition preserving current pitch (semitones)
   */
  public scheduleTempoTransition(
    atContextTime: number,
    inputSec: number,
    tempoRatio: number,
    semitones: number
  ): void {
    this.tempoRatio = Math.max(0.25, Math.min(2.0, tempoRatio));
    this.semitones = semitones;
    if (!this.isReady() || !this.stretchNode) return;
    try {
      void this.stretchNode.schedule({
        output: atContextTime,
        active: true,
        input: Math.max(0, inputSec),
        rate: this.tempoRatio,
        semitones: this.semitones,
      });
    } catch (err: any) {
      console.warn('[SignalsmithAudioProcessor] Failed to schedule tempo transition:', err?.message);
    }
  }

  public setTempo(tempoRatio: number): void {
    const clamped = Math.max(0.25, Math.min(2.0, tempoRatio));
    this.tempoRatio = clamped;
    if (!this.isReady() || !this.stretchNode || !this.player.isPlaying) return;
    try {
      const ctx = this.player.getAudioContext();
      void this.stretchNode.schedule({
        output: ctx.currentTime + this.latencySec,
        rate: clamped,
        semitones: this.semitones,
      });
    } catch (_) {}
  }

  /**
   * Releases the AudioWorklet node & buffers when switching songs or destroying player
   */
  public dispose(): void {
    this.isBufferLoaded = false;
    this.ready = false;
    this.failed = false;
    this.failureReason = null;
    this.activeSessionId = null;
    if (this.stretchNode) {
      try {
        this.stretchNode.onprocessorerror = null;
      } catch (_) {}
      try {
        const ctx = this.player.getAudioContext();
        void this.stretchNode.schedule({ output: ctx.currentTime, active: false });
      } catch (_) {}
      try {
        void this.stretchNode.dropBuffers();
      } catch (_) {}
      try {
        this.stretchNode.disconnect();
      } catch (_) {}
      this.stretchNode = null;
    }
  }

  public getCapabilities(): AudioPitchTempoCapabilities {
    if (this.failed) {
      return {
        algorithm: 'Direct Web Audio BufferSource Fallback (Signalsmith unavailable)',
        licensing: AUDIO_PROCESSOR_RESEARCH.nativeVarispeed.licensing,
        browserCompatibility: AUDIO_PROCESSOR_RESEARCH.nativeVarispeed.safariStatus,
        formantPreservation: false,
        latencySeconds: 0,
        artifactsDisclosed: `Signalsmith AudioWorklet unavailable (${this.failureReason || 'worklet error'}); playing original audio directly through originalAudioGainNode.`,
        recommendation: AUDIO_PROCESSOR_RESEARCH.signalsmithStretch.recommendation,
      };
    }

    return {
      algorithm: AUDIO_PROCESSOR_RESEARCH.signalsmithStretch.name,
      licensing: AUDIO_PROCESSOR_RESEARCH.signalsmithStretch.licensing,
      browserCompatibility: AUDIO_PROCESSOR_RESEARCH.signalsmithStretch.safariStatus,
      formantPreservation: true,
      latencySeconds: this.latencySec,
      artifactsDisclosed: `Signalsmith Stretch WASM AudioWorklet ${this.ready ? 'ready' : 'pending user gesture'} (latency ${(this.latencySec * 1000).toFixed(0)}ms compensated in master clock). Independent semitone pitch shifting and pitch-preserving tempo stretching (optimal quality 0.75x–1.50x).`,
      recommendation: AUDIO_PROCESSOR_RESEARCH.signalsmithStretch.recommendation,
    };
  }
}

export type PlaybackStateListener = (state: {
  isPlaying: boolean;
  currentSec: number;
  durationSec: number;
  syncEnabled: boolean;
  isAudioLoaded: boolean;
  tempoRatio: number;
  transpose: number;
  originalVolume: number;
  midiVolume: number;
  isOriginalMuted: boolean;
  isMidiMuted: boolean;
}) => void;

interface ClockSegment {
  startContextTime: number;
  endContextTime: number;
  startTimelineSec: number;
  rate: number;
}

/**
 * Master Clock Synchronized Audio/MIDI Player
 */
export class SynchronizedAudioPlayer {
  private rawContext: AudioContext | null = null;
  public isPlaying: boolean = false;
  public syncEnabled: boolean = true; // True: Play Original Audio + MIDI, False: MIDI Only

  // Master Clock Anchors (anchored to AudioContext.currentTime)
  private anchorContextTime: number = 0;
  private anchorTimelineSec: number = 0;
  private prevClockSegment: ClockSegment | null = null;
  public tempoRatio: number = 1.0;
  public transpose: number = 0;
  public durationSec: number = 0;

  // Audio Buffer & Metadata
  private cachedAudioBuffer: AudioBuffer | null = null;
  private currentSongId: string | null = null;
  private currentAudioUrl: string | null = null;
  private audioUrlAcquiredAt: number = 0;
  private audioLoadingPromise: Promise<boolean> | null = null;
  private audioLoadingUrl: string | null = null;

  // Fallback Direct AudioBufferSourceNode (used automatically if Signalsmith fails)
  private fallbackSourceNode: AudioBufferSourceNode | null = null;

  // Play request cancellation token so pause() aborts in-flight async play()
  private playAttemptToken: number = 0;

  // MIDI Scheduling (monotonic high-water mark in timeline seconds)
  private midiNotes: MIDINote[] = [];
  private lastScheduledTimelineSec: number = 0;
  private schedulerTimerId: number | null = null;

  // Single Signalsmith Stretch Processor per song session
  public processor: SignalsmithAudioProcessor;

  // Listeners
  private stateListeners: Set<PlaybackStateListener> = new Set();

  constructor() {
    this.processor = new SignalsmithAudioProcessor(this);
  }

  public getAudioContext(): AudioContext {
    if (!this.rawContext) {
      this.rawContext = synthInstance.getAudioContext();
    }
    return this.rawContext;
  }

  public subscribe(listener: PlaybackStateListener): () => void {
    this.stateListeners.add(listener);
    this.notifyState();
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private notifyState(): void {
    if (this.stateListeners.size === 0) return;
    const state = {
      isPlaying: this.isPlaying,
      currentSec: this.getCurrentTimelineSec(),
      durationSec: this.durationSec,
      syncEnabled: this.syncEnabled,
      isAudioLoaded: Boolean(this.cachedAudioBuffer),
      tempoRatio: this.tempoRatio,
      transpose: this.transpose,
      originalVolume: synthInstance.getOriginalAudioVolume(),
      midiVolume: synthInstance.getMidiVolume(),
      isOriginalMuted: synthInstance.isOriginalAudioMuted(),
      isMidiMuted: synthInstance.isMidiMuted(),
    };
    this.stateListeners.forEach(fn => fn(state));
  }

  public getCurrentSongId(): string | null {
    return this.currentSongId;
  }

  public hasLoadedAudio(): boolean {
    return Boolean(this.cachedAudioBuffer);
  }

  /**
   * Starts direct Web Audio fallback playback (`AudioBufferSourceNode -> originalAudioGainNode`)
   * when Signalsmith AudioWorklet cannot initialize or encounters a runtime processor error.
   */
  private startFallbackAudio(offsetSec: number, atContextTime: number): void {
    this.stopFallbackAudio();
    if (!this.cachedAudioBuffer || !this.syncEnabled) return;

    try {
      const ctx = this.getAudioContext();
      const src = ctx.createBufferSource();
      src.buffer = this.cachedAudioBuffer;
      src.playbackRate.setValueAtTime(this.tempoRatio, ctx.currentTime);

      const connected = connectSourceToOriginalBus(ctx, src);
      if (!connected) return;

      const safeOffset = Math.max(0, Math.min(this.cachedAudioBuffer.duration, offsetSec));
      if (safeOffset >= this.cachedAudioBuffer.duration) return;

      src.onended = () => {
        if (this.fallbackSourceNode === src) {
          this.fallbackSourceNode = null;
        }
      };

      src.start(Math.max(ctx.currentTime, atContextTime), safeOffset);
      this.fallbackSourceNode = src;
    } catch (err: any) {
      console.error('[SynchronizedPlayer] Direct fallback playback failed:', err?.message);
    }
  }

  private stopFallbackAudio(): void {
    if (this.fallbackSourceNode) {
      try {
        this.fallbackSourceNode.onended = null;
        this.fallbackSourceNode.stop();
      } catch (_) {}
      try {
        this.fallbackSourceNode.disconnect();
      } catch (_) {}
      this.fallbackSourceNode = null;
    }
  }

  /**
   * Invoked by SignalsmithAudioProcessor if an AudioWorklet processorerror occurs mid-playback.
   */
  public handleProcessorRuntimeFailure(_reason: string): void {
    if (!this.isPlaying || !this.syncEnabled || !this.cachedAudioBuffer) return;
    const ctx = this.getAudioContext();
    const currentPos = this.getCurrentTimelineSec();
    this.prevClockSegment = null;
    this.anchorTimelineSec = currentPos;
    this.anchorContextTime = ctx.currentTime;
    this.startFallbackAudio(currentPos, ctx.currentTime);
    this.notifyState();
  }

  /**
   * Updates active song ID cleanly (e.g. when DB songId is backfilled after initial jobId load)
   * without tearing down the decoded AudioBuffer or Signalsmith Stretch session.
   */
  public promoteSongId(fromId: string, toId: string): void {
    if (!fromId || !toId || fromId === toId) return;
    if (this.currentSongId === fromId) {
      this.currentSongId = toId;
      this.processor.renameSession(fromId, toId);
    }
  }

  /**
   * Updates active MIDI notes (e.g. when user toggles instrument tracks) without resetting playback
   */
  public setMidiNotes(notes: MIDINote[], durationSec?: number): void {
    this.midiNotes = [...notes].sort((a, b) => a.time - b.time);
    if (typeof durationSec === 'number' && durationSec > 0) {
      this.durationSec = Math.max(durationSec, this.cachedAudioBuffer?.duration || 0);
    }
  }

  /**
   * Evaluates timeline position (seconds) at any given AudioContext timestamp,
   * accounting cleanly for any active tempo transition segment and latency pre-fill.
   */
  private getTimelineSecAtContextTime(ctxTime: number): number {
    if (!this.isPlaying) {
      return this.anchorTimelineSec;
    }

    if (this.prevClockSegment && ctxTime < this.prevClockSegment.endContextTime) {
      const elapsed = Math.max(0, ctxTime - this.prevClockSegment.startContextTime);
      const pos = this.prevClockSegment.startTimelineSec + elapsed * this.prevClockSegment.rate;
      return Math.max(0, Math.min(this.durationSec || 9999, pos));
    }

    const elapsedRealSec = Math.max(0, ctxTime - this.anchorContextTime);
    const currentTimeline = this.anchorTimelineSec + elapsedRealSec * this.tempoRatio;
    return Math.max(0, Math.min(this.durationSec || 9999, currentTimeline));
  }

  private getRateAtContextTime(ctxTime: number): number {
    if (this.prevClockSegment && ctxTime < this.prevClockSegment.endContextTime) {
      return this.prevClockSegment.rate;
    }
    return this.tempoRatio;
  }

  /**
   * Hardware Master Clock: Calculates current timeline position with latency alignment and zero drift
   */
  public getCurrentTimelineSec(): number {
    if (!this.isPlaying) {
      return this.anchorTimelineSec;
    }
    return this.getTimelineSecAtContextTime(this.getAudioContext().currentTime);
  }

  /**
   * Sets up song context, audio URL, and MIDI notes
   */
  public async loadSong(params: {
    songId: string;
    audioUrl?: string | null;
    midiNotes: MIDINote[];
    durationSec?: number;
    initialSettings?: any;
  }): Promise<void> {
    this.playAttemptToken++;
    this.pause();
    this.stopFallbackAudio();

    const isNewSongSession = this.currentSongId !== params.songId;
    if (isNewSongSession) {
      this.processor.dispose();
      this.cachedAudioBuffer = null;
      this.audioLoadingPromise = null;
      this.audioLoadingUrl = null;
    }

    this.currentSongId = params.songId;
    this.midiNotes = [...params.midiNotes].sort((a, b) => a.time - b.time);

    // Calculate duration from notes or parameter
    const maxNoteEndSec = this.midiNotes.reduce((max, n) => {
      const end = (n.time + n.duration) / 1000;
      return end > max ? end : max;
    }, 0);
    this.durationSec = Math.max(params.durationSec || 0, maxNoteEndSec);

    // Apply settings if present
    if (params.initialSettings) {
      const s = params.initialSettings;
      if (typeof s.originalAudioVolume === 'number') synthInstance.setOriginalAudioVolume(s.originalAudioVolume);
      if (typeof s.midiVolume === 'number') synthInstance.setMidiVolume(s.midiVolume);
      if (typeof s.mutedOriginal === 'boolean') synthInstance.setOriginalAudioMuted(s.mutedOriginal);
      if (typeof s.mutedMidi === 'boolean') synthInstance.setMidiMuted(s.mutedMidi);
      if (typeof s.syncEnabled === 'boolean') this.syncEnabled = s.syncEnabled;
      if (typeof s.transpose === 'number') this.setTranspose(s.transpose);
      if (typeof s.tempoRatio === 'number') this.setTempo(s.tempoRatio);
    }

    this.prevClockSegment = null;
    this.anchorTimelineSec = 0;
    this.lastScheduledTimelineSec = 0;
    this.anchorContextTime = this.getAudioContext().currentTime;

    // Fetch & decode original audio buffer; Signalsmith worklet initializes once AudioContext is running
    if (params.audioUrl) {
      this.currentAudioUrl = params.audioUrl;
      this.audioUrlAcquiredAt = Date.now();
      await this.fetchAndDecodeAudio(params.audioUrl);
    } else {
      this.cachedAudioBuffer = null;
      this.currentAudioUrl = null;
      this.processor.dispose();
    }

    this.notifyState();
  }

  /**
   * Fetches fresh presigned R2 URL from backend if existing one is close to expiring (50+ min old)
   */
  public async ensureFreshAudioUrl(): Promise<string | null> {
    if (!this.currentSongId || !this.currentAudioUrl) return this.currentAudioUrl;

    // Skip refresh for local blob URLs
    if (this.currentAudioUrl.startsWith('blob:') || this.currentAudioUrl.startsWith('data:')) {
      return this.currentAudioUrl;
    }

    const tokenAgeMs = Date.now() - this.audioUrlAcquiredAt;
    const MAX_AGE_MS = 50 * 60 * 1000; // 50 minutes (well before 60-min R2 expiry)

    if (tokenAgeMs < MAX_AGE_MS) {
      return this.currentAudioUrl;
    }

    try {
      console.log(`[SynchronizedPlayer] Refreshing presigned R2 URL for song ${this.currentSongId}...`);
      const resp = await authFetch(`/api/songs/${this.currentSongId}/audio-url`);
      const data = await resp.json();
      if (data.success && data.audioUrl) {
        this.currentAudioUrl = data.audioUrl;
        this.audioUrlAcquiredAt = Date.now();
        console.log(`[SynchronizedPlayer] Fresh presigned URL acquired successfully.`);
        return data.audioUrl;
      }
    } catch (err: any) {
      console.warn('[SynchronizedPlayer] Could not refresh presigned URL:', err?.message);
    }
    return this.currentAudioUrl;
  }

  /**
   * Decodes audio stream into Web Audio AudioBuffer.
   * Deduplicates concurrent calls so play() awaits an in-flight download/decode.
   * Only initializes the Signalsmith AudioWorklet here if AudioContext is already running;
   * otherwise worklet initialization happens cleanly after user interaction resumes AudioContext in play().
   */
  public async fetchAndDecodeAudio(url: string): Promise<boolean> {
    if (this.audioLoadingPromise && this.audioLoadingUrl === url) {
      return await this.audioLoadingPromise;
    }

    const targetSongId = this.currentSongId;
    const task = (async () => {
      try {
        const ctx = this.getAudioContext();
        const response = await fetch(url);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status} fetching audio`);
        }

        const arrayBuffer = await response.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuffer);

        // Ignore stale decode if user switched songs mid-fetch
        if (this.currentSongId !== targetSongId) {
          return false;
        }

        this.cachedAudioBuffer = decoded;
        if (decoded.duration > this.durationSec) {
          this.durationSec = decoded.duration;
        }

        if (ctx.state === 'running') {
          const sessionKey = this.currentSongId || url;
          await this.processor.loadBufferForSession(sessionKey, decoded);
        }

        this.notifyState();
        return true;
      } catch (err: any) {
        console.warn('[SynchronizedPlayer] Audio decode notice:', err?.message);
        if (this.currentSongId === targetSongId) {
          this.cachedAudioBuffer = null;
          this.notifyState();
        }
        return false;
      }
    })();

    this.audioLoadingUrl = url;
    this.audioLoadingPromise = task;
    try {
      return await task;
    } finally {
      if (this.audioLoadingPromise === task) {
        this.audioLoadingPromise = null;
        this.audioLoadingUrl = null;
      }
    }
  }

  /**
   * Sets AudioBuffer directly (e.g. from local file drag-and-drop or Blob)
   */
  public async setDirectAudioBuffer(buffer: AudioBuffer): Promise<void> {
    this.cachedAudioBuffer = buffer;
    if (buffer.duration > this.durationSec) {
      this.durationSec = buffer.duration;
    }
    const ctx = this.getAudioContext();
    if (ctx.state === 'running') {
      const sessionKey = this.currentSongId || 'direct-buffer';
      await this.processor.loadBufferForSession(sessionKey, buffer);
    }
    this.notifyState();
  }

  /**
   * Coordinated Master Playback Start / Resume
   * 1. Resumes AudioContext on user gesture BEFORE initializing AudioWorklet
   * 2. Awaits audio buffer decode + full Signalsmith AudioWorklet readiness
   * 3. Automatically falls back to direct AudioBufferSourceNode if Signalsmith fails
   */
  public async play(startSec?: number): Promise<void> {
    const attemptToken = ++this.playAttemptToken;

    if (typeof startSec === 'number') {
      this.anchorTimelineSec = Math.max(0, Math.min(this.durationSec || 9999, startSec));
    }

    if (this.anchorTimelineSec >= this.durationSec && this.durationSec > 0) {
      this.anchorTimelineSec = 0;
    }

    // 1. Must resume AudioContext on first user interaction before initializing AudioWorklet
    const ctx = await synthInstance.ensureRunning();
    this.rawContext = ctx;
    if (attemptToken !== this.playAttemptToken) return;

    // 2. Wait for any in-flight fetch/decode or fetch fresh R2 URL if needed
    if (this.audioLoadingPromise) {
      await this.audioLoadingPromise;
      if (attemptToken !== this.playAttemptToken) return;
    }

    if (this.currentAudioUrl && !this.cachedAudioBuffer) {
      const freshUrl = await this.ensureFreshAudioUrl();
      if (attemptToken !== this.playAttemptToken) return;
      if (freshUrl) {
        await this.fetchAndDecodeAudio(freshUrl);
        if (attemptToken !== this.playAttemptToken) return;
      }
    } else if (this.currentAudioUrl) {
      void this.ensureFreshAudioUrl();
    }

    // 3. Ensure Signalsmith node & latency measurement are completely ready (or failed -> fallback) before starting clock
    if (this.cachedAudioBuffer) {
      if (!this.processor.isReady() && !this.processor.isFallbackActive()) {
        await this.processor.loadBufferForSession(
          this.currentSongId || 'active-session',
          this.cachedAudioBuffer
        );
        if (attemptToken !== this.playAttemptToken) return;
      } else {
        await this.processor.ensureReady();
        if (attemptToken !== this.playAttemptToken) return;
      }
    }

    if (this.anchorTimelineSec >= this.durationSec && this.durationSec > 0) {
      this.anchorTimelineSec = 0;
    }

    this.stopFallbackAudio();

    const useSignalsmith = Boolean(
      this.cachedAudioBuffer &&
      this.syncEnabled &&
      this.processor.isReady() &&
      !this.processor.isFallbackActive()
    );

    if (useSignalsmith) {
      const latencySec = this.processor.getLatencySeconds();
      const scheduledStartCtxTime = ctx.currentTime + latencySec;

      this.prevClockSegment = null;
      this.anchorContextTime = scheduledStartCtxTime;
      this.lastScheduledTimelineSec = this.anchorTimelineSec;

      const started = await this.processor.startPlaybackAsync(
        this.anchorTimelineSec,
        scheduledStartCtxTime,
        this.tempoRatio,
        this.transpose
      );
      if (attemptToken !== this.playAttemptToken) {
        this.processor.stopPlayback(ctx.currentTime);
        return;
      }

      if (!started && this.cachedAudioBuffer && this.syncEnabled) {
        // Signalsmith failed right at schedule time: fall back immediately to direct BufferSource
        const now = ctx.currentTime;
        this.anchorContextTime = now;
        this.startFallbackAudio(this.anchorTimelineSec, now);
      }
    } else {
      this.processor.stopPlayback(ctx.currentTime);
      const now = ctx.currentTime;
      this.prevClockSegment = null;
      this.anchorContextTime = now;
      this.lastScheduledTimelineSec = this.anchorTimelineSec;

      if (this.cachedAudioBuffer && this.syncEnabled) {
        this.startFallbackAudio(this.anchorTimelineSec, now);
      }
    }

    this.isPlaying = true;
    this.notifyState();

    // Start microsecond scheduler loop for MIDI notes
    this.startSchedulerLoop();
  }

  /**
   * Coordinated Pause
   */
  public pause(): void {
    this.playAttemptToken++;
    if (!this.isPlaying) {
      this.stopFallbackAudio();
      return;
    }

    this.anchorTimelineSec = this.getCurrentTimelineSec();
    this.lastScheduledTimelineSec = this.anchorTimelineSec;
    this.prevClockSegment = null;
    this.isPlaying = false;

    this.processor.stopPlayback(this.getAudioContext().currentTime);
    this.stopFallbackAudio();
    this.stopSchedulerLoop();
    synthInstance.silenceAll();

    this.notifyState();
  }

  /**
   * Coordinated Seek
   */
  public seek(targetSec: number): void {
    const clampedSec = Math.max(0, Math.min(this.durationSec || 9999, targetSec));
    const wasPlaying = this.isPlaying;
    const ctx = this.getAudioContext();

    if (wasPlaying) {
      this.processor.stopPlayback(ctx.currentTime);
      this.stopFallbackAudio();
      this.stopSchedulerLoop();
      synthInstance.silenceAll();

      const useSignalsmith = Boolean(
        this.cachedAudioBuffer &&
        this.syncEnabled &&
        this.processor.isReady() &&
        !this.processor.isFallbackActive()
      );
      const effectiveLatency = useSignalsmith ? this.processor.getLatencySeconds() : 0;
      const scheduledStartCtxTime = ctx.currentTime + effectiveLatency;

      this.prevClockSegment = null;
      this.anchorTimelineSec = clampedSec;
      this.anchorContextTime = scheduledStartCtxTime;
      this.lastScheduledTimelineSec = clampedSec;

      if (useSignalsmith) {
        this.processor.startPlayback(
          clampedSec,
          scheduledStartCtxTime,
          this.tempoRatio,
          this.transpose
        );
      } else if (this.cachedAudioBuffer && this.syncEnabled) {
        this.startFallbackAudio(clampedSec, scheduledStartCtxTime);
      }
      this.startSchedulerLoop();
    } else {
      this.prevClockSegment = null;
      this.anchorTimelineSec = clampedSec;
      this.lastScheduledTimelineSec = clampedSec;
      synthInstance.silenceAll();
    }

    this.notifyState();
  }

  /**
   * Microsecond precision lookahead MIDI note scheduler
   * Evaluates MIDI note timestamps against AudioContext.currentTime hardware clock (with Signalsmith latency offset)
   */
  private startSchedulerLoop(): void {
    this.stopSchedulerLoop();

    const latencySec = this.cachedAudioBuffer && this.processor.isReady()
      ? this.processor.getLatencySeconds()
      : 0;
    const LOOKAHEAD_SEC = Math.max(0.22, latencySec + 0.12);
    const TICK_INTERVAL_MS = 25; // 40Hz check rate

    const schedule = () => {
      if (!this.isPlaying) return;

      const ctx = this.getAudioContext();
      const currentRealTime = ctx.currentTime;

      const windowStartSec = this.lastScheduledTimelineSec;
      const windowEndTimelineSec = this.getTimelineSecAtContextTime(currentRealTime + LOOKAHEAD_SEC);

      if (windowEndTimelineSec > windowStartSec) {
        // Binary search to first note >= windowStartSec
        let low = 0;
        let high = this.midiNotes.length;
        while (low < high) {
          const mid = (low + high) >> 1;
          if (this.midiNotes[mid].time / 1000 < windowStartSec) low = mid + 1;
          else high = mid;
        }

        for (let i = low; i < this.midiNotes.length; i++) {
          const note = this.midiNotes[i];
          const noteStartSec = note.time / 1000;
          if (noteStartSec >= windowEndTimelineSec) break;

          if (noteStartSec >= windowStartSec) {
            let triggerAtContextTime: number;
            let activeRate = this.tempoRatio;

            if (this.prevClockSegment) {
              const segEndTimeline =
                this.prevClockSegment.startTimelineSec +
                (this.prevClockSegment.endContextTime - this.prevClockSegment.startContextTime) *
                  this.prevClockSegment.rate;

              if (noteStartSec < segEndTimeline) {
                activeRate = this.prevClockSegment.rate;
                triggerAtContextTime =
                  this.prevClockSegment.startContextTime +
                  (noteStartSec - this.prevClockSegment.startTimelineSec) / this.prevClockSegment.rate;
              } else {
                triggerAtContextTime =
                  this.anchorContextTime +
                  (noteStartSec - this.anchorTimelineSec) / this.tempoRatio;
              }
            } else {
              triggerAtContextTime =
                this.anchorContextTime +
                (noteStartSec - this.anchorTimelineSec) / this.tempoRatio;
            }

            const noteDurSec = Math.max(0.08, note.duration / 1000);
            const delaySec = Math.max(0, triggerAtContextTime - currentRealTime);
            const scaledDurSec = noteDurSec / activeRate;

            const transposedPitch = Math.max(21, Math.min(108, note.note + this.transpose));
            try {
              synthInstance.playNote(transposedPitch, delaySec, scaledDurSec, note.velocity);
            } catch (_) {}
          }
        }

        this.lastScheduledTimelineSec = windowEndTimelineSec;
      }

      this.schedulerTimerId = window.setTimeout(schedule, TICK_INTERVAL_MS);
    };

    schedule();
  }

  private stopSchedulerLoop(): void {
    if (this.schedulerTimerId !== null) {
      clearTimeout(this.schedulerTimerId);
      this.schedulerTimerId = null;
    }
  }

  /**
   * Toggles Synchronized Audio + MIDI vs MIDI Only without tearing down Signalsmith Stretch
   */
  public setSyncEnabled(enabled: boolean): void {
    this.syncEnabled = enabled;
    if (this.isPlaying) {
      const ctx = this.getAudioContext();
      if (enabled && this.cachedAudioBuffer) {
        if (this.processor.isReady() && !this.processor.isFallbackActive()) {
          const latencySec = this.processor.getLatencySeconds();
          const targetCtxTime = ctx.currentTime + latencySec;
          const targetTimelineSec = this.getTimelineSecAtContextTime(targetCtxTime);
          this.stopFallbackAudio();
          this.processor.startPlayback(
            targetTimelineSec,
            targetCtxTime,
            this.tempoRatio,
            this.transpose
          );
        } else {
          this.processor.stopPlayback(ctx.currentTime);
          this.startFallbackAudio(this.getCurrentTimelineSec(), ctx.currentTime);
        }
      } else {
        this.processor.stopPlayback(ctx.currentTime);
        this.stopFallbackAudio();
      }
    }
    this.notifyState();
  }

  /**
   * Sets Tempo Ratio (e.g. 0.75 = 75%, 1.0 = 100%, 1.5 = 150%) without changing original audio pitch
   */
  public setTempo(ratio: number): void {
    const clamped = Math.max(0.25, Math.min(2.0, ratio));
    if (Math.abs(clamped - this.tempoRatio) < 0.0001) return;

    if (this.isPlaying) {
      const ctx = this.getAudioContext();
      const now = ctx.currentTime;
      const useSignalsmith = Boolean(
        this.cachedAudioBuffer &&
        this.processor.isReady() &&
        !this.processor.isFallbackActive()
      );
      const latencySec = useSignalsmith ? this.processor.getLatencySeconds() : 0;
      const transitionCtxTime = Math.max(this.anchorContextTime, now + latencySec);
      const posNow = this.getTimelineSecAtContextTime(now);
      const rateNow = this.getRateAtContextTime(now);
      const posAtTransition = posNow + Math.max(0, transitionCtxTime - now) * rateNow;

      if (transitionCtxTime > now) {
        this.prevClockSegment = {
          startContextTime: now,
          endContextTime: transitionCtxTime,
          startTimelineSec: posNow,
          rate: rateNow,
        };
      } else {
        this.prevClockSegment = null;
      }

      this.anchorContextTime = transitionCtxTime;
      this.anchorTimelineSec = posAtTransition;
      this.tempoRatio = clamped;

      if (useSignalsmith && this.syncEnabled) {
        this.processor.scheduleTempoTransition(
          transitionCtxTime,
          posAtTransition,
          clamped,
          this.transpose
        );
      } else {
        this.processor.setTempo(clamped);
        if (this.fallbackSourceNode) {
          try {
            this.fallbackSourceNode.playbackRate.setValueAtTime(clamped, now);
          } catch (_) {}
        }
      }
    } else {
      this.tempoRatio = clamped;
      this.processor.setTempo(clamped);
    }
    this.notifyState();
  }

  /**
   * Sets Transposition in semitones (-12 to +12) on BOTH MIDI and Original Audio simultaneously
   */
  public setTranspose(semitones: number): void {
    this.transpose = semitones;
    this.processor.setTransposeSemitones(semitones);
    this.notifyState();
  }

  /**
   * Volume Controls (persisted to songs.settings)
   */
  public setOriginalAudioVolume(vol: number): void {
    synthInstance.setOriginalAudioVolume(vol);
    this.notifyState();
  }

  public setMidiVolume(vol: number): void {
    synthInstance.setMidiVolume(vol);
    this.notifyState();
  }

  public setOriginalAudioMuted(muted: boolean): void {
    synthInstance.setOriginalAudioMuted(muted);
    this.notifyState();
  }

  public setMidiMuted(muted: boolean): void {
    synthInstance.setMidiMuted(muted);
    this.notifyState();
  }

  public destroy(): void {
    this.pause();
    this.stopFallbackAudio();
    this.processor.dispose();
    this.cachedAudioBuffer = null;
    this.midiNotes = [];
    this.stateListeners.clear();
  }
}

// Global Singleton Instance
export const synchronizedPlayer = new SynchronizedAudioPlayer();
