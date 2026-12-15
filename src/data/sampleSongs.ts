export interface MIDINote {
  note: number;      // MIDI pitch number (e.g., 60 = C4)
  time: number;      // Start time in milliseconds
  duration: number;  // Duration in milliseconds
  velocity: number;  // Note volume/velocity (0-127)
  channel?: number;  // MIDI channel: 0 = Right Hand, 1 = Left Hand
}

export interface SongChord {
  chord: string;
  time: number;
  duration: number;
}

export interface SongTrack {
  id: string;
  name: string;
  instrument: string;
  notes: MIDINote[];
}

export interface Song {
  id: string;
  title: string;
  composer: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  genre: string;
  durationMs: number;
  notes: MIDINote[];
  bpm: number;
  chords?: SongChord[];
  key?: string;
  tracks?: SongTrack[];
  audioUrl?: string;
  rawMidiUrl?: string;
  sheetMusicPdfUrl?: string;
  musicXmlUrl?: string;
  songDbId?: string;
  jobId?: string;
  settings?: {
    originalAudioVolume?: number;
    midiVolume?: number;
    syncEnabled?: boolean;
    transpose?: number;
    tempoRatio?: number;
    mutedOriginal?: boolean;
    mutedMidi?: boolean;
  };
}

// 1. Single-Note Melody Baseline: Beethoven's Ode to Joy (Right Hand)
const MELODY_NOTES: MIDINote[] = [
  // Measure 1
  { note: 64, time: 500, duration: 420, velocity: 88, channel: 0 },
  { note: 64, time: 1000, duration: 420, velocity: 88, channel: 0 },
  { note: 65, time: 1500, duration: 420, velocity: 90, channel: 0 },
  { note: 67, time: 2000, duration: 420, velocity: 92, channel: 0 },
  // Measure 2
  { note: 67, time: 2500, duration: 420, velocity: 92, channel: 0 },
  { note: 65, time: 3000, duration: 420, velocity: 90, channel: 0 },
  { note: 64, time: 3500, duration: 420, velocity: 88, channel: 0 },
  { note: 62, time: 4000, duration: 420, velocity: 85, channel: 0 },
  // Measure 3
  { note: 60, time: 4500, duration: 420, velocity: 84, channel: 0 },
  { note: 60, time: 5000, duration: 420, velocity: 84, channel: 0 },
  { note: 62, time: 5500, duration: 420, velocity: 86, channel: 0 },
  { note: 64, time: 6000, duration: 420, velocity: 88, channel: 0 },
  // Measure 4
  { note: 64, time: 6500, duration: 650, velocity: 88, channel: 0 },
  { note: 62, time: 7250, duration: 220, velocity: 80, channel: 0 },
  { note: 62, time: 7500, duration: 850, velocity: 85, channel: 0 },
  // Measure 5
  { note: 64, time: 8500, duration: 420, velocity: 88, channel: 0 },
  { note: 64, time: 9000, duration: 420, velocity: 88, channel: 0 },
  { note: 65, time: 9500, duration: 420, velocity: 90, channel: 0 },
  { note: 67, time: 10000, duration: 420, velocity: 92, channel: 0 },
  // Measure 6
  { note: 67, time: 10500, duration: 420, velocity: 92, channel: 0 },
  { note: 65, time: 11000, duration: 420, velocity: 90, channel: 0 },
  { note: 64, time: 11500, duration: 420, velocity: 88, channel: 0 },
  { note: 62, time: 12000, duration: 420, velocity: 85, channel: 0 },
  // Measure 7
  { note: 60, time: 12500, duration: 420, velocity: 84, channel: 0 },
  { note: 60, time: 13000, duration: 420, velocity: 84, channel: 0 },
  { note: 62, time: 13500, duration: 420, velocity: 86, channel: 0 },
  { note: 64, time: 14000, duration: 420, velocity: 88, channel: 0 },
  // Measure 8
  { note: 62, time: 14500, duration: 650, velocity: 86, channel: 0 },
  { note: 60, time: 15250, duration: 220, velocity: 80, channel: 0 },
  { note: 60, time: 15500, duration: 1100, velocity: 85, channel: 0 },
];

// 2. Chord Progression Baseline: Expressive Cadence with Repeated Chords & Wrist Bounce
const CHORD_NOTES: MIDINote[] = [
  // C Major - Beat 1 (Sustained)
  { note: 48, time: 500, duration: 800, velocity: 86, channel: 1 },
  { note: 55, time: 500, duration: 800, velocity: 84, channel: 1 },
  { note: 60, time: 500, duration: 800, velocity: 90, channel: 0 },
  { note: 64, time: 500, duration: 800, velocity: 88, channel: 0 },
  { note: 67, time: 500, duration: 800, velocity: 88, channel: 0 },
  { note: 72, time: 500, duration: 800, velocity: 92, channel: 0 }, // C-E-G-C octave chord

  // C Major - Repeated Rhythmic Pulse (Tests wrist bounce on repeated strike)
  { note: 60, time: 1400, duration: 320, velocity: 92, channel: 0 },
  { note: 64, time: 1400, duration: 320, velocity: 90, channel: 0 },
  { note: 67, time: 1400, duration: 320, velocity: 90, channel: 0 },
  { note: 72, time: 1400, duration: 320, velocity: 94, channel: 0 },

  { note: 60, time: 1800, duration: 320, velocity: 94, channel: 0 },
  { note: 64, time: 1800, duration: 320, velocity: 92, channel: 0 },
  { note: 67, time: 1800, duration: 320, velocity: 92, channel: 0 },
  { note: 72, time: 1800, duration: 320, velocity: 96, channel: 0 },

  // A minor (Am)
  { note: 45, time: 2400, duration: 900, velocity: 85, channel: 1 },
  { note: 52, time: 2400, duration: 900, velocity: 84, channel: 1 },
  { note: 57, time: 2400, duration: 900, velocity: 88, channel: 0 },
  { note: 60, time: 2400, duration: 900, velocity: 88, channel: 0 },
  { note: 64, time: 2400, duration: 900, velocity: 90, channel: 0 },
  { note: 69, time: 2400, duration: 900, velocity: 92, channel: 0 },

  // Am Repeated Pulse
  { note: 57, time: 3400, duration: 320, velocity: 90, channel: 0 },
  { note: 60, time: 3400, duration: 320, velocity: 90, channel: 0 },
  { note: 64, time: 3400, duration: 320, velocity: 92, channel: 0 },
  { note: 69, time: 3400, duration: 320, velocity: 94, channel: 0 },

  // F Major
  { note: 41, time: 4000, duration: 900, velocity: 86, channel: 1 },
  { note: 48, time: 4000, duration: 900, velocity: 85, channel: 1 },
  { note: 53, time: 4000, duration: 900, velocity: 88, channel: 0 },
  { note: 57, time: 4000, duration: 900, velocity: 88, channel: 0 },
  { note: 60, time: 4000, duration: 900, velocity: 90, channel: 0 },
  { note: 65, time: 4000, duration: 900, velocity: 92, channel: 0 },

  // G Dominant 7th (G7)
  { note: 43, time: 5200, duration: 900, velocity: 88, channel: 1 },
  { note: 50, time: 5200, duration: 900, velocity: 86, channel: 1 },
  { note: 55, time: 5200, duration: 900, velocity: 88, channel: 0 },
  { note: 59, time: 5200, duration: 900, velocity: 90, channel: 0 },
  { note: 62, time: 5200, duration: 900, velocity: 90, channel: 0 },
  { note: 67, time: 5200, duration: 900, velocity: 94, channel: 0 },

  // Grand C Major Resolution
  { note: 48, time: 6400, duration: 1800, velocity: 90, channel: 1 },
  { note: 55, time: 6400, duration: 1800, velocity: 88, channel: 1 },
  { note: 60, time: 6400, duration: 1800, velocity: 92, channel: 0 },
  { note: 64, time: 6400, duration: 1800, velocity: 90, channel: 0 },
  { note: 67, time: 6400, duration: 1800, velocity: 92, channel: 0 },
  { note: 72, time: 6400, duration: 1800, velocity: 96, channel: 0 },
];

// 3. Two-Octave Scale Baseline: C Major (C4 to C6, Ascending & Descending)
const SCALE_PITCHES_ASC = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84];
const SCALE_PITCHES_DESC = [83, 81, 79, 77, 76, 74, 72, 71, 69, 67, 65, 64, 62, 60];
const SCALE_NOTES: MIDINote[] = [];
let scaleClock = 600;
const STEP_MS = 260;
for (const p of SCALE_PITCHES_ASC) {
  SCALE_NOTES.push({ note: p, time: scaleClock, duration: 230, velocity: 86, channel: 0 });
  scaleClock += STEP_MS;
}
scaleClock += 100; // brief crest pause at top C6
for (const p of SCALE_PITCHES_DESC) {
  SCALE_NOTES.push({ note: p, time: scaleClock, duration: 230, velocity: 86, channel: 0 });
  scaleClock += STEP_MS;
}

// 4. Two-Hand Polyphony Baseline: J.S. Bach - Minuet in G Major (BWV Anh. 114)
const BACH_NOTES: MIDINote[] = [
  // Measure 1
  { note: 74, time: 500, duration: 420, velocity: 88, channel: 0 },
  { note: 55, time: 500, duration: 1300, velocity: 84, channel: 1 }, // LH G3
  { note: 59, time: 950, duration: 420, velocity: 78, channel: 1 },  // LH B3
  { note: 62, time: 1400, duration: 420, velocity: 78, channel: 1 }, // LH D4
  { note: 67, time: 950, duration: 220, velocity: 82, channel: 0 },
  { note: 69, time: 1180, duration: 220, velocity: 84, channel: 0 },
  { note: 71, time: 1400, duration: 220, velocity: 86, channel: 0 },
  { note: 72, time: 1620, duration: 220, velocity: 88, channel: 0 },

  // Measure 2
  { note: 74, time: 1850, duration: 420, velocity: 90, channel: 0 },
  { note: 59, time: 1850, duration: 1300, velocity: 84, channel: 1 }, // LH B3
  { note: 67, time: 2300, duration: 420, velocity: 85, channel: 0 },
  { note: 67, time: 2750, duration: 420, velocity: 85, channel: 0 },

  // Measure 3
  { note: 76, time: 3200, duration: 420, velocity: 92, channel: 0 },
  { note: 60, time: 3200, duration: 1300, velocity: 84, channel: 1 }, // LH C4
  { note: 72, time: 3650, duration: 220, velocity: 84, channel: 0 },
  { note: 74, time: 3870, duration: 220, velocity: 86, channel: 0 },
  { note: 76, time: 4100, duration: 220, velocity: 88, channel: 0 },
  { note: 78, time: 4320, duration: 220, velocity: 90, channel: 0 },

  // Measure 4
  { note: 79, time: 4550, duration: 420, velocity: 94, channel: 0 },
  { note: 59, time: 4550, duration: 1300, velocity: 84, channel: 1 }, // LH B3
  { note: 67, time: 5000, duration: 420, velocity: 86, channel: 0 },
  { note: 67, time: 5450, duration: 420, velocity: 86, channel: 0 },

  // Measure 5
  { note: 72, time: 5900, duration: 420, velocity: 88, channel: 0 },
  { note: 57, time: 5900, duration: 1300, velocity: 82, channel: 1 }, // LH A3
  { note: 74, time: 6350, duration: 220, velocity: 86, channel: 0 },
  { note: 72, time: 6570, duration: 220, velocity: 84, channel: 0 },
  { note: 71, time: 6800, duration: 220, velocity: 84, channel: 0 },
  { note: 69, time: 7020, duration: 220, velocity: 82, channel: 0 },

  // Measure 6
  { note: 71, time: 7250, duration: 420, velocity: 86, channel: 0 },
  { note: 55, time: 7250, duration: 1300, velocity: 84, channel: 1 }, // LH G3
  { note: 72, time: 7700, duration: 220, velocity: 84, channel: 0 },
  { note: 71, time: 7920, duration: 220, velocity: 84, channel: 0 },
  { note: 69, time: 8150, duration: 220, velocity: 82, channel: 0 },
  { note: 67, time: 8370, duration: 220, velocity: 80, channel: 0 },

  // Measure 7
  { note: 66, time: 8600, duration: 420, velocity: 82, channel: 0 },
  { note: 62, time: 8600, duration: 1300, velocity: 82, channel: 1 }, // LH D4
  { note: 67, time: 9050, duration: 220, velocity: 82, channel: 0 },
  { note: 69, time: 9270, duration: 220, velocity: 84, channel: 0 },
  { note: 71, time: 9500, duration: 220, velocity: 86, channel: 0 },
  { note: 67, time: 9720, duration: 220, velocity: 84, channel: 0 },

  // Measure 8
  { note: 69, time: 9950, duration: 1200, velocity: 86, channel: 0 },
  { note: 50, time: 9950, duration: 1200, velocity: 84, channel: 1 }, // LH D3
  { note: 54, time: 10400, duration: 400, velocity: 78, channel: 1 }, // LH F#3
  { note: 57, time: 10800, duration: 400, velocity: 78, channel: 1 }, // LH A3
];

export const SAMPLE_SONGS: Song[] = [
  {
    id: 'baseline-single-note-melody',
    title: 'Single-Note Melody (Ode to Joy)',
    composer: 'L. v. Beethoven',
    difficulty: 'Beginner',
    genre: 'Classical',
    durationMs: 17500,
    bpm: 120,
    key: 'C Major',
    notes: MELODY_NOTES,
    chords: [
      { chord: 'C', time: 500, duration: 2000 },
      { chord: 'G', time: 2500, duration: 2000 },
      { chord: 'C', time: 4500, duration: 2000 },
      { chord: 'G7', time: 6500, duration: 2000 },
      { chord: 'C', time: 8500, duration: 2000 },
      { chord: 'G', time: 10500, duration: 2000 },
      { chord: 'C', time: 12500, duration: 2000 },
      { chord: 'C', time: 14500, duration: 2500 },
    ],
  },
  {
    id: 'baseline-chord-progression',
    title: 'Chord Progression & Cadence',
    composer: 'Harmonic Baseline',
    difficulty: 'Intermediate',
    genre: 'Classical / Harmonic',
    durationMs: 9000,
    bpm: 90,
    key: 'C Major',
    notes: CHORD_NOTES,
    chords: [
      { chord: 'C', time: 500, duration: 1800 },
      { chord: 'Am', time: 2400, duration: 1500 },
      { chord: 'F', time: 4000, duration: 1100 },
      { chord: 'G7', time: 5200, duration: 1100 },
      { chord: 'C', time: 6400, duration: 2200 },
    ],
  },
  {
    id: 'baseline-two-octave-scale',
    title: 'Two-Octave Scale (C Major)',
    composer: 'Technique Baseline',
    difficulty: 'Intermediate',
    genre: 'Exercise',
    durationMs: scaleClock + 1000,
    bpm: 110,
    key: 'C Major',
    notes: SCALE_NOTES,
  },
  {
    id: 'baseline-two-hand-passage',
    title: 'Two-Hand Polyphony (Bach Minuet in G)',
    composer: 'J. S. Bach',
    difficulty: 'Intermediate',
    genre: 'Baroque',
    durationMs: 12000,
    bpm: 116,
    key: 'G Major',
    notes: BACH_NOTES,
    chords: [
      { chord: 'G', time: 500, duration: 1350 },
      { chord: 'G', time: 1850, duration: 1350 },
      { chord: 'C', time: 3200, duration: 1350 },
      { chord: 'G', time: 4550, duration: 1350 },
      { chord: 'Am', time: 5900, duration: 1350 },
      { chord: 'Em', time: 7250, duration: 1350 },
      { chord: 'D7', time: 8600, duration: 1350 },
      { chord: 'G', time: 9950, duration: 1800 },
    ],
  },
];
