import { 
  NormalizedTranscription, 
  TranscriptionProgress, 
  ServerConfigResponse,
  normalizedNotesToMIDINotes
} from '../types/transcription';
import { MIDINote, Song } from '../data/sampleSongs';
import { authFetch } from '../lib/authFetch';
import { apiUrl } from '../config';

/**
 * Checks server configuration and whether MIRELO_API_KEY is configured.
 */
export async function checkMireloServerConfig(): Promise<ServerConfigResponse> {
  try {
    const res = await fetch(apiUrl('/api/transcribe/config'));
    if (!res.ok) {
      return {
        hasApiKey: false,
        provider: 'Mirelo Audio-to-MIDI Pro',
        baseUrl: 'https://api.mirelo.ai',
        model: 'Audio-to-MIDI Pro',
      };
    }
    return await res.json();
  } catch (_) {
    return {
      hasApiKey: false,
      provider: 'Mirelo Audio-to-MIDI Pro',
      baseUrl: 'https://api.mirelo.ai',
      model: 'Audio-to-MIDI Pro',
    };
  }
}

export interface SubmitAudioOptions {
  trimStart?: number;
  trimEnd?: number;
  onStatusMessage?: (message: string) => void;
  signal?: AbortSignal;
  /**
   * Transcription provider override ('mirelo' | 'dettato').
   * Sent as the `x-transcription-provider` header; the server honours it
   * only when ALLOW_PROVIDER_OVERRIDE=true (staging). No credentials involved.
   */
  provider?: 'mirelo' | 'dettato';
}

/**
 * Cancels a transcription job on the server, immediately returning any reserved credits.
 */
export async function cancelTranscription(jobId: string): Promise<boolean> {
  const cleanId = cleanJobId(jobId);
  if (!cleanId) return false;
  try {
    const res = await authFetch(`/api/transcribe/cancel/${encodeURIComponent(cleanId)}`, {
      method: 'POST',
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

export function isVideoFile(file: { name: string; type?: string }): boolean {
  const ext = file.name.split('.').pop()?.toLowerCase();
  const isVideoExt = ext === 'mp4' || ext === 'mov' || ext === 'm4v' || ext === 'webm' || ext === 'avi' || ext === 'mkv';
  return Boolean(isVideoExt || (file.type && file.type.startsWith('video/')));
}

/**
 * Submits an audio or video recording to the server-side Mirelo endpoint for asynchronous job creation.
 * Returns the created Mirelo jobId in < 3 seconds so the frontend can track and persist it.
 */
export async function submitAudioToMirelo(
  file: File,
  options?: SubmitAudioOptions
): Promise<{
  jobId: string;
  songId?: string;
  status: string;
  fileName: string;
  data?: NormalizedTranscription;
  audioDurationSeconds?: number;
}> {
  // Hard limit of 100MB for all file uploads
  if (file.size > 100 * 1024 * 1024) {
    throw new Error('This file is too large. Maximum file size is 100MB.');
  }

  const safeName = (file.name || 'audio.wav').replace(/[^\w.-]/g, '_');
  const fileType = file.type || 'application/octet-stream';
  const LARGE_FILE_THRESHOLD_BYTES = 20 * 1024 * 1024; // 20MB
  const isLarge = file.size > LARGE_FILE_THRESHOLD_BYTES;

  let submitBody: BodyInit;
  let submitHeaders: Record<string, string> | undefined;

  if (isLarge) {
    options?.onStatusMessage?.('Large file detected — uploading directly to cloud storage...');

    const signedUrlRes = await authFetch(
      `/api/upload/signed-url?filename=${encodeURIComponent(safeName)}&filetype=${encodeURIComponent(fileType)}`
    );

    if (!signedUrlRes.ok) {
      const errText = await signedUrlRes.text();
      let errMsg = `Failed to get upload authorization (${signedUrlRes.status})`;
      try { const p = JSON.parse(errText); if (p.error) errMsg = p.error; } catch (_) {}
      throw new Error(errMsg);
    }

    const { signedUrl, storagePath } = await signedUrlRes.json();
    if (!signedUrl || !storagePath) throw new Error('Server returned incomplete upload authorization.');

    const uploadAbortController = new AbortController();
    let uploadTimedOut = false;
    const uploadTimeoutId = setTimeout(() => { uploadTimedOut = true; uploadAbortController.abort(); }, 300_000);
    const onExternalAbort = () => uploadAbortController.abort();
    if (options?.signal) {
      if (options.signal.aborted) { clearTimeout(uploadTimeoutId); uploadAbortController.abort(); }
      else { options.signal.addEventListener('abort', onExternalAbort, { once: true }); }
    }

    let uploadRes: Response;
    try {
      uploadRes = await fetch(signedUrl, {
        method: 'PUT',
        headers: { 'Content-Type': fileType },
        body: file,
        signal: uploadAbortController.signal,
      });
    } catch (err: any) {
      if (uploadTimedOut) throw new Error('Upload timed out — please check your connection and try again.');
      throw err;
    } finally {
      clearTimeout(uploadTimeoutId);
      if (options?.signal) options.signal.removeEventListener('abort', onExternalAbort);
    }

    if (!uploadRes.ok) {
      const errText = await uploadRes.text().catch(() => '');
      throw new Error(`Cloud upload failed (${uploadRes.status}): ${errText.slice(0, 150) || uploadRes.statusText}`);
    }

    submitBody = JSON.stringify({
      storagePath,
      originalFilename: safeName,
      mimeType: fileType,
      trimStart: typeof options?.trimStart === 'number' && options.trimStart >= 0 ? options.trimStart : undefined,
      trimEnd: typeof options?.trimEnd === 'number' && options.trimEnd > 0 ? options.trimEnd : undefined,
    });
    submitHeaders = {
      'Content-Type': 'application/json',
      ...(options?.provider ? { 'x-transcription-provider': options.provider } : {}),
    };
  } else {
    // -------------------------------------------------------------
    // Small files (<= 20MB): Send file directly to server via multipart/form-data
    // -------------------------------------------------------------
    options?.onStatusMessage?.(`Uploading "${file.name}" to transcription server...`);

    const formData = new FormData();
    formData.append('audio', file, safeName);
    if (typeof options?.trimStart === 'number' && options.trimStart >= 0) {
      formData.append('trimStart', options.trimStart.toString());
    }
    if (typeof options?.trimEnd === 'number' && options.trimEnd > 0) {
      formData.append('trimEnd', options.trimEnd.toString());
    }

    submitBody = formData;
    // Browser automatically populates multipart/form-data boundary (no explicit Content-Type)
    submitHeaders = options?.provider ? { 'x-transcription-provider': options.provider } : undefined;
  }

  const maxSubmitAttempts = 5;
  let lastErr: any = null;

  for (let attempt = 1; attempt <= maxSubmitAttempts; attempt++) {
    try {
      const res = await authFetch('/api/transcribe/submit', {
        method: 'POST',
        headers: submitHeaders,
        body: submitBody,
        signal: options?.signal,
      });

      const rawText = await res.text();
      let data: any = null;

      try {
        data = JSON.parse(rawText);
      } catch (_) {
        if (rawText.includes('<!DOCTYPE') || rawText.includes('<html') || res.status === 502 || res.status === 503) {
          if (attempt < maxSubmitAttempts) {
            console.warn(`[Mirelo:Submit] Server restarting or returning HTML (attempt ${attempt}/${maxSubmitAttempts}). Retrying in 1.5s...`);
            await new Promise(r => setTimeout(r, 1500));
            continue;
          }
          throw new Error('Server is currently restarting. Please wait a moment and tap "Transcribe Audio File" again.');
        }
        throw new Error(`Server returned invalid response (HTTP ${res.status}): ${rawText.slice(0, 100) || 'Empty body'}`);
      }

      if (!res.ok || !data.success) {
        if (res.status === 402 && (data?.code === 'trial_exhausted' || data?.code === 'trial_expired')) {
          // Trial used up / expired: route into the existing upgrade prompt flow.
          const err: any = new Error(data.error || "You've used your free trial transcriptions. Upgrade to keep transcribing.");
          err.code = 'insufficient_credits';
          throw err;
        }
        if (res.status === 402 && data?.code === 'insufficient_credits') {
          const err: any = new Error(data.error || "You don't have enough credits for this song.");
          err.code = 'insufficient_credits';
          throw err;
        }
        if (res.status === 413 && data?.code === 'clip_too_long') {
          const err: any = new Error(data.error || "Your audio exceeds your plan clip limit. Please trim your audio to continue.");
          err.code = 'clip_too_long';
          err.maxClipSeconds = data.maxClipSeconds;
          throw err;
        }
        if (data?.code === 'file_too_large') {
          const err: any = new Error(data.error || "This file exceeds the upload limit.");
          err.code = 'file_too_large';
          throw err;
        }
        const err: any = new Error(data.error || `Server returned ${res.status}: ${res.statusText}`);
        if (data?.code) err.code = data.code;
        throw err;
      }

      return {
        jobId: data.jobId,
        songId: data.songId || undefined,
        status: data.status,
        fileName: data.fileName || safeName,
        data: data.data || undefined,
        audioDurationSeconds: typeof data.audioDurationSeconds === 'number' ? data.audioDurationSeconds : undefined,
      };
    } catch (err: any) {
      lastErr = err;
      if (attempt < maxSubmitAttempts && (err.message?.includes('fetch') || err.message?.includes('restarting') || err.message?.includes('NetworkError') || err.message?.includes('Failed to fetch'))) {
        await new Promise(r => setTimeout(r, 1500));
        continue;
      }
      throw err;
    }
  }

  throw lastErr || new Error('Failed to submit audio file after multiple attempts.');
}

export function cleanJobId(rawId?: string | null): string {
  if (!rawId) return '';
  let cleaned = String(rawId).trim();
  while (/^job[:_\s]*/i.test(cleaned)) {
    cleaned = cleaned.replace(/^job[:_\s]*/i, '').trim();
  }
  return cleaned;
}

/**
 * Reads audio file metadata in the browser to estimate audio duration in seconds.
 */
export async function getClientAudioDuration(file: File): Promise<number | undefined> {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return undefined;
  return new Promise((resolve) => {
    try {
      const url = URL.createObjectURL(file);
      const audio = new Audio();
      audio.preload = 'metadata';
      const cleanUp = () => {
        try {
          URL.revokeObjectURL(url);
        } catch (_) {}
      };
      audio.onloadedmetadata = () => {
        const d = audio.duration;
        cleanUp();
        resolve(typeof d === 'number' && isFinite(d) && d > 0 ? d : undefined);
      };
      audio.onerror = () => {
        cleanUp();
        resolve(undefined);
      };
      audio.src = url;
    } catch {
      resolve(undefined);
    }
  });
}

/**
 * Polls the status of an existing Mirelo job until completion or failure.
 * Retries on transient network drops without creating new jobs or spending credits.
 * Scales the maximum polling attempts dynamically based on song length (6 to 25 minutes).
 */
export async function pollMireloJobStatus(
  rawJobId: string,
  fileName: string,
  onProgress?: (p: TranscriptionProgress) => void,
  startTimeMs: number = Date.now(),
  audioDurationSeconds?: number,
  signal?: AbortSignal
): Promise<NormalizedTranscription> {
  const jobId = cleanJobId(rawJobId);
  const pollIntervalMs = 2500;
  // Scale timeout based on audio length: minimum 5 minutes, or 3× the audio duration + 2 minutes buffer.
  const MAX_POLL_TIMEOUT_SEC = audioDurationSeconds && audioDurationSeconds > 0
    ? Math.max(300, Math.ceil(audioDurationSeconds * 3) + 120)
    : 300;
  const maxAttempts = Math.ceil((MAX_POLL_TIMEOUT_SEC * 1000) / pollIntervalMs);
  let consecutiveErrors = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new Error('Transcription cancelled. Your credits have been returned.');
    }

    const elapsedSec = Math.round((Date.now() - startTimeMs) / 1000);

    if (elapsedSec >= MAX_POLL_TIMEOUT_SEC) {
      break;
    }

    try {
      const res = await authFetch(`/api/transcribe/status/${encodeURIComponent(jobId)}?fileName=${encodeURIComponent(fileName)}`, {
        signal,
      });
      
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      }

      let rawText = '';
      let json: any = null;
      try {
        rawText = await res.text();
        json = JSON.parse(rawText);
      } catch (_) {
        if (rawText.includes('<!DOCTYPE') || rawText.includes('<html')) {
          throw new Error('Server temporarily reloading (received HTML fallback page)');
        }
        throw new Error(`Invalid server response: ${rawText.slice(0, 100) || 'empty body'}`);
      }
      consecutiveErrors = 0;

      if (!json.success || json.status === 'failed') {
        const errorMsg = 'Something went wrong with your transcription. Your credits have been returned.';
        onProgress?.({
          stage: 'error',
          percent: 0,
          message: errorMsg,
          jobId,
          elapsedSec,
        });
        const err: any = new Error(errorMsg);
        err.isRefundedError = true;
        throw err;
      }

      if (json.status === 'succeeded' && json.data) {
        const data = json.data as NormalizedTranscription;
        if (json.midiDebug) {
          data.midiDebug = json.midiDebug;
        }
        if (json.debugInfo) {
          data.debugInfo = json.debugInfo;
        }
        if (json.songId) {
          data.metadata = { ...data.metadata, songId: json.songId };
        }
        if (json.sheetMusicPdfUrl) {
          data.sheetMusicPdfUrl = json.sheetMusicPdfUrl;
        }
        if (json.musicXmlUrl) {
          data.musicXmlUrl = json.musicXmlUrl;
        }
        onProgress?.({
          stage: 'complete',
          percent: 100,
          message: `Transcription complete! ${data.notes.length} notes, ${data.tracks.length} tracks.`,
          jobId,
          elapsedSec,
        });
        return data;
      }

      // In-progress status
      const percent = Math.max(15, Math.min(95, json.progress || (attempt * 2)));
      const stage = json.status === 'queued' ? 'submitting-job' : 'processing';
      const message = json.message || `Transcribing audio stems & harmony... (${elapsedSec}s)`;

      onProgress?.({
        stage,
        percent,
        message,
        jobId,
        status: json.status,
        elapsedSec,
      });

    } catch (err: any) {
      if (signal?.aborted || err.name === 'AbortError') {
        throw new Error('Transcription cancelled. Your credits have been returned.');
      }

      if (err.isRefundedError || err.message === 'Something went wrong with your transcription. Your credits have been returned.') {
        throw err;
      }

      consecutiveErrors++;
      console.warn(`[Transcription:Poll] Network attempt ${attempt} warning for job ${jobId}: ${err.message}`);

      if (consecutiveErrors >= 15) {
        const timeoutErr: any = new Error('Something went wrong with your transcription. Your credits have been returned.');
        timeoutErr.isRefundedError = true;
        throw timeoutErr;
      }

      const retryMsg = 'Checking transcription status...';

      onProgress?.({
        stage: 'processing',
        percent: Math.min(90, 20 + attempt * 2),
        message: retryMsg,
        jobId,
        elapsedSec,
      });
    }

    if (signal?.aborted) {
      throw new Error('Transcription cancelled. Your credits have been returned.');
    }

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, pollIntervalMs);
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  // Polling timed out after 3 minutes — ensure server marks job failed and refunds credits
  try {
    await authFetch(`/api/transcribe/cancel/${encodeURIComponent(jobId)}`, { method: 'POST' });
  } catch (_) {}

  const timeoutErr: any = new Error('Something went wrong with your transcription. Your credits have been returned.');
  timeoutErr.isRefundedError = true;
  throw timeoutErr;
}

/**
 * Sends an audio or video recording to the server-side Mirelo endpoint for asynchronous transcription.
 * For videos, client-side decoding is skipped and audio extraction occurs on the server.
 * Immediately saves the jobId and polls status until completion.
 */
export async function transcribeAudioWithMirelo(
  file: File,
  onProgress: (p: TranscriptionProgress) => void,
  onJobCreated?: (jobId: string, fileName: string, songId?: string) => void,
  options?: SubmitAudioOptions
): Promise<NormalizedTranscription> {
  // Hard limit of 100MB for all file uploads
  if (file.size > 100 * 1024 * 1024) {
    throw new Error('This file is too large. Maximum file size is 100MB.');
  }

  const startTime = Date.now();
  const isVideo = isVideoFile(file);
  const isLargeFile = file.size > 20 * 1024 * 1024;

  onProgress({
    stage: 'uploading',
    percent: 10,
    message: isLargeFile
      ? 'Large file detected — uploading securely via cloud storage.'
      : (isVideo ? 'Processing video...' : `Uploading "${file.name}" to Mirelo secure storage...`),
    elapsedSec: 0,
  });

  // Calculate audio duration on client as fallback before or during upload (audio files only)
  const clientDurationPromise = !isVideo 
    ? getClientAudioDuration(file).catch(() => undefined)
    : Promise.resolve(undefined);

  try {
    // Stage 1: Fast submission
    const submitResult = await submitAudioToMirelo(file, {
      ...options,
      onStatusMessage: (msg) => {
        onProgress({
          stage: 'uploading',
          percent: 10,
          message: msg,
          elapsedSec: Math.round((Date.now() - startTime) / 1000),
        });
        options?.onStatusMessage?.(msg);
      },
    });
    const jobId = submitResult.jobId;
    const songId = submitResult.songId;
    const finalName = submitResult.fileName || file.name;

    if (onJobCreated) {
      onJobCreated(jobId, finalName, songId);
    }

    onProgress({
      stage: 'submitting-job',
      percent: 25,
      message: `Job ${jobId} queued on Mirelo GPU cluster...`,
      jobId,
      elapsedSec: Math.round((Date.now() - startTime) / 1000),
    });

    // If already normalized immediately
    if (submitResult.data) {
      if (songId) {
        submitResult.data.metadata = { ...submitResult.data.metadata, songId };
      }
      return submitResult.data;
    }

    const clientDuration = await clientDurationPromise;
    const durationSeconds = submitResult.audioDurationSeconds ?? clientDuration;

    // Stage 2: Poll status until complete with duration-scaled timeout
    const result = await pollMireloJobStatus(jobId, finalName, onProgress, startTime, durationSeconds, options?.signal);
    if (songId) {
      result.metadata = { ...result.metadata, songId };
    }
    return result;
  } catch (err: any) {
    onProgress({
      stage: 'error',
      percent: 0,
      message: err.message || 'Transcription failed',
    });
    throw err;
  }
}

/**
 * Resumes tracking an existing Mirelo transcription without uploading audio or spending any credits.
 */
export async function resumeMireloJob(
  jobId: string,
  fileName: string = 'Recovered Audio',
  onProgress: (p: TranscriptionProgress) => void,
  audioDurationSeconds?: number,
  signal?: AbortSignal
): Promise<NormalizedTranscription> {
  onProgress({
    stage: 'processing',
    percent: 30,
    message: `Reconnecting to existing job ${jobId}...`,
    jobId,
    elapsedSec: 0,
  });

  return await pollMireloJobStatus(jobId, fileName, onProgress, Date.now(), audioDurationSeconds, signal);
}

/**
 * Development test transcription that runs an end-to-end sample audio with multi-track and chords.
 */
export async function transcribeSampleAudio(): Promise<NormalizedTranscription> {
  const res = await authFetch('/api/transcribe/sample', { method: 'POST' });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to generate sample transcription');
  }
  return data.data as NormalizedTranscription;
}

/**
 * Auto-detects the primary/preferred instrument track IDs (preferring keyboard/piano/synth).
 */
export function getPreferredTrackIds(tracks: NormalizedTranscription['tracks']): string[] {
  if (!tracks || tracks.length === 0) return [];

  // Look for piano, keyboard, keys, grand, or synth track first
  const preferred = tracks.find(t => {
    const name = (t.name || '').toLowerCase();
    const inst = (t.instrument || '').toLowerCase();
    return (
      name.includes('piano') || inst.includes('piano') ||
      name.includes('keyboard') || inst.includes('keyboard') ||
      name.includes('keys') || inst.includes('keys') ||
      name.includes('synth') || inst.includes('synth') ||
      name.includes('grand') || inst.includes('grand')
    );
  });

  if (preferred) {
    return [preferred.id];
  }

  // Otherwise pick non-percussion track with the most notes
  const nonPercTracks = tracks.filter(t => !t.isPercussion && t.notes && t.notes.length > 0);
  if (nonPercTracks.length > 0) {
    nonPercTracks.sort((a, b) => b.notes.length - a.notes.length);
    return [nonPercTracks[0].id];
  }

  // Fallback to first track
  return [tracks[0].id];
}

/**
 * Converts a NormalizedTranscription into an AuraMIDI Song object ready for the player.
 */
export function convertTranscriptionToSong(
  transcription: NormalizedTranscription,
  selectedTrackIds?: string[]
): Song {
  let filteredNotes = transcription.notes || [];

  // Filter notes by selected tracks if specified
  if (selectedTrackIds && selectedTrackIds.length > 0 && transcription.tracks && transcription.tracks.length > 0) {
    const trackNotes: typeof transcription.notes = [];
    for (const trk of transcription.tracks) {
      if (selectedTrackIds.includes(trk.id) && trk.notes && trk.notes.length > 0) {
        trackNotes.push(...trk.notes);
      }
    }
    if (trackNotes.length > 0) {
      filteredNotes = trackNotes;
    }
  }

  // If filtered list is empty but transcription has notes, fallback to all notes
  if (filteredNotes.length === 0 && transcription.notes && transcription.notes.length > 0) {
    filteredNotes = transcription.notes;
  }

  const midiNotes: MIDINote[] = normalizedNotesToMIDINotes(filteredNotes);

  const instrumentSummary = transcription.instruments && transcription.instruments.length > 0
    ? transcription.instruments.join(', ')
    : 'Piano';

  return {
    id: transcription.id,
    title: transcription.title,
    composer: `${transcription.tracks?.length || 1} ${transcription.tracks?.length === 1 ? 'Instrument' : 'Instruments'} · MIDI Score`,
    difficulty: midiNotes.length > 250 ? 'Advanced' : midiNotes.length > 100 ? 'Intermediate' : 'Beginner',
    genre: 'AI Transcription',
    durationMs: transcription.durationMs,
    notes: midiNotes,
    bpm: transcription.tempo || 120,
    chords: transcription.chords,
    key: transcription.key,
    audioUrl: transcription.audioUrl,
    rawMidiUrl: transcription.rawMidiUrl,
    sheetMusicPdfUrl: transcription.sheetMusicPdfUrl,
    musicXmlUrl: transcription.musicXmlUrl,
    tracks: transcription.tracks?.map(t => ({
      id: t.id,
      name: t.name,
      instrument: t.instrument,
      notes: t.notes.map(n => ({
        note: n.note,
        time: n.time,
        duration: n.duration,
        velocity: n.velocity,
      })),
    })),
  };
}
