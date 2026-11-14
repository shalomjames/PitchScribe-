import * as Tone from 'tone';

export type InstrumentType = 'grand' | 'felt' | 'upright' | 'rhodes' | 'wurlitzer';

export interface InstrumentInfo {
  id: InstrumentType;
  name: string;
  category: string;
  source: string;
  license: string;
  description: string;
  velocityLayers: number;
}

export const INSTRUMENT_DEFINITIONS: InstrumentInfo[] = [
  {
    id: 'grand',
    name: 'Grand Piano',
    category: 'Acoustic',
    source: 'Salamander Grand Piano (Yamaha C5)',
    license: 'Creative Commons Attribution 3.0 (CC-BY 3.0) by Alexander Holm',
    description: 'Concert Yamaha C5 grand piano with authentic hammer response and 3 dynamic velocity layers (soft, medium, hard).',
    velocityLayers: 3
  },
  {
    id: 'felt',
    name: 'Felt Piano',
    category: 'Acoustic',
    source: 'Upright Piano KW (Acoustic Felt Strip)',
    license: 'Creative Commons Attribution 3.0 (CC-BY 3.0)',
    description: 'Intimate, warm felt upright piano with muted felt hammer dampening and 2 velocity layers.',
    velocityLayers: 2
  },
  {
    id: 'upright',
    name: 'Upright Piano',
    category: 'Acoustic',
    source: 'Upright Piano KW (simplesoundbank.com / FreePats)',
    license: 'Creative Commons Attribution 3.0 (CC-BY 3.0)',
    description: 'Crisp, resonant studio upright piano with punchy transient clarity and 2 velocity layers.',
    velocityLayers: 2
  },
  {
    id: 'rhodes',
    name: 'Rhodes EP',
    category: 'Vintage Keys',
    source: 'Rhodes MKII (stereo multi-sampled)',
    license: 'Creative Commons Attribution 3.0 (CC-BY 3.0)',
    description: 'Classic vintage Rhodes MKII electric piano with chiming bell tines, warm body, and biting bark across 3 velocity layers.',
    velocityLayers: 3
  }
];

export type CalibrationPresetId = 'natural' | 'soft' | 'warm' | 'concert';

export interface CalibrationPreset {
  id: CalibrationPresetId;
  name: string;
  tagline: string;
  description: string;
  reverbWet: number;       // e.g. 0.20 (20%)
  reverbDry: number;       // e.g. 1.00 (100%)
  preDelayMs: number;      // e.g. 20ms
  releaseSec: number;      // e.g. 1.0s
  toneCutoffHz: number;    // acoustic lowpass frequency (Hz)
  transformVelocity: (rawVel: number) => number;
}

export const CALIBRATION_PRESETS: Record<CalibrationPresetId, CalibrationPreset> = {
  natural: {
    id: 'natural',
    name: 'Natural',
    tagline: 'Balanced Dynamics',
    description: 'Calibrated exponential curve (25 + 80*(v/127)^0.7, clamped 105) preserving note-to-note expression while eliminating harsh hammer clangs.',
    reverbWet: 0.20,
    reverbDry: 1.00,
    preDelayMs: 20,
    releaseSec: 1.0,
    toneCutoffHz: 8500,
    transformVelocity: (v: number) => {
      const norm = Math.max(0, Math.min(1, v / 127));
      const out = 25 + 80 * Math.pow(norm, 0.7);
      return Math.max(1, Math.min(105, Math.round(out)));
    }
  },
  soft: {
    id: 'soft',
    name: 'Soft',
    tagline: 'Velvety & Intimate',
    description: 'Subdued hammer response favoring soft/medium layers with gentle 4.2kHz acoustic warmth for romantic and meditative pieces.',
    reverbWet: 0.24,
    reverbDry: 0.95,
    preDelayMs: 24,
    releaseSec: 1.2,
    toneCutoffHz: 4200,
    transformVelocity: (v: number) => {
      const norm = Math.max(0, Math.min(1, v / 127));
      const out = 18 + 62 * Math.pow(norm, 0.85);
      return Math.max(1, Math.min(80, Math.round(out)));
    }
  },
  warm: {
    id: 'warm',
    name: 'Warm',
    tagline: 'Deep Acoustic Body',
    description: 'Rounded treble with full-bodied low-mid resonance (5.5kHz cutoff) and medium room acoustics.',
    reverbWet: 0.22,
    reverbDry: 1.00,
    preDelayMs: 20,
    releaseSec: 1.1,
    toneCutoffHz: 5500,
    transformVelocity: (v: number) => {
      const norm = Math.max(0, Math.min(1, v / 127));
      const out = 22 + 70 * Math.pow(norm, 0.75);
      return Math.max(1, Math.min(92, Math.round(out)));
    }
  },
  concert: {
    id: 'concert',
    name: 'Concert',
    tagline: 'Grand Hall Presence',
    description: 'Expanded dynamic breath with grand hall 28ms pre-delay and open high-frequency harmonic brilliance.',
    reverbWet: 0.28,
    reverbDry: 1.00,
    preDelayMs: 28,
    releaseSec: 1.4,
    toneCutoffHz: 14000,
    transformVelocity: (v: number) => {
      const norm = Math.max(0, Math.min(1, v / 127));
      const out = 20 + 95 * Math.pow(norm, 0.7);
      return Math.max(1, Math.min(115, Math.round(out)));
    }
  }
};

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToNoteName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  const noteName = NOTE_NAMES[midi % 12];
  return `${noteName}${octave}`;
}

type LoadingListener = (loading: boolean, instrumentId: InstrumentType) => void;
export type DynamicMonitorListener = (data: {
  noteNumber: number;
  noteName: string;
  rawVelocity: number;
  outputVelocity: number;
  gainAmplitude: number;
  layer: 'soft' | 'medium' | 'hard';
  isCalibrated: boolean;
  preset: CalibrationPresetId;
}) => void;

interface VelocityLayers {
  soft?: Tone.Sampler;
  medium?: Tone.Sampler;
  hard?: Tone.Sampler;
}

const GRAND_UPRIGHT_SAMPLE_MAP: Record<string, string> = {
  A0: 'A0.mp3',
  C1: 'C1.mp3',
  'D#1': 'Ds1.mp3',
  'F#1': 'Fs1.mp3',
  A1: 'A1.mp3',
  C2: 'C2.mp3',
  'D#2': 'Ds2.mp3',
  'F#2': 'Fs2.mp3',
  A2: 'A2.mp3',
  C3: 'C3.mp3',
  'D#3': 'Ds3.mp3',
  'F#3': 'Fs3.mp3',
  A3: 'A3.mp3',
  C4: 'C4.mp3',
  'D#4': 'Ds4.mp3',
  'F#4': 'Fs4.mp3',
  A4: 'A4.mp3',
  C5: 'C5.mp3',
  'D#5': 'Ds5.mp3',
  'F#5': 'Fs5.mp3',
  A5: 'A5.mp3',
  C6: 'C6.mp3',
  'D#6': 'Ds6.mp3',
  'F#6': 'Fs6.mp3',
  A6: 'A6.mp3',
  C7: 'C7.mp3',
  'D#7': 'Ds7.mp3',
  'F#7': 'Fs7.mp3',
  A7: 'A7.mp3',
  C8: 'C8.mp3'
};

const RHODES_SAMPLE_MAP: Record<string, string> = {
  F1: 'F1.mp3',
  B1: 'B1.mp3',
  E2: 'E2.mp3',
  A2: 'A2.mp3',
  D3: 'D3.mp3',
  G3: 'G3.mp3',
  B3: 'B3.mp3',
  D4: 'D4.mp3',
  F4: 'F4.mp3',
  B4: 'B4.mp3',
  E5: 'E5.mp3',
  A5: 'A5.mp3',
  D6: 'D6.mp3',
  G6: 'G6.mp3',
  C7: 'C7.mp3'
};

/**
 * High-performance Sample-Based Instrument Audio Engine
 * Features:
 * - Dynamic velocity remapping that keeps original MIDI data intact
 * - Separated velocity-layer selection from smooth amplitude scaling
 * - 20ms pre-delay convolution room reverb with 20% wet / 100% dry balance
 * - 4 acoustic calibration presets: Natural, Soft, Warm, Concert
 * - Real-time A/B testing toggle comparing calibrated audio vs original bypass
 * - Non-destructive MIDI keyboard curve support and 75/127 interactive defaults
 */
export class SampledAudioEngine {
  private isInitialized: boolean = false;
  private playbackContextConfigured: boolean = false;
  private masterGain: Tone.Gain | null = null;
  private analyserNode: AnalyserNode | null = null;
  private fallbackSynth: Tone.PolySynth | null = null;

  // Calibration & Softness Engine State
  public calibrationEnabled: boolean = true;
  public activePresetId: CalibrationPresetId = 'natural';
  public midiKeyboardCurveEnabled: boolean = false; // By default preserve physical MIDI keyboard touch 1:1

  // Acoustic EQ & Tone Shaping
  private toneFilterNode: Tone.Filter | null = null;

  // Reverb bus using Web Audio API ConvolverNode + DelayNode Pre-delay
  private reverbInput: Tone.Gain | null = null;
  private preDelayNode: Tone.Delay | null = null;
  private convolverNode: ConvolverNode | null = null;
  private dryGain: Tone.Gain | null = null;
  private wetGain: Tone.Gain | null = null;

  public reverbWet: number = 0.20; // Default 20% wet calibrated
  public reverbDry: number = 1.00; // Default 100% dry preserved
  public preDelayMs: number = 20;  // Default 20ms pre-delay

  // Independent Sub-buses for Unified Synchronized Playback
  private midiGainNode: Tone.Gain | null = null;
  private isMidiBusConnected: boolean = false;
  private originalAudioGainNode: Tone.Gain | null = null;
  public midiVolume: number = 0.30;          // Default 30% transcribed MIDI volume
  public originalAudioVolume: number = 1.00;  // Default 100% original audio volume
  public midiMuted: boolean = false;
  public originalAudioMuted: boolean = false;

  // Multi-velocity Sampler layers per instrument
  private samplers: Map<InstrumentType, VelocityLayers> = new Map();
  private instrumentLoadPromises: Map<InstrumentType, Promise<VelocityLayers>> = new Map();
  private instrumentGains: Map<InstrumentType, Tone.Gain> = new Map();
  private loadingStates: Map<InstrumentType, boolean> = new Map();
  private loadingListeners: Set<LoadingListener> = new Set();
  private monitorListeners: Set<DynamicMonitorListener> = new Set();
  
  public currentInstrument: InstrumentType = 'grand';
  public secondaryInstrument: InstrumentType | null = null;
  public layerBalance: number = 0.5; // 0 = 100% Primary, 1 = 100% Secondary
  public volume: number = 0.8;
  public transpose: number = 0; // in semitones
  public sustainEnabled: boolean = false;
  public releaseSeconds: number = 1.0;

  // Held and sustained notes for natural acoustic damping & pedal release
  private heldNotes: Set<number> = new Set();
  private sustainedNotes: Set<number> = new Set();
  private testTimerIds: number[] = [];
  private graphReady: boolean = false;
  private roomImpulseLoaded: boolean = false;
  private roomImpulsePromise: Promise<void> | null = null;

  constructor() {
    this.loadingStates.set('grand', false);
    this.loadingStates.set('felt', false);
    this.loadingStates.set('upright', false);
    this.loadingStates.set('rhodes', false);
    this.loadingStates.set('wurlitzer', false);
  }

  public isGraphReady(): boolean {
    return (
      this.graphReady &&
      Boolean(
        this.masterGain &&
          this.toneFilterNode &&
          this.reverbInput &&
          this.preDelayNode &&
          this.convolverNode &&
          this.dryGain &&
          this.wetGain &&
          this.midiGainNode &&
          this.originalAudioGainNode
      )
    );
  }

  public preloadAll(instrumentId: InstrumentType = this.currentInstrument): void {
    this.setupAudioGraph();
    if (!this.isInstrumentLoaded(instrumentId)) {
      void this.loadInstrument(instrumentId);
    }
  }

  public getAudioContextState(): string {
    try {
      const rawCtx = Tone.getContext().rawContext as AudioContext;
      return rawCtx?.state || Tone.getContext().state || 'unknown';
    } catch (_) {
      return 'uninitialized';
    }
  }

  private triggerCurrentInstrumentPreloadIfRunning(): void {
    try {
      const rawCtx = Tone.getContext().rawContext as AudioContext | undefined;
      if (rawCtx && rawCtx.state === 'running') {
        if (!this.isInstrumentLoaded(this.currentInstrument)) {
          void this.loadInstrument(this.currentInstrument);
        }
        if (
          this.secondaryInstrument &&
          this.secondaryInstrument !== this.currentInstrument &&
          !this.isInstrumentLoaded(this.secondaryInstrument)
        ) {
          void this.loadInstrument(this.secondaryInstrument);
        }
      }
    } catch (_) {}
  }

  public unlockAudio(): void {
    this.setupAudioGraph();
    try {
      if (typeof window !== 'undefined') {
        const rawCtx = Tone.getContext().rawContext as AudioContext;
        if (rawCtx && rawCtx.state === 'running') {
          this.triggerCurrentInstrumentPreloadIfRunning();
        } else {
          const tasks: Promise<unknown>[] = [];
          if (rawCtx && rawCtx.state !== 'running' && typeof rawCtx.resume === 'function') {
            tasks.push(rawCtx.resume().catch(() => {}));
          }
          if (Tone.getContext().state !== 'running') {
            tasks.push(Tone.start().catch(() => {}));
          }
          if (tasks.length > 0) {
            void Promise.all(tasks).then(() => {
              this.triggerCurrentInstrumentPreloadIfRunning();
            });
          }
        }
      }
      this.isInitialized = true;
    } catch (_) {}
  }

  public async ensureRunning(timeoutMs: number = 2000): Promise<AudioContext> {
    this.setupAudioGraph();
    const rawCtx = Tone.getContext().rawContext as AudioContext;
    if (typeof window !== 'undefined') {
      const tasks: Promise<unknown>[] = [];
      if (rawCtx && rawCtx.state !== 'running' && typeof rawCtx.resume === 'function') {
        tasks.push(rawCtx.resume().catch(() => {}));
      }
      if (Tone.getContext().state !== 'running') {
        tasks.push(Tone.start().catch(() => {}));
      }
      if (tasks.length > 0) {
        await Promise.race([
          Promise.all(tasks),
          new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
        ]);
      }
    }
    this.isInitialized = true;
    this.triggerCurrentInstrumentPreloadIfRunning();
    return Tone.getContext().rawContext as AudioContext;
  }

  public async ensureGraphReady(timeoutMs: number = 2500): Promise<AudioContext> {
    const ctx = await this.ensureRunning(timeoutMs);
    if (!this.isGraphReady()) {
      this.setupAudioGraph();
    }
    if (this.roomImpulsePromise) {
      await Promise.race([
        this.roomImpulsePromise,
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
    this.syncMidiBusConnection();
    this.updateLayerGains();
    return ctx;
  }

  public async init(): Promise<void> {
    this.unlockAudio();
    await this.loadInstrument(this.currentInstrument);
  }

  public async resume(): Promise<void> {
    await this.ensureRunning();
  }

  private createSyntheticImpulseResponse(ctx: AudioContext, duration: number = 1.8, decay: number = 2.2): AudioBuffer {
    const rate = ctx.sampleRate || 44100;
    const length = Math.floor(rate * duration);
    const buffer = ctx.createBuffer(2, length, rate);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);

    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, decay);
      left[i] = (Math.random() * 2 - 1) * env * 0.7;
      right[i] = (Math.random() * 2 - 1) * env * 0.7;
    }
    return buffer;
  }

  private async loadRoomImpulseResponse(ctx: AudioContext, url: string): Promise<void> {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const arrayBuffer = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuffer);
      if (this.convolverNode) {
        this.convolverNode.buffer = decoded;
      }
    } catch (err) {
      console.warn('Using synthetic room impulse response fallback:', err);
    }
  }

  private setupAudioGraph(): void {
    if (this.isGraphReady()) return;

    try {
      if (typeof window !== 'undefined' && !this.playbackContextConfigured) {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          try {
            const playbackCtx = new AudioCtx({ latencyHint: 'playback' });
            Tone.setContext(playbackCtx);
            this.playbackContextConfigured = true;
          } catch (_) {}
        }
        Tone.getContext().lookAhead = 0.05;
      }

      const rawCtx = Tone.getContext().rawContext as AudioContext;

      // Master volume gain node
      if (!this.masterGain) {
        this.masterGain = new Tone.Gain(this.volume);
        this.masterGain.toDestination();
      }

      // Acoustic Tone Filter Node (subtle lowpass shaping for warmth without artificial muting)
      if (!this.toneFilterNode) {
        const currentPreset = CALIBRATION_PRESETS[this.activePresetId];
        const initialCutoff = this.calibrationEnabled ? currentPreset.toneCutoffHz : 20000;
        this.toneFilterNode = new Tone.Filter({
          frequency: initialCutoff,
          type: 'lowpass',
          rolloff: -12,
          Q: 0.7
        });
      }

      // Reverb Bus with Web Audio DelayNode (Pre-delay) & ConvolverNode
      if (!this.reverbInput) {
        this.reverbInput = new Tone.Gain(1.0);
        this.toneFilterNode.connect(this.reverbInput);
      }

      if (!this.preDelayNode) {
        this.preDelayNode = new Tone.Delay({
          delayTime: this.calibrationEnabled ? this.preDelayMs / 1000 : 0,
          maxDelay: 0.1
        });
      }

      if (!this.convolverNode) {
        this.convolverNode = rawCtx.createConvolver();
        this.convolverNode.buffer = this.createSyntheticImpulseResponse(rawCtx, 1.8, 2.2);
      }
      if (!this.roomImpulseLoaded) {
        this.roomImpulseLoaded = true;
        this.roomImpulsePromise = this.loadRoomImpulseResponse(rawCtx, '/assets/audio/reverb/medium-room.wav');
      }

      if (!this.dryGain) {
        this.dryGain = new Tone.Gain(this.calibrationEnabled ? this.reverbDry : 0.89);
      }
      if (!this.wetGain) {
        this.wetGain = new Tone.Gain(this.calibrationEnabled ? this.reverbWet : 0.30);
      }

      // Routing:
      // Independent MIDI Sub-bus (receives dry piano + wet reverb returns)
      if (!this.midiGainNode) {
        this.midiGainNode = new Tone.Gain(this.midiMuted ? 0 : this.midiVolume);
        this.reverbInput.connect(this.dryGain);
        this.dryGain.connect(this.midiGainNode);

        // Wet branch: reverbInput -> preDelayNode -> convolverNode -> wetGain -> midiGainNode
        this.reverbInput.connect(this.preDelayNode);
        const preDelayNative = (this.preDelayNode as any).output || this.preDelayNode;
        preDelayNative.connect(this.convolverNode);

        const wetNative = (this.wetGain as any).input || this.wetGain;
        this.convolverNode.connect(wetNative);
        this.wetGain.connect(this.midiGainNode);
      }

      // Connect MIDI sub-bus to Master Output only when unmuted and > 0 volume
      this.syncMidiBusConnection();

      // Independent Original Audio Sub-bus -> Master Output
      if (!this.originalAudioGainNode) {
        this.originalAudioGainNode = new Tone.Gain(this.originalAudioMuted ? 0 : this.originalAudioVolume);
        this.originalAudioGainNode.connect(this.masterGain);
      }

      // Per-instrument gain nodes
      (['grand', 'felt', 'upright', 'rhodes', 'wurlitzer'] as InstrumentType[]).forEach((inst) => {
        if (!this.instrumentGains.has(inst)) {
          const g = new Tone.Gain(inst === this.currentInstrument ? 1.0 : 0.0);
          g.connect(this.toneFilterNode!);
          this.instrumentGains.set(inst, g);
        }
      });
      this.updateLayerGains();

      // Connect any previously created sampler layers
      this.samplers.forEach((layers, instId) => {
        this.connectSamplerLayers(instId, layers);
      });

      this.graphReady = Boolean(
        this.masterGain &&
          this.toneFilterNode &&
          this.reverbInput &&
          this.preDelayNode &&
          this.convolverNode &&
          this.dryGain &&
          this.wetGain &&
          this.midiGainNode &&
          this.originalAudioGainNode
      );
    } catch (err) {
      this.graphReady = false;
      console.error('Error creating Audio Graph:', err);
    }
  }

  private getOrCreateFallbackSynth(): Tone.PolySynth | null {
    if (this.fallbackSynth) return this.fallbackSynth;
    if (!this.toneFilterNode) return null;
    try {
      this.fallbackSynth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.002, decay: 0.4, sustain: 0.3, release: 0.8 },
      });
      this.fallbackSynth.maxPolyphony = 64;
      this.fallbackSynth.volume.value = -4;
      this.fallbackSynth.connect(this.toneFilterNode);
      return this.fallbackSynth;
    } catch (_) {
      return null;
    }
  }

  private syncMidiBusConnection(): void {
    if (!this.midiGainNode || !this.masterGain) return;
    const shouldConnect = !this.midiMuted && this.midiVolume > 0.001;
    if (shouldConnect && !this.isMidiBusConnected) {
      try {
        this.midiGainNode.connect(this.masterGain);
        this.isMidiBusConnected = true;
      } catch (_) {}
    } else if (!shouldConnect && this.isMidiBusConnected) {
      try {
        this.midiGainNode.disconnect(this.masterGain);
      } catch (_) {
        try { this.midiGainNode.disconnect(); } catch (_) {}
      }
      this.isMidiBusConnected = false;
      this.silenceAll();
    }
  }

  private connectSamplerLayers(instrumentId: InstrumentType, layers: VelocityLayers): void {
    const instGain = this.instrumentGains.get(instrumentId) || this.toneFilterNode || this.masterGain;
    if (!instGain) return;

    [layers.soft, layers.medium, layers.hard].forEach((sampler) => {
      if (sampler) {
        try {
          sampler.connect(instGain);
        } catch (_) {}
      }
    });
  }

  /**
   * Sets Calibration / Softness Engine Preset
   */
  public setCalibrationPreset(presetId: CalibrationPresetId): void {
    const preset = CALIBRATION_PRESETS[presetId];
    if (!preset) return;

    this.activePresetId = presetId;

    if (this.calibrationEnabled) {
      this.reverbWet = preset.reverbWet;
      this.reverbDry = preset.reverbDry;
      this.preDelayMs = preset.preDelayMs;
      this.setRelease(preset.releaseSec);

      if (this.wetGain) this.wetGain.gain.rampTo(this.reverbWet, 0.05);
      if (this.dryGain) this.dryGain.gain.rampTo(this.reverbDry, 0.05);
      if (this.preDelayNode) {
        try {
          this.preDelayNode.delayTime.rampTo(this.preDelayMs / 1000, 0.05);
        } catch (_) {
          this.preDelayNode.delayTime.value = this.preDelayMs / 1000;
        }
      }
      if (this.toneFilterNode) {
        try {
          this.toneFilterNode.frequency.rampTo(preset.toneCutoffHz, 0.05);
        } catch (_) {
          this.toneFilterNode.frequency.value = preset.toneCutoffHz;
        }
      }
    }
  }

  /**
   * Real-time A/B Testing Toggle:
   * enabled: true -> Calibrated softness, pre-delay, smooth velocity & tone
   * enabled: false -> Bypass to original raw MIDI velocity, 0ms pre-delay, 30% wet
   */
  public setCalibrationEnabled(enabled: boolean): void {
    this.calibrationEnabled = enabled;

    if (enabled) {
      // Re-apply active preset
      this.setCalibrationPreset(this.activePresetId);
    } else {
      // Original Bypass mode
      if (this.wetGain) this.wetGain.gain.rampTo(0.30, 0.05);
      if (this.dryGain) this.dryGain.gain.rampTo(0.89, 0.05);
      if (this.preDelayNode) {
        try {
          this.preDelayNode.delayTime.rampTo(0, 0.05);
        } catch (_) {
          this.preDelayNode.delayTime.value = 0;
        }
      }
      if (this.toneFilterNode) {
        try {
          this.toneFilterNode.frequency.rampTo(20000, 0.05);
        } catch (_) {
          this.toneFilterNode.frequency.value = 20000;
        }
      }
      this.setRelease(0.8);
    }
  }

  public setMidiKeyboardCurveEnabled(enabled: boolean): void {
    this.midiKeyboardCurveEnabled = enabled;
  }

  public setReverbWet(val: number): void {
    this.reverbWet = Math.max(0, Math.min(1, val));
    if (this.wetGain) {
      try {
        this.wetGain.gain.rampTo(this.reverbWet, 0.05);
      } catch (_) {
        this.wetGain.gain.value = this.reverbWet;
      }
    }
  }

  public setReverbDry(val: number): void {
    this.reverbDry = Math.max(0, Math.min(1.5, val));
    if (this.dryGain) {
      try {
        this.dryGain.gain.rampTo(this.reverbDry, 0.05);
      } catch (_) {
        this.dryGain.gain.value = this.reverbDry;
      }
    }
  }

  public setPreDelay(ms: number): void {
    this.preDelayMs = Math.max(0, Math.min(100, ms));
    if (this.preDelayNode) {
      try {
        this.preDelayNode.delayTime.rampTo(this.preDelayMs / 1000, 0.05);
      } catch (_) {
        this.preDelayNode.delayTime.value = this.preDelayMs / 1000;
      }
    }
  }

  public getReverbWet(): number {
    return this.reverbWet;
  }

  public getReverbDry(): number {
    return this.reverbDry;
  }

  public getPreDelay(): number {
    return this.preDelayMs;
  }

  public subscribeDynamicMonitor(listener: DynamicMonitorListener): () => void {
    this.monitorListeners.add(listener);
    return () => {
      this.monitorListeners.delete(listener);
    };
  }

  private notifyDynamicMonitor(
    noteNumber: number,
    rawVelocity: number,
    outputVelocity: number,
    gainAmplitude: number,
    layer: 'soft' | 'medium' | 'hard'
  ): void {
    if (this.monitorListeners.size === 0) return;
    const noteName = midiToNoteName(noteNumber);
    const data = {
      noteNumber,
      noteName,
      rawVelocity,
      outputVelocity,
      gainAmplitude,
      layer,
      isCalibrated: this.calibrationEnabled,
      preset: this.activePresetId
    };
    this.monitorListeners.forEach((fn) => fn(data));
  }

  public getAnalyser(): AnalyserNode | null {
    if (!this.analyserNode) {
      try {
        const rawCtx = Tone.getContext().rawContext as AudioContext;
        if (rawCtx) {
          this.analyserNode = rawCtx.createAnalyser();
          this.analyserNode.fftSize = 256;
          if (this.masterGain) {
            Tone.connect(this.masterGain, this.analyserNode);
          }
        }
      } catch (_) {}
    }
    return this.analyserNode;
  }

  public subscribeLoading(listener: LoadingListener): () => void {
    this.loadingListeners.add(listener);
    return () => {
      this.loadingListeners.delete(listener);
    };
  }

  private notifyLoading(loading: boolean, instrumentId: InstrumentType): void {
    this.loadingStates.set(instrumentId, loading);
    this.loadingListeners.forEach((fn) => fn(loading, instrumentId));
  }

  public isInstrumentLoading(id: InstrumentType = this.currentInstrument): boolean {
    return this.loadingStates.get(id) || false;
  }

  public isInstrumentLoaded(id: InstrumentType = this.currentInstrument): boolean {
    const target: InstrumentType = id === 'wurlitzer' ? 'rhodes' : id;
    const layers = this.samplers.get(target);
    if (!layers) return false;
    if (target === 'grand' || target === 'rhodes') {
      return Boolean(layers.soft?.loaded && layers.medium?.loaded && layers.hard?.loaded);
    }
    return Boolean(layers.soft?.loaded && layers.hard?.loaded);
  }

  public async ensureInstrumentLoaded(id: InstrumentType = this.currentInstrument): Promise<void> {
    this.setupAudioGraph();
    await this.loadInstrument(id);
    if (this.secondaryInstrument && this.secondaryInstrument !== id) {
      await this.loadInstrument(this.secondaryInstrument);
    }
  }

  /**
   * Load and cache ALL velocity layers for the requested instrument,
   * resolving only once every sample buffer is decoded and ready in memory.
   */
  public async loadInstrument(instrumentId: InstrumentType): Promise<VelocityLayers> {
    this.setupAudioGraph();
    const canonicalId: InstrumentType = instrumentId === 'wurlitzer' ? 'rhodes' : instrumentId;

    if (this.isInstrumentLoaded(canonicalId) && this.samplers.has(canonicalId)) {
      return this.samplers.get(canonicalId)!;
    }

    const existingPromise = this.instrumentLoadPromises.get(canonicalId);
    if (existingPromise) {
      return await existingPromise;
    }

    let loadTask!: Promise<VelocityLayers>;
    loadTask = (async (): Promise<VelocityLayers> => {
      this.notifyLoading(true, canonicalId);
      if (instrumentId === 'wurlitzer') {
        this.notifyLoading(true, 'wurlitzer');
      }

      const layers: VelocityLayers = this.samplers.get(canonicalId) || {};
      this.samplers.set(canonicalId, layers);
      if (instrumentId === 'wurlitzer') {
        this.samplers.set('wurlitzer', layers);
      }

      const createAwaitedSampler = (
        urls: Record<string, string>,
        baseUrl: string
      ): { sampler: Tone.Sampler; promise: Promise<void> } => {
        let settled = false;
        let pollId: number | null = null;
        let timeoutId: number | null = null;
        let errorGraceId: number | null = null;
        let sampler!: Tone.Sampler;

        const promise = new Promise<void>((resolve) => {
          const finish = () => {
            if (settled) return;
            settled = true;
            if (pollId !== null) window.clearInterval(pollId);
            if (timeoutId !== null) window.clearTimeout(timeoutId);
            if (errorGraceId !== null) window.clearTimeout(errorGraceId);
            resolve();
          };

          sampler = new Tone.Sampler({
            urls,
            baseUrl,
            release: this.releaseSeconds,
            onload: finish,
            onerror: () => {
              if (errorGraceId === null) {
                errorGraceId = window.setTimeout(finish, 1500);
              }
            },
          });

          if (sampler.loaded) {
            finish();
            return;
          }

          pollId = window.setInterval(() => {
            if (sampler.loaded) finish();
          }, 80);

          timeoutId = window.setTimeout(finish, 20000);
        });

        return { sampler, promise };
      };

      const layerPromises: Promise<void>[] = [];

      if (canonicalId === 'grand') {
        // Salamander Grand Piano with 3 velocity layers (soft=v1, medium=v8, hard=v15)
        if (!layers.soft) {
          const soft = createAwaitedSampler(GRAND_UPRIGHT_SAMPLE_MAP, '/samples/grand/soft/');
          layers.soft = soft.sampler;
          layerPromises.push(soft.promise);
        }
        if (!layers.medium) {
          const medium = createAwaitedSampler(GRAND_UPRIGHT_SAMPLE_MAP, '/samples/grand/medium/');
          layers.medium = medium.sampler;
          layerPromises.push(medium.promise);
        }
        if (!layers.hard) {
          const hard = createAwaitedSampler(GRAND_UPRIGHT_SAMPLE_MAP, '/samples/grand/hard/');
          layers.hard = hard.sampler;
          layerPromises.push(hard.promise);
        }
      } else if (canonicalId === 'felt') {
        // Upright Piano KW with warm acoustic felt filtering (2 velocity layers: soft=vL, hard=vH)
        if (!layers.soft) {
          const soft = createAwaitedSampler(GRAND_UPRIGHT_SAMPLE_MAP, '/samples/felt/soft/');
          layers.soft = soft.sampler;
          layerPromises.push(soft.promise);
        }
        if (!layers.hard) {
          const hard = createAwaitedSampler(GRAND_UPRIGHT_SAMPLE_MAP, '/samples/felt/hard/');
          layers.hard = hard.sampler;
          layerPromises.push(hard.promise);
        }
      } else if (canonicalId === 'upright') {
        // Upright Piano KW from simplesoundbank (2 velocity layers: soft=vL, hard=vH)
        if (!layers.soft) {
          const soft = createAwaitedSampler(GRAND_UPRIGHT_SAMPLE_MAP, '/samples/upright/soft/');
          layers.soft = soft.sampler;
          layerPromises.push(soft.promise);
        }
        if (!layers.hard) {
          const hard = createAwaitedSampler(GRAND_UPRIGHT_SAMPLE_MAP, '/samples/upright/hard/');
          layers.hard = hard.sampler;
          layerPromises.push(hard.promise);
        }
      } else if (canonicalId === 'rhodes') {
        // Rhodes MKII multi-velocity stereo sampled (3 velocity layers: soft, medium, hard)
        if (!layers.soft) {
          const soft = createAwaitedSampler(RHODES_SAMPLE_MAP, '/samples/rhodes/soft/');
          layers.soft = soft.sampler;
          layerPromises.push(soft.promise);
        }
        if (!layers.medium) {
          const medium = createAwaitedSampler(RHODES_SAMPLE_MAP, '/samples/rhodes/medium/');
          layers.medium = medium.sampler;
          layerPromises.push(medium.promise);
        }
        if (!layers.hard) {
          const hard = createAwaitedSampler(RHODES_SAMPLE_MAP, '/samples/rhodes/hard/');
          layers.hard = hard.sampler;
          layerPromises.push(hard.promise);
        }
      }

      this.connectSamplerLayers(canonicalId, layers);

      try {
        await Promise.all(layerPromises);
      } finally {
        this.notifyLoading(false, canonicalId);
        if (instrumentId === 'wurlitzer') {
          this.notifyLoading(false, 'wurlitzer');
        }
        if (this.instrumentLoadPromises.get(canonicalId) === loadTask) {
          this.instrumentLoadPromises.delete(canonicalId);
        }
      }

      return layers;
    })();

    this.instrumentLoadPromises.set(canonicalId, loadTask);
    return await loadTask;
  }

  /**
   * Transforms raw MIDI velocity into output velocity and smooth acoustic amplitude
   * Without modifying the original MIDI file data!
   */
  public calculateDynamicResponse(
    rawVelocity: number = 75,
    isInteractiveNonMidi: boolean = false
  ): { outputVelocity: number; gainAmplitude: number; layer: 'soft' | 'medium' | 'hard' } {
    let effectiveInput = rawVelocity;

    // Interactive computer keyboard or touch clicks default to ~75/127
    if (isInteractiveNonMidi) {
      effectiveInput = 75;
    }

    if (this.calibrationEnabled) {
      const preset = CALIBRATION_PRESETS[this.activePresetId];
      const outputVelocity = preset.transformVelocity(effectiveInput);

      // Smooth velocity-dependent amplitude response
      // Exponential curve prevents volume jumps between velocity layers
      const norm = Math.max(0.04, Math.min(1.0, outputVelocity / 105));
      const gainAmplitude = Math.pow(norm, 1.25);

      // Determine layer according to SFZ velocity map
      let layer: 'soft' | 'medium' | 'hard';
      const canonicalId = this.currentInstrument === 'wurlitzer' ? 'rhodes' : this.currentInstrument;
      if (canonicalId === 'grand' || canonicalId === 'rhodes') {
        if (outputVelocity < 56) layer = 'soft';
        else if (outputVelocity < 96) layer = 'medium';
        else layer = 'hard';
      } else {
        if (outputVelocity < 76) layer = 'soft';
        else layer = 'hard';
      }

      return { outputVelocity, gainAmplitude, layer };
    }

    // Original Bypass mode
    const outputVelocity = Math.max(1, Math.min(127, Math.round(effectiveInput)));
    const gainAmplitude = Math.max(0.05, Math.min(1.0, outputVelocity / 127));

    let layer: 'soft' | 'medium' | 'hard';
    const canonicalId = this.currentInstrument === 'wurlitzer' ? 'rhodes' : this.currentInstrument;
    if (canonicalId === 'grand' || canonicalId === 'rhodes') {
      if (outputVelocity < 56) layer = 'soft';
      else if (outputVelocity < 96) layer = 'medium';
      else layer = 'hard';
    } else {
      if (outputVelocity < 76) layer = 'soft';
      else layer = 'hard';
    }

    return { outputVelocity, gainAmplitude, layer };
  }

  /**
   * Selects the appropriate sampler layer (soft, medium, hard) based on mapped velocity
   */
  private getSamplerForLayer(instrumentId: InstrumentType, targetLayer: 'soft' | 'medium' | 'hard'): Tone.Sampler | null {
    const canonicalId: InstrumentType = instrumentId === 'wurlitzer' ? 'rhodes' : instrumentId;
    const layers = this.samplers.get(canonicalId);
    if (!layers) return null;

    // Exact layer requested
    const candidate = layers[targetLayer];
    if (candidate && candidate.loaded) return candidate;

    // Fallbacks if target layer is loading
    if (layers.medium && layers.medium.loaded) return layers.medium;
    if (layers.soft && layers.soft.loaded) return layers.soft;
    if (layers.hard && layers.hard.loaded) return layers.hard;

    return null;
  }

  public setInstrument(id: InstrumentType | string): void {
    const targetId: InstrumentType =
      id === 'felt' ? 'felt' : id === 'upright' ? 'upright' : id === 'rhodes' || id === 'wurlitzer' ? 'rhodes' : 'grand';
    if (this.currentInstrument === targetId) return;

    this.silenceAll();
    this.currentInstrument = targetId;
    this.updateLayerGains();

    if (!this.isInstrumentLoaded(targetId)) {
      void this.loadInstrument(targetId);
    }
  }

  public setSecondaryInstrument(id: InstrumentType | null | string): void {
    const targetId: InstrumentType | null =
      id === 'grand' || id === 'felt' || id === 'upright' || id === 'rhodes'
        ? id
        : id === 'wurlitzer'
        ? 'rhodes'
        : null;

    if (this.secondaryInstrument === targetId) return;

    this.silenceAll();
    this.secondaryInstrument = targetId;
    this.updateLayerGains();

    if (targetId && !this.isInstrumentLoaded(targetId)) {
      void this.loadInstrument(targetId);
    }
  }

  public setLayerBalance(balance: number): void {
    this.layerBalance = Math.max(0, Math.min(1, balance));
    this.updateLayerGains();
  }

  public updateLayerGains(): void {
    if (!this.secondaryInstrument || this.secondaryInstrument === this.currentInstrument) {
      this.instrumentGains.forEach((gain, inst) => {
        const target = inst === this.currentInstrument ? 1.0 : 0.0;
        try {
          gain.gain.rampTo(target, 0.04);
        } catch (_) {
          gain.gain.value = target;
        }
      });
    } else {
      const angle = this.layerBalance * (Math.PI / 2);
      const primGain = Math.cos(angle);
      const secGain = Math.sin(angle);
      this.instrumentGains.forEach((gain, inst) => {
        let target = 0;
        if (inst === this.currentInstrument) {
          target = primGain;
        } else if (inst === this.secondaryInstrument) {
          target = secGain;
        }
        try {
          gain.gain.rampTo(target, 0.04);
        } catch (_) {
          gain.gain.value = target;
        }
      });
    }
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain) {
      this.masterGain.gain.rampTo(this.volume, 0.05);
    }
  }

  /**
   * Sets Transcribed MIDI volume (0.0 to 1.0, default 0.30)
   */
  public setMidiVolume(vol: number): void {
    this.midiVolume = Math.max(0, Math.min(1, vol));
    if (this.midiGainNode && !this.midiMuted) {
      this.midiGainNode.gain.rampTo(this.midiVolume, 0.05);
    }
    this.syncMidiBusConnection();
  }

  /**
   * Sets Original Recording audio volume (0.0 to 1.0, default 1.00)
   */
  public setOriginalAudioVolume(vol: number): void {
    this.originalAudioVolume = Math.max(0, Math.min(1, vol));
    if (this.originalAudioGainNode && !this.originalAudioMuted) {
      this.originalAudioGainNode.gain.rampTo(this.originalAudioVolume, 0.05);
    }
  }

  /**
   * Toggles mute on Transcribed MIDI sub-bus
   */
  public setMidiMuted(muted: boolean): void {
    this.midiMuted = muted;
    if (this.midiGainNode) {
      this.midiGainNode.gain.rampTo(muted ? 0 : this.midiVolume, 0.05);
    }
    this.syncMidiBusConnection();
  }

  /**
   * Toggles mute on Original Recording audio sub-bus
   */
  public setOriginalAudioMuted(muted: boolean): void {
    this.originalAudioMuted = muted;
    if (this.originalAudioGainNode) {
      this.originalAudioGainNode.gain.rampTo(muted ? 0 : this.originalAudioVolume, 0.05);
    }
  }

  public getMidiVolume(): number {
    return this.midiVolume;
  }

  public getOriginalAudioVolume(): number {
    return this.originalAudioVolume;
  }

  public isMidiMuted(): boolean {
    return this.midiMuted;
  }

  public isOriginalAudioMuted(): boolean {
    return this.originalAudioMuted;
  }

  public getMidiGainNode(): Tone.Gain | null {
    this.setupAudioGraph();
    return this.midiGainNode;
  }

  public getOriginalAudioGainNode(): Tone.Gain | null {
    this.setupAudioGraph();
    return this.originalAudioGainNode;
  }

  public getAudioContext(): AudioContext {
    this.setupAudioGraph();
    return Tone.getContext().rawContext as AudioContext;
  }

  public getMasterGain(): Tone.Gain | null {
    this.setupAudioGraph();
    return this.masterGain;
  }

  public setSustain(enabled: boolean): void {
    this.sustainEnabled = enabled;

    if (!enabled) {
      const toRelease: string[] = [];
      this.sustainedNotes.forEach((pitch) => {
        if (!this.heldNotes.has(pitch)) {
          toRelease.push(midiToNoteName(pitch));
        }
      });

      if (toRelease.length > 0) {
        const now = Tone.immediate();
        const primLayers = this.samplers.get(this.currentInstrument);
        if (primLayers) {
          [primLayers.soft, primLayers.medium, primLayers.hard].forEach((s) => {
            if (s && s.loaded) {
              try { s.triggerRelease(toRelease, now); } catch (_) {}
            }
          });
        }

        if (this.secondaryInstrument && this.secondaryInstrument !== this.currentInstrument) {
          const secLayers = this.samplers.get(this.secondaryInstrument);
          if (secLayers) {
            [secLayers.soft, secLayers.medium, secLayers.hard].forEach((s) => {
              if (s && s.loaded) {
                try { s.triggerRelease(toRelease, now); } catch (_) {}
              }
            });
          }
        }

        if (this.fallbackSynth) {
          try {
            this.fallbackSynth.triggerRelease(toRelease, now);
          } catch (_) {}
        }
      }
      this.sustainedNotes.clear();
    }
  }

  public setRelease(seconds: number): void {
    this.releaseSeconds = Math.max(0.2, Math.min(4.0, seconds));
    this.samplers.forEach((layers) => {
      [layers.soft, layers.medium, layers.hard].forEach((s) => {
        if (s) s.release = this.releaseSeconds;
      });
    });
  }

  /**
   * Schedule a note for playback with dynamic softness calibration
   * Preserves raw MIDI note data while applying separate playback velocity transformation!
   */
  public playNote(
    noteNumber: number,
    startTimeOffsetSec: number,
    durationSec: number,
    velocity: number = 75
  ): boolean {
    if (this.midiMuted || this.midiVolume <= 0.001) {
      return false;
    }
    if (!this.isGraphReady()) {
      this.setupAudioGraph();
    }
    if (!this.isGraphReady()) {
      return false;
    }
    if (!this.isInitialized) {
      this.unlockAudio();
    }

    const pitchedNote = noteNumber + this.transpose;
    if (pitchedNote < 21 || pitchedNote > 108) return false;

    const noteName = midiToNoteName(pitchedNote);
    const startTime = Tone.immediate() + Math.max(0, startTimeOffsetSec);

    // Calculate dynamic softness response
    const { outputVelocity, gainAmplitude, layer } = this.calculateDynamicResponse(velocity, false);

    // Notify live telemetry monitor
    this.notifyDynamicMonitor(pitchedNote, velocity, outputVelocity, gainAmplitude, layer);

    const effectiveDuration = this.sustainEnabled
      ? Math.max(durationSec, 3.2)
      : Math.max(0.08, durationSec);

    let played = false;

    // Primary instrument layer
    const primSampler = this.getSamplerForLayer(this.currentInstrument, layer);
    if (primSampler && primSampler.loaded) {
      try {
        primSampler.triggerAttackRelease(noteName, effectiveDuration, startTime, gainAmplitude);
        played = true;
      } catch (_) {}
    }

    // Secondary layered instrument
    if (this.secondaryInstrument && this.secondaryInstrument !== this.currentInstrument) {
      const secSampler = this.getSamplerForLayer(this.secondaryInstrument, layer);
      if (secSampler && secSampler.loaded) {
        try {
          secSampler.triggerAttackRelease(noteName, effectiveDuration, startTime, gainAmplitude);
          played = true;
        } catch (_) {}
      }
    }

    // Fallback synthesizer (created lazily only if samplers aren't loaded)
    if (!played) {
      const fb = this.getOrCreateFallbackSynth();
      if (fb) {
        try {
          fb.triggerAttackRelease(noteName, effectiveDuration, startTime, gainAmplitude);
          played = true;
        } catch (_) {}
      }
    }

    return played;
  }

  /**
   * Sound a note immediately on key press (keyboard or MIDI Note On)
   * @param isInteractiveKey True for computer keyboard or UI clicks (uses default ~75/127)
   */
  public startNote(noteNumber: number, velocity: number = 75, isInteractiveKey: boolean = false): void {
    if (!this.isGraphReady()) {
      this.setupAudioGraph();
    }
    if (!this.isInitialized) {
      this.unlockAudio();
    }

    const pitchedNote = noteNumber + this.transpose;
    if (pitchedNote < 21 || pitchedNote > 108) return;

    this.heldNotes.add(pitchedNote);

    const noteName = midiToNoteName(pitchedNote);
    const now = Tone.immediate();

    // For physical MIDI keyboards, if curve is not enabled, preserve 1:1 incoming velocity
    const useCurve = isInteractiveKey || this.midiKeyboardCurveEnabled;
    const { outputVelocity, gainAmplitude, layer } = useCurve
      ? this.calculateDynamicResponse(velocity, isInteractiveKey)
      : {
          outputVelocity: velocity,
          gainAmplitude: Math.max(0.05, Math.min(1.0, velocity / 127)),
          layer: (velocity < 56 ? 'soft' : velocity < 96 ? 'medium' : 'hard') as 'soft' | 'medium' | 'hard'
        };

    this.notifyDynamicMonitor(pitchedNote, velocity, outputVelocity, gainAmplitude, layer);

    let played = false;

    const primSampler = this.getSamplerForLayer(this.currentInstrument, layer);
    if (primSampler && primSampler.loaded) {
      try {
        primSampler.triggerAttack(noteName, now, gainAmplitude);
        played = true;
      } catch (_) {}
    }

    if (this.secondaryInstrument && this.secondaryInstrument !== this.currentInstrument) {
      const secSampler = this.getSamplerForLayer(this.secondaryInstrument, layer);
      if (secSampler && secSampler.loaded) {
        try {
          secSampler.triggerAttack(noteName, now, gainAmplitude);
          played = true;
        } catch (_) {}
      }
    }

    if (!played) {
      const fb = this.getOrCreateFallbackSynth();
      if (fb) {
        try {
          fb.triggerAttack(noteName, now, gainAmplitude);
        } catch (_) {}
      }
    }
  }

  /**
   * Release damper for a note (keyboard release or MIDI Note Off)
   */
  public stopNote(noteNumber: number): void {
    const pitchedNote = noteNumber + this.transpose;
    this.heldNotes.delete(pitchedNote);

    const noteName = midiToNoteName(pitchedNote);

    if (this.sustainEnabled) {
      this.sustainedNotes.add(pitchedNote);
      return;
    }

    const now = Tone.immediate();
    let released = false;

    const primLayers = this.samplers.get(this.currentInstrument);
    if (primLayers) {
      [primLayers.soft, primLayers.medium, primLayers.hard].forEach((s) => {
        if (s && s.loaded) {
          try {
            s.triggerRelease(noteName, now);
            released = true;
          } catch (_) {}
        }
      });
    }

    if (this.secondaryInstrument && this.secondaryInstrument !== this.currentInstrument) {
      const secLayers = this.samplers.get(this.secondaryInstrument);
      if (secLayers) {
        [secLayers.soft, secLayers.medium, secLayers.hard].forEach((s) => {
          if (s && s.loaded) {
            try {
              s.triggerRelease(noteName, now);
              released = true;
            } catch (_) {}
          }
        });
      }
    }

    if (!released && this.fallbackSynth) {
      try {
        this.fallbackSynth.triggerRelease(noteName, now);
      } catch (_) {}
    }
  }

  /**
   * Diagnostic Test A: Plays C Major chord
   */
  public async playTestCMajorChord(): Promise<{ success: boolean; state: string; details: string }> {
    try {
      this.setupAudioGraph();
      const rawCtx = Tone.getContext().rawContext as AudioContext;
      if (rawCtx && rawCtx.state !== 'running') {
        await rawCtx.resume();
      }
      if (Tone.getContext().state !== 'running') {
        await Tone.start();
      }

      const chordPitches = [60, 64, 67]; // C4, E4, G4
      const chordNames = chordPitches.map((p) => midiToNoteName(p));
      const now = Tone.now();
      const duration = 1.0;

      const { gainAmplitude, layer } = this.calculateDynamicResponse(80, false);
      const sampler = this.getSamplerForLayer(this.currentInstrument, layer);
      if (sampler && sampler.loaded) {
        chordNames.forEach((n) => {
          sampler.triggerAttackRelease(n, duration, now, gainAmplitude);
        });

        if (this.secondaryInstrument && this.secondaryInstrument !== this.currentInstrument) {
          const secSampler = this.getSamplerForLayer(this.secondaryInstrument, layer);
          if (secSampler && secSampler.loaded) {
            chordNames.forEach((n) => {
              secSampler.triggerAttackRelease(n, duration, now, gainAmplitude);
            });
          }
        }

        return { 
          success: true, 
          state: this.getAudioContextState(), 
          details: `Played C Major chord (${chordNames.join(', ')}) via Multi-velocity Sampler (${this.currentInstrument}${this.secondaryInstrument ? ` + ${this.secondaryInstrument}` : ''}, Preset: ${this.activePresetId}, Mode: ${this.calibrationEnabled ? 'Calibrated' : 'Bypass'})` 
        };
      }

      if (this.fallbackSynth) {
        this.fallbackSynth.triggerAttackRelease(chordNames, duration, now, 0.75);
        return { 
          success: true, 
          state: this.getAudioContextState(), 
          details: `Played C Major chord (${chordNames.join(', ')}) via PolySynth fallback` 
        };
      }

      return { 
        success: false, 
        state: this.getAudioContextState(), 
        details: 'Neither Sampler nor PolySynth was available to sound' 
      };
    } catch (err: any) {
      return { 
        success: false, 
        state: this.getAudioContextState(), 
        details: `Audio engine error: ${err.message}` 
      };
    }
  }

  /**
   * Diagnostic Test B: Sequential notes playback
   */
  public async playManualNotesSequence(
    notes: Array<{ note: number; time: number; duration: number; velocity?: number }>,
    onNoteStart?: (pitch: number) => void,
    onNoteEnd?: (pitch: number) => void,
    onComplete?: () => void
  ): Promise<{ success: boolean; count: number; state: string; details: string }> {
    this.stopManualNotesSequence();

    if (!notes || notes.length === 0) {
      return { success: false, count: 0, state: this.getAudioContextState(), details: 'No notes provided to test' };
    }

    try {
      this.setupAudioGraph();
      const rawCtx = Tone.getContext().rawContext as AudioContext;
      if (rawCtx && rawCtx.state !== 'running') {
        await rawCtx.resume();
      }
      if (Tone.getContext().state !== 'running') {
        await Tone.start();
      }

      const notesToPlay = notes.slice(0, 10);
      const baseTime = notesToPlay[0].time;
      let scheduledCount = 0;
      let maxEndDelayMs = 0;

      notesToPlay.forEach((n) => {
        const delayMs = Math.max(0, n.time - baseTime);
        const durMs = Math.max(80, n.duration);
        const delaySec = delayMs / 1000;
        const durSec = durMs / 1000;
        const vel = n.velocity ?? 75;

        const ok = this.playNote(n.note, delaySec, durSec, vel);
        if (ok) scheduledCount++;

        if (onNoteStart) {
          const tId = window.setTimeout(() => onNoteStart(n.note), delayMs);
          this.testTimerIds.push(tId);
        }
        if (onNoteEnd) {
          const tId = window.setTimeout(() => onNoteEnd(n.note), delayMs + durMs);
          this.testTimerIds.push(tId);
        }

        if (delayMs + durMs > maxEndDelayMs) {
          maxEndDelayMs = delayMs + durMs;
        }
      });

      if (onComplete) {
        const tId = window.setTimeout(() => onComplete(), maxEndDelayMs + 200);
        this.testTimerIds.push(tId);
      }

      return {
        success: scheduledCount > 0,
        count: scheduledCount,
        state: this.getAudioContextState(),
        details: `Scheduled ${scheduledCount}/${notesToPlay.length} notes (first pitch: ${notesToPlay[0].note} [${midiToNoteName(notesToPlay[0].note)}], last pitch: ${notesToPlay[notesToPlay.length - 1].note} [${midiToNoteName(notesToPlay[notesToPlay.length - 1].note)}])`
      };
    } catch (err: any) {
      return {
        success: false,
        count: 0,
        state: this.getAudioContextState(),
        details: `Error playing manual notes: ${err.message}`
      };
    }
  }

  public stopManualNotesSequence(): void {
    this.testTimerIds.forEach((id) => window.clearTimeout(id));
    this.testTimerIds = [];
    this.silenceAll();
  }

  /**
   * Immediately silence all sounding notes across all layers
   */
  public silenceAll(): void {
    this.heldNotes.clear();
    this.sustainedNotes.clear();
    
    this.samplers.forEach((layers) => {
      [layers.soft, layers.medium, layers.hard].forEach((s) => {
        if (s) {
          try {
            s.releaseAll(Tone.immediate());
          } catch (_) {}
        }
      });
    });

    if (this.fallbackSynth) {
      try {
        this.fallbackSynth.releaseAll(Tone.immediate());
      } catch (_) {}
    }
  }
}

// Global singleton instance
export const synthInstance = new SampledAudioEngine();
