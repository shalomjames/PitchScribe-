declare module 'signalsmith-stretch' {
  export interface SignalsmithConfigureOptions {
    preset?: 'default' | 'cheaper';
    blockMs?: number | null;
    intervalMs?: number;
    splitComputation?: boolean;
  }

  export interface SignalsmithScheduleOptions {
    output?: number;
    outputTime?: number;
    active?: boolean;
    input?: number | null;
    rate?: number;
    semitones?: number;
    tonalityHz?: number;
    formantSemitones?: number;
    formantCompensation?: boolean;
    formantBaseHz?: number;
    loopStart?: number;
    loopEnd?: number;
  }

  export interface SignalsmithStretchNode extends AudioWorkletNode {
    inputTime: number;
    configure(config: SignalsmithConfigureOptions): Promise<void>;
    latency(): Promise<number>;
    setUpdateInterval(seconds: number, callback?: ((inputTime: number) => void) | null): Promise<void>;
    schedule(options: SignalsmithScheduleOptions, adjustPrevious?: boolean): Promise<SignalsmithScheduleOptions>;
    start(
      when?: number | SignalsmithScheduleOptions,
      offset?: number,
      duration?: number,
      rate?: number,
      semitones?: number
    ): Promise<SignalsmithScheduleOptions>;
    stop(when?: number): Promise<SignalsmithScheduleOptions>;
    dropBuffers(toSeconds?: number): Promise<{ start: number; end: number }>;
    addBuffers(sampleBuffers: Float32Array[], transfer?: ArrayBuffer[]): Promise<number>;
  }

  export default function SignalsmithStretch(
    audioContext: AudioContext,
    options?: AudioWorkletNodeOptions
  ): Promise<SignalsmithStretchNode>;
}
