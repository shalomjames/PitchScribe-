export interface HandsNoteInput {
  midi: number;
  start: number;
  duration: number;
  hand: 'L' | 'R';
}

export interface HandsDrawOptions {
  time: number;
  notes: HandsNoteInput[];
  keyX: (midi: number) => number;
  whiteKeyWidth: number;
  keyTop: number;
  keyHeight: number;
}

export interface CreatePianoHandsOptions {
  modelPath?: string;
  size?: number;
  overflow?: number;
  fingerNumbers?: boolean;
}

export interface PianoHandsRenderer {
  ready: Promise<void>;
  draw: (ctx: CanvasRenderingContext2D, o: HandsDrawOptions) => void;
}

export function createPianoHands(options?: CreatePianoHandsOptions): PianoHandsRenderer;
