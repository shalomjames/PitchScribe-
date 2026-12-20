import crypto from 'crypto';
import {
  NormalizedTranscription,
  NormalizedTrack,
  TranscriptionDebugInfo,
  MireloMidiDebugInfo,
} from '../src/types/transcription.js';
import { parseMIDIFile, ParsedMIDITrack } from '../src/utils/midiParser.js';
import {
  inferChordsFromNotes,
  SubmitJobResult,
  JobStatusResult,
  MireloMidiDebugInfo as MireloServiceMidiDebugInfo,
} from './mireloService.js';

/**
 * Dettato transcription provider (Modal GPU endpoint) — adapter boundary.
 *
 * Mirrors the Mirelo service surface (submit → status → midi buffer) so the
 * rest of PitchScribe (jobs/credits/storage/player) is provider-agnostic.
 * The endpoint is synchronous: submitDettatoJob blocks until Modal returns
 * JSON { midi_base64, midi_bytes, metrics }, then validates + parses the
 * MIDI with the existing parser and normalizes it into the same
 * NormalizedTranscription shape the Mirelo binary path produces.
 *
 * Credentials are backend-only env vars (MODAL_PROXY_TOKEN_ID/SECRET);
 * they are never returned to clients.
 */

export type TranscriptionProvider = 'mirelo' | 'dettato';

export interface DettatoConfig {
  hasCredentials: boolean;
  endpointUrl: string;
}

const DEFAULT_ENDPOINT_URL =
  'https://shalomjames50--pitchscribe-dettato-lab-transcribe-api.us-east.modal.run';

const JOB_ID_PREFIX = 'dettato_';
const UPSTREAM_TIMEOUT_MS = 900_000; // 15 min: app allows ≤900 s audio; Dettato ≈0.3× realtime + cold starts

// In-memory caches (same lifecycle as the Mirelo service caches)
const completedJobsCache = new Map<string, NormalizedTranscription>();
const jobMetadataCache = new Map<string, { fileName: string; mimeType: string; createdAt: number }>();
const failedJobsCache = new Map<string, string>();
const rawResponseCache = new Map<string, any>();
const rawMidiBufferCache = new Map<string, Buffer>();
const midiDebugCache = new Map<string, MireloServiceMidiDebugInfo>();
const audioHashToJobId = new Map<string, string>();

export function getDettatoConfig(): DettatoConfig {
  const endpointUrl = (process.env.DETTATO_MODAL_URL || DEFAULT_ENDPOINT_URL).replace(/\/+$/, '');
  const hasCredentials = Boolean(
    process.env.MODAL_PROXY_TOKEN_ID?.trim() && process.env.MODAL_PROXY_TOKEN_SECRET?.trim()
  );
  if (!hasCredentials) {
    console.warn('[Dettato:Config] MODAL_PROXY_TOKEN_ID/SECRET not configured on server.');
  }
  return { hasCredentials, endpointUrl };
}

export function isDettatoJobId(rawId?: string | null): boolean {
  return typeof rawId === 'string' && rawId.startsWith(JOB_ID_PREFIX);
}

const MAJOR_BY_FIFTHS = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const MINOR_BY_FIFTHS = ['Abm', 'Ebm', 'Bbm', 'Fm', 'Cm', 'Gm', 'Dm', 'Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'D#m', 'A#m'];

/**
 * Minimal conductor-track meta scan for time signature (0x58) and key
 * signature (0x59), which the existing parseMIDIFile does not surface.
 * Returns nulls when absent (Dettato writes 4/4 and no key signature).
 */
function scanConductorMeta(buffer: Buffer): { timeSignature: string | null; key: string | null } {
  const out: { timeSignature: string | null; key: string | null } = { timeSignature: null, key: null };
  try {
    let pos = 0;
    const readU16 = () => { const v = buffer.readUInt16BE(pos); pos += 2; return v; };
    const readU32 = () => { const v = buffer.readUInt32BE(pos); pos += 4; return v; };
    const readVLQ = () => {
      let value = 0;
      while (pos < buffer.length) {
        const b = buffer[pos++];
        value = (value << 7) | (b & 0x7f);
        if (!(b & 0x80)) break;
      }
      return value;
    };

    if (buffer.toString('ascii', 0, 4) !== 'MThd') return out;
    pos = 4;
    const headerLen = readU32();
    const numTracks = readU16();
    pos = 4 + 4 + headerLen;
    if (numTracks < 1) return out;

    // First track chunk only (conductor track in SMF type 1 files from both providers)
    if (buffer.toString('ascii', pos, pos + 4) !== 'MTrk') return out;
    pos += 4;
    const trackLen = readU32();
    const trackEnd = Math.min(pos + trackLen, buffer.length);
    let runningStatus = 0;

    while (pos < trackEnd) {
      readVLQ(); // delta time
      if (pos >= trackEnd) break;
      let status = buffer[pos++];
      if ((status & 0x80) === 0) {
        status = runningStatus;
        pos--;
      } else if (status < 0xf0) {
        runningStatus = status;
      } else {
        runningStatus = 0;
      }

      if (status === 0xff) {
        const metaType = buffer[pos++];
        const metaLen = readVLQ();
        const dataStart = pos;
        if (metaType === 0x58 && metaLen >= 2) {
          const nn = buffer[dataStart];
          const dd = Math.pow(2, buffer[dataStart + 1]);
          out.timeSignature = `${nn}/${dd}`;
        } else if (metaType === 0x59 && metaLen >= 2) {
          const sf = buffer[dataStart] > 127 ? buffer[dataStart] - 256 : buffer[dataStart];
          const idx = sf + 7;
          if (idx >= 0 && idx <= 14) {
            const isMinor = buffer[dataStart + 1] === 1;
            const base = isMinor ? MINOR_BY_FIFTHS[idx] : MAJOR_BY_FIFTHS[idx];
            out.key = isMinor ? base : `${base} Major`;
          }
        }
        pos = dataStart + metaLen;
        if (out.timeSignature && out.key) break;
      } else if (status === 0xf0 || status === 0xf7) {
        const len = readVLQ();
        pos += len;
      } else {
        const kind = status & 0xf0;
        pos += kind === 0xc0 || kind === 0xd0 ? 1 : 2;
      }
    }
  } catch (_) {
    // best-effort only; meta absence is normal for Dettato key signature
  }
  return out;
}

function buildDettatoDebugInfo(
  jobId: string,
  buffer: Buffer,
  parsed: ReturnType<typeof parseMIDIFile>,
  endpointUrl: string
): MireloServiceMidiDebugInfo {
  let midiDomain: string | null = null;
  try {
    midiDomain = new URL(endpointUrl).hostname;
  } catch (_) {}

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const firstFourBytesHex =
    buffer.subarray(0, 4).toString('hex').toUpperCase().match(/../g)?.join(' ') || null;

  return {
    jobId,
    status: 'succeeded',
    hasMidiUrl: false,
    midiUrl: null,
    midiDomain,
    sourceType: 'base64',
    sourcePath: 'midi_base64',
    httpStatus: 200,
    contentType: 'application/json',
    contentLength: String(buffer.length),
    fileSizeBytes: buffer.length,
    hasMThdSignature:
      buffer.length >= 4 && buffer[0] === 0x4d && buffer[1] === 0x54 && buffer[2] === 0x68 && buffer[3] === 0x64,
    firstFourBytesHex,
    firstFourBytesAscii: buffer.toString('utf-8', 0, 4),
    first16BytesHex: buffer.subarray(0, Math.min(16, buffer.length)).toString('hex').toUpperCase().match(/../g)?.join(' ') || null,
    payloadPreviewText: null,
    isBinaryObtained: true,
    parsedSuccessfully: true,
    numTracks: parsed.numTracks,
    totalNotes: parsed.notes.length,
    durationMs: parsed.durationMs,
    firstNotes: parsed.notes.slice(0, 5).map((n) => ({
      pitch: n.note,
      noteName: `${NOTE_NAMES[n.note % 12]}${Math.floor(n.note / 12) - 1}`,
      timeMs: Math.round(n.time),
      durationMs: Math.round(n.duration),
      velocity: n.velocity,
    })),
    parserError: null,
    rawResponseKeys: ['filename', 'midi_bytes', 'midi_base64', 'metrics'],
  };
}

/**
 * Submits processed audio to the Modal Dettato endpoint and normalizes the
 * result. Synchronous upstream (15-min timeout); returns `succeeded` with
 * data populated, mirroring the Mirelo immediate-success shape so existing
 * server background/status handling works unchanged.
 */
export async function submitDettatoJob(
  audioBuffer: Buffer,
  fileName: string,
  mimeType: string
): Promise<SubmitJobResult> {
  const { hasCredentials, endpointUrl } = getDettatoConfig();
  const safeFileName = (fileName || 'audio.mp3').replace(/[^\w.-]/g, '_');
  const cleanMime = mimeType && mimeType.includes('/') ? mimeType.split(';')[0].trim().toLowerCase() : 'audio/mpeg';

  const audioHash = crypto.createHash('sha256').update(audioBuffer).digest('hex');
  const existingJobId = audioHashToJobId.get(audioHash);
  if (existingJobId && completedJobsCache.has(existingJobId)) {
    const cached = completedJobsCache.get(existingJobId)!;
    return {
      jobId: existingJobId,
      status: 'succeeded',
      fileName: safeFileName,
      data: cached,
      debugInfo: cached.debugInfo,
    };
  }

  if (!hasCredentials) {
    const errMsg = 'Dettato provider credentials are not configured on the server.';
    console.error(`[Dettato:AuthError] ${errMsg}`);
    throw new Error(errMsg);
  }

  const jobId = `${JOB_ID_PREFIX}${crypto.randomUUID()}`;
  jobMetadataCache.set(jobId, { fileName: safeFileName, mimeType: cleanMime, createdAt: Date.now() });

  const headers: Record<string, string> = {
    'Modal-Key': process.env.MODAL_PROXY_TOKEN_ID!.trim(),
    'Modal-Secret': process.env.MODAL_PROXY_TOKEN_SECRET!.trim(),
  };

  let res: Response | null = null;
  let lastErrorText = '';
  const maxAttempts = 2; // one retry: a gateway 502 during cold start enqueues no work (observed on Modal)
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const formData = new FormData();
    const blobBody = audioBuffer.buffer.slice(
      audioBuffer.byteOffset,
      audioBuffer.byteOffset + audioBuffer.byteLength
    ) as ArrayBuffer;
    formData.append('file', new Blob([blobBody], { type: cleanMime }), safeFileName);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      res = await fetch(endpointUrl, {
        method: 'POST',
        headers,
        body: formData,
        signal: controller.signal,
      });
    } catch (err: any) {
      lastErrorText = err?.message || 'network error';
      console.warn(`[Dettato:Submit] attempt ${attempt} failed: ${lastErrorText}`);
      res = null;
    } finally {
      clearTimeout(timer);
    }

    if (res && res.status < 500) break;
    if (res) lastErrorText = await res.text().catch(() => '');
    if (attempt < maxAttempts) {
      console.warn(`[Dettato:Submit] retrying after transient failure (status ${res?.status ?? 'network'})`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  if (!res) {
    const msg = `Dettato provider request failed: ${lastErrorText || 'network error'}`;
    failedJobsCache.set(jobId, msg);
    throw new Error(msg);
  }
  if (res.status === 401 || res.status === 403) {
    const msg = `Dettato provider authentication failed (HTTP ${res.status}). Check server Modal credentials.`;
    console.error(`[Dettato:AuthError] ${msg}`);
    failedJobsCache.set(jobId, msg);
    throw new Error(msg);
  }
  if (!res.ok) {
    const msg = `Dettato provider request failed (HTTP ${res.status}).`;
    console.error(`[Dettato:Submit] ${msg} ${lastErrorText.slice(0, 300)}`);
    failedJobsCache.set(jobId, msg);
    throw new Error(msg);
  }

  const startedAt = jobMetadataCache.get(jobId)?.createdAt ?? Date.now();
  const executionTimeMs = Date.now() - startedAt;

  let raw: any;
  try {
    raw = await res.json();
  } catch (_) {
    const msg = 'Dettato provider returned an invalid response.';
    failedJobsCache.set(jobId, msg);
    throw new Error(msg);
  }

  const midiBase64: string | undefined = raw?.midi_base64;
  if (!midiBase64 || typeof midiBase64 !== 'string') {
    const msg = 'Dettato provider response contained no MIDI data.';
    failedJobsCache.set(jobId, msg);
    throw new Error(msg);
  }

  rawResponseCache.set(jobId, {
    ...raw,
    midi_base64: `<omitted ${raw.midi_base64.length} chars>`,
  });

  const binaryBuffer = Buffer.from(midiBase64, 'base64');
  const hasMThd =
    binaryBuffer.length >= 14 &&
    binaryBuffer[0] === 0x4d && binaryBuffer[1] === 0x54 && binaryBuffer[2] === 0x68 && binaryBuffer[3] === 0x64;
  if (!hasMThd) {
    const msg = "Dettato provider MIDI failed validation (missing 'MThd' signature).";
    failedJobsCache.set(jobId, msg);
    throw new Error(msg);
  }

  const arrayBuffer = binaryBuffer.buffer.slice(
    binaryBuffer.byteOffset,
    binaryBuffer.byteOffset + binaryBuffer.byteLength
  ) as ArrayBuffer;

  let parsed: ReturnType<typeof parseMIDIFile>;
  try {
    parsed = parseMIDIFile(arrayBuffer, safeFileName);
  } catch (parseErr: any) {
    const msg = `Dettato MIDI parse failed: ${parseErr?.message || 'unknown error'}`;
    failedJobsCache.set(jobId, msg);
    throw new Error(msg);
  }

  if (!parsed.notes.length) {
    const msg = 'Dettato transcription contained no playable notes.';
    failedJobsCache.set(jobId, msg);
    throw new Error(msg);
  }

  rawMidiBufferCache.set(jobId, binaryBuffer);
  audioHashToJobId.set(audioHash, jobId);

  const tracks: NormalizedTrack[] = parsed.tracks.map((t: ParsedMIDITrack) => ({
    id: t.id,
    name: t.name,
    instrument: t.instrument || t.name,
    isPercussion:
      t.name.toLowerCase().includes('drum') || t.name.toLowerCase().includes('percussion'),
    notes: t.notes.map((n) => ({
      note: n.note,
      time: n.time,
      duration: n.duration,
      velocity: n.velocity,
      trackId: t.id,
      trackName: t.name,
      instrument: t.instrument || t.name,
    })),
  }));

  const notes = parsed.notes.map((n) => ({
    note: n.note,
    time: n.time,
    duration: n.duration,
    velocity: n.velocity,
  }));

  const conductor = scanConductorMeta(binaryBuffer);
  const chords = inferChordsFromNotes(notes);
  const sortedNotes = [...notes].sort((a, b) => a.time - b.time);

  const debugInfo: TranscriptionDebugInfo = {
    debugSource: 'binary-MIDI',
    debugTotalNotes: notes.length,
    debugFirstTimestamps: sortedNotes.slice(0, 3).map((n) => Math.round(n.time)),
  };

  const normalized: NormalizedTranscription = {
    id: `dettato-${Date.now()}`,
    source: 'dettato',
    title: safeFileName.replace(/\.[^/.]+$/, ''),
    durationMs: parsed.durationMs,
    key: conductor.key || undefined,
    tempo: parsed.bpm || 120,
    timeSignature: conductor.timeSignature || '4/4',
    instruments: tracks.map((t) => t.name),
    tracks,
    notes,
    chords,
    transcriptionTimeMs: executionTimeMs,
    metadata: {
      model: 'Dettato (Modal)',
      jobId,
      notesCount: notes.length,
      chordsCount: chords.length,
    },
  };

  const midiDebug = buildDettatoDebugInfo(jobId, binaryBuffer, parsed, endpointUrl);
  normalized.debugInfo = debugInfo;
  normalized.midiDebug = midiDebug;
  midiDebugCache.set(jobId, midiDebug);
  completedJobsCache.set(jobId, normalized);

  console.log(
    `[Dettato:Submit] job ${jobId} succeeded in ${executionTimeMs}ms: ${notes.length} notes, ${tracks.length} tracks`
  );

  return {
    jobId,
    status: 'succeeded',
    fileName: safeFileName,
    data: normalized,
    debugInfo,
  };
}

/**
 * Status for a Dettato job. Submission is synchronous upstream, so by the
 * time a job id is attached to the persistent job row its result is already
 * cached; unknown ids report processing briefly then failed via cache.
 */
export async function getDettatoJobStatus(rawJobId: string): Promise<JobStatusResult> {
  const jobId = rawJobId.startsWith(JOB_ID_PREFIX) ? rawJobId : `${JOB_ID_PREFIX}${rawJobId}`;

  const cached = completedJobsCache.get(jobId);
  if (cached) {
    return {
      jobId,
      status: 'succeeded',
      progress: 100,
      data: cached,
      midiDebug: midiDebugCache.get(jobId) || undefined,
      debugInfo: cached.debugInfo,
      message: `Transcription complete (${cached.notes.length} notes, ${cached.tracks.length} tracks)`,
    };
  }

  const failed = failedJobsCache.get(jobId);
  if (failed) {
    return { jobId, status: 'failed', error: failed };
  }

  if (jobMetadataCache.has(jobId)) {
    return {
      jobId,
      status: 'processing',
      progress: 50,
      message: 'Dettato (Modal GPU) is transcribing your audio...',
    };
  }

  return {
    jobId,
    status: 'failed',
    error: 'Dettato job was not found or has expired. Please submit the audio again.',
  };
}

export function getDettatoMidiBuffer(rawJobId: string): Buffer | null {
  const jobId = rawJobId.startsWith(JOB_ID_PREFIX) ? rawJobId : `${JOB_ID_PREFIX}${rawJobId}`;
  const cached = rawMidiBufferCache.get(jobId);
  if (cached && cached.length >= 14) {
    return cached;
  }
  // Fallback: re-encode from cached normalized notes (mirrors Mirelo fallback shape
  // is intentionally NOT done here — Dettato raw bytes are the source of truth;
  // a missing buffer means the in-memory job expired with the server process.)
  return null;
}

export function getDettatoMidiDebug(rawJobId: string): MireloServiceMidiDebugInfo | null {
  const jobId = rawJobId.startsWith(JOB_ID_PREFIX) ? rawJobId : `${JOB_ID_PREFIX}${rawJobId}`;
  return midiDebugCache.get(jobId) || null;
}

export function getDettatoRawResponse(rawJobId: string): any {
  const jobId = rawJobId.startsWith(JOB_ID_PREFIX) ? rawJobId : `${JOB_ID_PREFIX}${rawJobId}`;
  return rawResponseCache.get(jobId) || null;
}
