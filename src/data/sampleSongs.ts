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

// Built-in sample songs were removed: the library now starts empty and invites the user to
// upload/transcribe their first song (see the empty state in App.tsx). Hands Lab benchmarks
// (src/hands/reference/benchmarks.ts) are debug tooling and intentionally kept.
export const SAMPLE_SONGS: Song[] = [];
