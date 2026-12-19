/**
 * Local adapter smoke test (no DB/auth): runs a real audio file through the
 * exact PitchScribe server path — FFmpeg extraction (mono 44.1k MP3) →
 * Dettato (Modal) → normalize → MIDI buffer validation.
 *
 * Usage (credentials via env only, never hardcoded):
 *   MODAL_PROXY_TOKEN_ID=… MODAL_PROXY_TOKEN_SECRET=… \
 *     npx tsx scripts/test-dettato-provider.ts <audio-file> [out-midi-path]
 */
import fs from 'fs';
import path from 'path';
import { extractAudioWithFfmpeg } from '../server/audioExtractor.js';
import {
  submitDettatoJob,
  getDettatoJobStatus,
  getDettatoMidiBuffer,
  getDettatoConfig,
} from '../server/dettatoService.js';
import { normalizedNotesToMIDINotes } from '../src/types/transcription.js';

async function main() {
  const input = process.argv[2];
  if (!input) {
    console.error('usage: tsx scripts/test-dettato-provider.ts <audio-file> [out-midi-path]');
    process.exit(2);
  }
  const cfg = getDettatoConfig();
  console.log(`[test] dettato credentials configured: ${cfg.hasCredentials}, endpoint: ${cfg.endpointUrl}`);
  if (!cfg.hasCredentials) process.exit(2);

  const mime = input.toLowerCase().endsWith('.mp4') ? 'video/mp4' : 'audio/mpeg';
  console.log(`[test] ffmpeg extraction: ${input}`);
  const extracted = await extractAudioWithFfmpeg(path.resolve(input), path.basename(input));
  console.log(`[test] extracted buffer: ${extracted.filename} ${extracted.buffer.length} bytes (${extracted.mimetype})`);

  const t0 = Date.now();
  const result = await submitDettatoJob(extracted.buffer, extracted.filename, extracted.mimetype);
  const elapsedMs = Date.now() - t0;
  const data = result.data;
  if (!data) throw new Error('no normalized data returned');

  const buffer = getDettatoMidiBuffer(result.jobId);
  const status = await getDettatoJobStatus(result.jobId);
  const playerNotes = normalizedNotesToMIDINotes(data.notes);

  const outMidi = process.argv[3] || path.join('dettato-test-output', `${path.basename(input, path.extname(input))}.mid`);
  fs.mkdirSync(path.dirname(outMidi), { recursive: true });
  if (buffer) fs.writeFileSync(outMidi, buffer);

  const summary = {
    provider: data.source,
    jobId: result.jobId,
    submitElapsedMs: elapsedMs,
    statusEndpoint: status.status,
    title: data.title,
    durationMs: data.durationMs,
    tempo: data.tempo,
    timeSignature: data.timeSignature,
    key: data.key ?? null,
    instruments: data.instruments,
    tracks: data.tracks.map((t) => ({ name: t.name, instrument: t.instrument, isPercussion: !!t.isPercussion, notes: t.notes.length })),
    totalNotes: data.notes.length,
    playerNotes: playerNotes.length,
    chords: data.chords.length,
    firstChords: data.chords.slice(0, 5),
    midiBytes: buffer?.length ?? null,
    midiHeader: buffer ? buffer.toString('ascii', 0, 4) : null,
    outMidi,
  };
  console.log('[test] RESULT ' + JSON.stringify(summary, null, 2));
  if (data.source !== 'dettato' || data.notes.length === 0 || !buffer) {
    console.error('[test] FAILED validation');
    process.exit(1);
  }
  console.log('[test] PASS');
}

main().catch((err) => {
  console.error('[test] ERROR', err?.message || err);
  process.exit(1);
});
