import 'dotenv/config';
import express, { Request, Response } from 'express';
import cors, { CorsOptions } from 'cors';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';
import multer from 'multer';
import ffmpegPath from 'ffmpeg-static';
import { 
  submitMireloJob, 
  getMireloJobStatus, 
  transcribeWithMirelo, 
  getMireloConfig,
  getMireloMidiBuffer,
  getMireloRawResponse,
  getMireloMidiDebug,
  cleanJobId
} from './server/mireloService.js';
import { NormalizedTranscription } from './src/types/transcription.js';
import { createMIDIFileBuffer } from './src/utils/midiEncoder.js';
import { requireUser, getSupabaseAdmin } from './server/auth.js';
import {
  getAudioSeconds,
  costForSeconds,
  startJob,
  attachMireloJob,
  failJob,
  completeJob,
  getOwnedJob,
  sweepStaleJobs,
  getUserClipLimit,
  formatLimitDuration,
} from './server/jobs.js';
import { extractAudioWithFfmpeg, isVideoMedia } from './server/audioExtractor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

// Allowed origins configuration
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  'https://2223.fly.dev',
];

if (process.env.FRONTEND_URL) {
  // Normalize by stripping trailing slash
  allowedOrigins.push(process.env.FRONTEND_URL.replace(/\/+$/, ''));
} else {
  console.warn('[Server:CORS] FRONTEND_URL environment variable is not set. Only localhost origins are enabled.');
}

const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    // Allow server-to-server requests or requests with no origin (e.g. curl, mobile apps, local tools)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    // Allow Google Cloud Run / AI Studio preview, Fly.io, & dev domains
    try {
      const url = new URL(origin);
      if (url.hostname.endsWith('.run.app') || url.hostname.endsWith('.aistudio.google.com') || url.hostname.endsWith('.fly.dev') || url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
        return callback(null, true);
      }
    } catch (_) {}

    return callback(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization'],
};

// Mount CORS middleware at the very top of the middleware chain
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Body parsers
app.use(express.json({ limit: '60mb' }));
app.use(express.urlencoded({ extended: true, limit: '60mb' }));

// Multer disk storage for audio/video uploads (up to 250MB for video files)
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, os.tmpdir());
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `upload-${uniqueSuffix}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 250 * 1024 * 1024 },
});

// Middleware for handling file upload and catching Multer errors gracefully
const handleAudioUpload = (req: Request, res: Response, next: express.NextFunction) => {
  upload.single('audio')(req, res, (err: any) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          success: false,
          code: 'file_too_large',
          error: 'File exceeds the 250 MB upload limit. Please upload a smaller file or trim it before uploading.',
        });
        return;
      }
      res.status(400).json({
        success: false,
        error: err.message || 'Error processing uploaded audio/video file.',
      });
      return;
    }
    next();
  });
};

// 1. Config probe endpoint (NEVER reveals the API key to client)
app.get('/api/transcribe/config', (_req: Request, res: Response) => {
  const config = getMireloConfig();
  res.json({
    hasApiKey: Boolean(config.apiKey && config.apiKey.length > 5),
    provider: 'Mirelo Audio-to-MIDI Pro',
    baseUrl: config.baseUrl,
    model: 'Audio-to-MIDI Pro',
  });
});

// 1b. User Limits Endpoint (returns max clip length & tier)
app.get('/api/me/limits', requireUser, async (_req: Request, res: Response) => {
  const userId = res.locals.user.id;
  try {
    const limits = await getUserClipLimit(userId);
    res.json({
      success: true,
      maxClipSeconds: limits.maxClipSeconds,
      tier: limits.tier,
      hasActivePlan: limits.hasActivePlan,
    });
  } catch (err: any) {
    console.error('[Server:Limits] Error loading user limits:', err?.message);
    res.json({
      success: true,
      maxClipSeconds: 180,
      tier: 'starter',
      hasActivePlan: false,
    });
  }
});

// 1c. Direct Cloud Storage Signed URL Endpoint
app.get('/api/upload/signed-url', requireUser, async (req: Request, res: Response) => {
  const { filename, filetype } = req.query;

  if (!filename || typeof filename !== 'string' || !filetype || typeof filetype !== 'string') {
    res.status(400).json({
      success: false,
      error: 'Missing required query parameters: filename and filetype must be provided.',
    });
    return;
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    res.status(503).json({
      success: false,
      error: 'Supabase admin client unavailable.',
    });
    return;
  }

  const user = res.locals.user;
  const userId = user?.id || 'anonymous';
  const safeFilename = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `uploads/${userId}/${Date.now()}-${safeFilename}`;

  try {
    const { data, error } = await supabase.storage
      .from('raw-uploads')
      .createSignedUploadUrl(storagePath);

    if (error || !data?.signedUrl) {
      console.error('[Server:Upload] Failed to create signed upload URL:', error);
      res.status(500).json({
        success: false,
        error: error?.message || 'Failed to generate signed upload URL.',
      });
      return;
    }

    let uploadSignedUrl = data.signedUrl;

    // Guard: if Supabase returns a relative URL (can happen if SUPABASE_URL is misconfigured),
    // attempt to resolve it — but fail explicitly rather than silently serving a broken URL.
    if (uploadSignedUrl.startsWith('/')) {
      const baseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, '') || '';
      if (!baseUrl) {
        console.error('[Server:Upload] SUPABASE_URL is not set — cannot resolve relative signed URL');
        res.status(500).json({
          success: false,
          error: 'Server storage is misconfigured (missing SUPABASE_URL). Please contact support.',
        });
        return;
      }
      uploadSignedUrl = `${baseUrl}${uploadSignedUrl}`;
    }

    // Safety check: the signed URL must point to Supabase, not back through this server.
    const actualHost = (() => { try { return new URL(uploadSignedUrl).hostname; } catch { return ''; } })();

    if (!actualHost || !actualHost.includes('supabase.co')) {
      console.error(
        `[Server:Upload] Signed URL has unexpected host "${actualHost}" (expected *.supabase.co). Raw URL: ${uploadSignedUrl.slice(0, 120)}`
      );
      res.status(500).json({
        success: false,
        error: 'Storage configuration error: signed URL does not point to Supabase. Please contact support.',
      });
      return;
    }

    console.log(`[Server:Upload] Issuing signed upload URL for "${storagePath}" → host: ${actualHost}`);

    res.json({
      success: true,
      signedUrl: uploadSignedUrl,
      storagePath,
    });
  } catch (err: any) {
    console.error('[Server:Upload] Unexpected error generating signed URL:', err);
    res.status(500).json({
      success: false,
      error: err?.message || 'Unexpected server error creating upload URL.',
    });
  }
});

// In-memory rate limiting map: tracks request timestamps per user for POST /api/transcribe/submit
// Maximum 10 requests per user within a 60-second rolling window.
const transcribeRateLimitMap = new Map<string, number[]>();
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 60 seconds
const RATE_LIMIT_MAX_REQUESTS = 10;     // 10 requests

function checkTranscribeRateLimit(userId: string): boolean {
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;

  // Retrieve existing timestamps and purge entries older than 60 seconds
  const timestamps = (transcribeRateLimitMap.get(userId) || []).filter(t => t > windowStart);

  if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    // Over the limit — persist the pruned timestamps back so memory doesn't leak
    transcribeRateLimitMap.set(userId, timestamps);
    return false; // rejected
  }

  // Record this request timestamp
  timestamps.push(now);
  transcribeRateLimitMap.set(userId, timestamps);
  return true; // allowed
}

// Periodic cleanup every 5 minutes to remove users whose timestamps have all expired
setInterval(() => {
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;
  for (const [userId, timestamps] of transcribeRateLimitMap.entries()) {
    const valid = timestamps.filter(t => t > windowStart);
    if (valid.length === 0) {
      transcribeRateLimitMap.delete(userId);
    } else {
      transcribeRateLimitMap.set(userId, valid);
    }
  }
}, 5 * 60 * 1000).unref();

// 2. Asynchronous Job Submission Endpoint: Processes uploaded file (direct or Supabase storage) & creates Mirelo job, immediately returning jobId
app.post('/api/transcribe/submit', requireUser, handleAudioUpload, async (req: Request, res: Response) => {
  const userId = res.locals.user.id;

  // Rate limit check: max 10 requests per user per 60-second rolling window
  if (!checkTranscribeRateLimit(userId)) {
    res.status(429).json({
      success: false,
      code: 'rate_limited',
      error: 'Too many transcription requests. Please wait a moment before trying again.',
    });
    return;
  }

  // Check if direct file upload (under 30MB) or storagePath (large files)
  const isDirectUpload = Boolean(req.file);
  const { storagePath, originalFilename: bodyFilename, mimeType: bodyMime, trimStart, trimEnd } = req.body || {};

  let tempFilePath: string;
  let originalFilename: string;
  let rawMimeType: string;

  if (isDirectUpload && req.file) {
    tempFilePath = req.file.path;
    originalFilename = req.file.originalname || 'audio.wav';
    rawMimeType = req.file.mimetype || 'audio/wav';
  } else if (storagePath && typeof storagePath === 'string') {
    originalFilename = (typeof bodyFilename === 'string' && bodyFilename) ? bodyFilename : 'audio.wav';
    rawMimeType = typeof bodyMime === 'string' ? bodyMime : 'audio/wav';

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      res.status(503).json({
        success: false,
        error: 'Supabase admin client unavailable.',
      });
      return;
    }

    // 1. Download file from Supabase Storage and write to temp file on disk
    const ext = path.extname(originalFilename) || '.tmp';
    tempFilePath = path.join(os.tmpdir(), `upload-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);

    try {
      const { data: blob, error: downloadError } = await supabase.storage
        .from('raw-uploads')
        .download(storagePath);

      if (downloadError || !blob) {
        console.error('[Server:Submit] Failed to download file from Supabase storage:', downloadError);
        res.status(400).json({
          success: false,
          error: 'Failed to retrieve uploaded file from storage. Please try uploading again.',
        });
        return;
      }

      const arrayBuffer = await blob.arrayBuffer();
      await fs.promises.writeFile(tempFilePath, Buffer.from(arrayBuffer));
    } catch (downloadErr: any) {
      console.error('[Server:Submit] Error downloading/writing storage file to disk:', downloadErr?.message);
      res.status(500).json({
        success: false,
        error: 'Failed to prepare audio file on server.',
      });
      return;
    }

    // Immediately remove from Supabase Storage once written to disk (do not wait until after processing)
    supabase.storage
      .from('raw-uploads')
      .remove([storagePath])
      .catch((delErr) => {
        console.warn('[Server:Submit] Failed to remove storage file after download:', delErr?.message);
      });
  } else {
    res.status(400).json({
      success: false,
      error: 'Missing file: either an audio file upload or a storagePath must be provided.',
    });
    return;
  }

  // Optional trim parameters from body
  const rawTrimStart = trimStart ? parseFloat(trimStart) : undefined;
  const rawTrimEnd = trimEnd ? parseFloat(trimEnd) : undefined;
  const trimStartSec = typeof rawTrimStart === 'number' && !isNaN(rawTrimStart) && rawTrimStart >= 0 ? rawTrimStart : undefined;
  const trimEndSec = typeof rawTrimEnd === 'number' && !isNaN(rawTrimEnd) && rawTrimEnd > 0 ? rawTrimEnd : undefined;

  const isVideo = isVideoMedia(rawMimeType, originalFilename);
  const hasTrim = (trimStartSec !== undefined && trimStartSec > 0) || (trimEndSec !== undefined && trimEndSec > 0);

  let processedBuffer: Buffer;
  let processedName = originalFilename;
  let processedMime = rawMimeType;

  // Server-side video audio extraction and/or trimming via ffmpeg
  if (isVideo || hasTrim) {
    try {
      console.log(`[Server:Submit] Processing media on server with ffmpeg (isVideo=${isVideo}, trimStart=${trimStartSec ?? 'none'}, trimEnd=${trimEndSec ?? 'none'})...`);
      const extracted = await extractAudioWithFfmpeg(tempFilePath, originalFilename, {
        trimStartSec,
        trimEndSec,
      });
      processedBuffer = extracted.buffer;
      processedName = extracted.filename;
      processedMime = extracted.mimetype;
      console.log(`[Server:Submit] ffmpeg converted media to mono WAV "${processedName}" (${(processedBuffer.length / 1024).toFixed(1)} KB)`);
    } catch (extractErr: any) {
      try { await fs.promises.unlink(tempFilePath); } catch (_) {}
      console.error('[Server:Submit] ffmpeg audio extraction failed:', extractErr?.message);
      res.status(400).json({
        success: false,
        error: extractErr?.message || "We couldn't read the audio from this file. Try another file.",
      });
      return;
    }
  } else {
    try {
      processedBuffer = await fs.promises.readFile(tempFilePath);
    } catch (_readErr: any) {
      try { await fs.promises.unlink(tempFilePath); } catch (_) {}
      res.status(400).json({
        success: false,
        error: "We couldn't read the uploaded file from disk.",
      });
      return;
    }
  }

  // Clean up the initial temp file from disk (whether from multer or Supabase storage)
  try {
    await fs.promises.unlink(tempFilePath);
  } catch (_unlinkErr: any) {
    // Ignore if already cleaned up
  }

  // 1. Audio duration check
  let seconds: number;
  try {
    seconds = await getAudioSeconds(processedBuffer, processedMime);
  } catch (err: any) {
    res.status(400).json({
      success: false,
      error: err.message || "We couldn't read the length of this audio.",
    });
    return;
  }

  // 1b. Plan-based clip limit check (before startJob and reserving credits)
  // Allows 1.0 second tolerance over the plan limit so client-trimmed audio at exact boundary is never rejected.
  try {
    const userLimits = await getUserClipLimit(userId);
    const CLIP_TOLERANCE_SECONDS = 1.0;
    if (seconds > userLimits.maxClipSeconds + CLIP_TOLERANCE_SECONDS) {
      const formattedLimit = formatLimitDuration(userLimits.maxClipSeconds);
      res.status(413).json({
        success: false,
        code: 'clip_too_long',
        maxClipSeconds: userLimits.maxClipSeconds,
        tier: userLimits.tier,
        audioSeconds: seconds,
        error: `Your plan allows up to ${formattedLimit}. Trim your audio to continue.`,
      });
      return;
    }
  } catch (limitErr: any) {
    console.warn('[Server:Submit] Could not check clip limit, proceeding with default safety:', limitErr?.message);
  }

  // 2. Start persistent job and reserve credits
  let started;
  try {
    started = await startJob({
      userId,
      sourceName: processedName,
      seconds,
    });
  } catch (_err: any) {
    res.status(503).json({
      success: false,
      error: "We couldn't start your transcription. You have not been charged.",
    });
    return;
  }

  // 3. Verify sufficient credits
  if (!started.ok) {
    res.status(402).json({
      success: false,
      code: "insufficient_credits",
      error: `This song needs ${costForSeconds(seconds)} credits and you don't have enough.`,
    });
    return;
  }

  console.log(`[Server:Submit] Created transcription job ${started.jobId} for "${processedName}" (${(processedBuffer.length / 1024).toFixed(1)} KB, ${seconds.toFixed(1)}s, ${started.cost} credits). Responding immediately.`);

  // Respond to client immediately with internal job id and status 'uploading'
  res.json({
    success: true,
    jobId: started.jobId,
    status: 'uploading',
    fileName: processedName,
    audioDurationSeconds: seconds,
  });

  // Background work: upload to Mirelo, submit job, attach Mirelo job ID, handle cached complete
  const internalJobId = started.jobId;
  const audioBuffer = processedBuffer;
  const fileName = processedName;
  const audioMimeType = processedMime;

  (async () => {
    try {
      const jobResult = await submitMireloJob(
        audioBuffer,
        fileName,
        audioMimeType
      );

      await attachMireloJob(internalJobId, jobResult.jobId);

      // If jobResult.status === 'succeeded' (Mirelo returned a cached result)
      if (jobResult.status === 'succeeded') {
        const buffer = getMireloMidiBuffer(jobResult.jobId);
        const row = await getOwnedJob(userId, jobResult.jobId);
        if (buffer && row) {
          try {
            await completeJob(row, buffer);
          } catch (compErr: any) {
            console.error(`[Server:Background] Failed to complete cached Mirelo job ${jobResult.jobId}:`, compErr?.message);
          }
        }
      }
    } catch (err: any) {
      console.error(`[Server:BackgroundSubmitError] Failed to submit/attach Mirelo job for user ${userId} (job ${internalJobId}):`, err?.message);
      try {
        await failJob(internalJobId, userId, 'Something went wrong with your transcription. Your credits have been returned.');
      } catch (fErr: any) {
        console.error(`[Server:BackgroundFailJobError] failJob error for ${internalJobId}:`, fErr?.message);
      }
    }
  })();
});

// 3. Asynchronous Job Status Endpoint: Queries existing job, returns progress/status & cached completed result
app.get('/api/transcribe/status/:jobId', requireUser, async (req: Request, res: Response) => {
  const jobId = cleanJobId(req.params.jobId);
  const fileNameFallback = req.query.fileName as string | undefined;

  if (!jobId) {
    res.status(400).json({ success: false, error: 'Valid jobId parameter is required' });
    return;
  }

  const userId = res.locals.user.id;
  const job = await getOwnedJob(userId, jobId);
  if (!job) {
    res.status(404).json({ success: false, error: 'Transcription not found.' });
    return;
  }

  if (job.status === 'failed') {
    const isFriendly = job.error_message && 
      !job.error_message.includes('Mirelo') && 
      !job.error_message.includes('402') && 
      !job.error_message.includes('HTTP') &&
      !job.error_message.includes('credit_shortfall') &&
      !job.error_message.includes('insufficient_credits');
    const safeError = isFriendly 
      ? job.error_message 
      : "Something went wrong with your transcription. Your credits have been returned.";
    res.status(200).json({
      success: true,
      jobId,
      status: 'failed',
      progress: 0,
      message: '',
      data: null,
      midiDebug: null,
      error: safeError,
    });
    return;
  }

  // If the job is still uploading to Mirelo in the background or hasn't attached mirelo_job_id yet
  if (job.status === 'uploading' || job.status === 'created' || !job.mirelo_job_id) {
    res.status(200).json({
      success: true,
      jobId,
      status: 'uploading',
      progress: 15,
      message: 'Uploading audio to transcription engine...',
      data: null,
      midiDebug: null,
      error: null,
      audioDurationSeconds: job.audio_seconds || undefined,
    });
    return;
  }

  const mireloJobId = job.mirelo_job_id;

  try {
    const statusResult = await getMireloJobStatus(mireloJobId, fileNameFallback);

    if (statusResult.status === 'failed') {
      try {
        await failJob(job.id, userId, 'Something went wrong with your transcription. Your credits have been returned.');
      } catch (fErr: any) {
        console.error(`[Server:Status] failJob error for ${job.id}:`, fErr?.message);
      }
      res.json({
        success: true,
        jobId: statusResult.jobId || jobId,
        status: 'failed',
        progress: 0,
        message: statusResult.message || '',
        data: null,
        midiDebug: statusResult.midiDebug || null,
        error: "Something went wrong with your transcription. Your credits have been returned.",
      });
      return;
    }

    if (statusResult.status === 'succeeded' && job.status !== 'succeeded') {
      const buffer = getMireloMidiBuffer(mireloJobId);
      if (!buffer) {
        res.json({
          success: true,
          jobId: statusResult.jobId || jobId,
          status: 'processing',
          progress: 95,
          message: 'Finishing up...',
          data: null,
          midiDebug: statusResult.midiDebug || null,
          error: null,
        });
        return;
      }

      try {
        await completeJob(job, buffer);
      } catch (cErr: any) {
        console.error(`[Server:Status] completeJob error for ${job.id}:`, cErr?.message);
        res.json({
          success: true,
          jobId: statusResult.jobId || jobId,
          status: 'processing',
          progress: 95,
          message: 'Saving your MIDI...',
          data: null,
          midiDebug: statusResult.midiDebug || null,
          error: null,
        });
        return;
      }

      const updatedJob = await getOwnedJob(userId, jobId);
      if (updatedJob?.status === 'failed') {
        res.json({
          success: true,
          jobId: statusResult.jobId || jobId,
          status: 'failed',
          progress: 0,
          message: '',
          data: null,
          midiDebug: statusResult.midiDebug || null,
          error: "Something went wrong with your transcription. Your credits have been returned.",
        });
        return;
      }

      if (updatedJob?.status === 'succeeded') {
        res.json({
          success: true,
          jobId: statusResult.jobId || jobId,
          status: 'succeeded',
          progress: 100,
          message: statusResult.message || '',
          data: statusResult.data || null,
          midiDebug: statusResult.midiDebug || null,
          error: null,
        });
        return;
      }
    }

    res.json({
      success: true,
      jobId: statusResult.jobId || jobId,
      status: statusResult.status,
      progress: statusResult.progress ?? (statusResult.status === 'succeeded' ? 100 : 50),
      message: statusResult.message || '',
      data: statusResult.data || null,
      midiDebug: statusResult.midiDebug || null,
      error: statusResult.error || null,
      audioDurationSeconds: job.audio_seconds || undefined,
    });
  } catch (err: any) {
    console.error(`[Server:StatusError] ${jobId}:`, err?.message);
    res.status(500).json({
      success: false,
      jobId,
      status: 'failed',
      error: "Something went wrong with your transcription. Your credits have been returned.",
    });
  }
});

// 3a. Cancel Transcription Endpoint: Immediately cancels a running job and refunds reserved credits
app.post('/api/transcribe/cancel/:jobId', requireUser, async (req: Request, res: Response) => {
  const jobId = cleanJobId(req.params.jobId);
  if (!jobId) {
    res.status(400).json({ success: false, error: 'Valid jobId parameter is required' });
    return;
  }

  const userId = res.locals.user.id;
  const job = await getOwnedJob(userId, jobId);
  if (!job) {
    res.status(404).json({ success: false, error: 'Transcription not found.' });
    return;
  }

  try {
    await failJob(job.id, userId, 'Transcription cancelled by user.');
    res.json({
      success: true,
      jobId: job.id,
      message: 'Transcription cancelled. Your credits have been returned.',
    });
  } catch (err: any) {
    console.error(`[Server:CancelError] Failed to cancel job ${job.id}:`, err?.message);
    res.status(500).json({
      success: false,
      error: 'Failed to cancel transcription.',
    });
  }
});

// 3b. Serve Raw Binary .MID File Endpoint for exact MIDI player feeding & direct downloading
app.get('/api/transcribe/midi-file/:jobId', requireUser, async (req: Request, res: Response) => {
  const jobId = cleanJobId(req.params.jobId);
  if (!jobId) {
    res.status(400).json({ success: false, error: 'Valid jobId parameter is required' });
    return;
  }

  const userId = res.locals.user.id;
  const job = await getOwnedJob(userId, jobId);
  if (!job || job.status !== 'succeeded') {
    res.status(404).json({ success: false, error: 'Transcription not found.' });
    return;
  }

  const mireloId = job.mirelo_job_id || jobId;
  let buffer = getMireloMidiBuffer(jobId) || getMireloMidiBuffer(mireloId);

  if (!buffer) {
    try {
      await getMireloJobStatus(mireloId);
      buffer = getMireloMidiBuffer(mireloId) || getMireloMidiBuffer(jobId);
    } catch (_) {}
  }

  if (!buffer) {
    res.status(404).json({
      success: false,
      error: `MIDI file for job "${jobId}" is not ready or could not be found.`,
    });
    return;
  }

  const isMThd = buffer.length >= 4 && buffer[0] === 0x4D && buffer[1] === 0x54 && buffer[2] === 0x68 && buffer[3] === 0x64;
  if (!isMThd) {
    res.status(400).json({
      success: false,
      error: 'Downloaded artifact is not valid binary MIDI data (header mismatch).',
      httpStatus: 200,
      contentType: 'non-midi',
      contentLength: buffer.length,
      first16BytesHex: buffer.subarray(0, Math.min(16, buffer.length)).toString('hex'),
      first100CharsText: buffer.toString('utf-8', 0, Math.min(100, buffer.length)),
    });
    return;
  }

  res.setHeader('Content-Type', 'audio/midi');
  res.setHeader('Content-Disposition', `attachment; filename="mirelo-test.mid"`);
  res.setHeader('Content-Length', buffer.length);
  res.send(buffer);
});

// 3b2. Dedicated Binary MIDI Download Endpoint
app.get('/api/transcribe/download-midi', requireUser, async (req: Request, res: Response) => {
  const jobId = cleanJobId(req.query.jobId as string);

  if (!jobId) {
    res.status(400).json({ success: false, error: 'jobId query parameter is required' });
    return;
  }

  const userId = res.locals.user.id;
  const job = await getOwnedJob(userId, jobId);
  if (!job || job.status !== 'succeeded') {
    res.status(404).json({ success: false, error: 'Transcription not found.' });
    return;
  }

  const mireloId = job.mirelo_job_id || jobId;
  let buffer = getMireloMidiBuffer(jobId) || getMireloMidiBuffer(mireloId);

  if (!buffer) {
    try {
      await getMireloJobStatus(mireloId);
      buffer = getMireloMidiBuffer(mireloId) || getMireloMidiBuffer(jobId);
    } catch (_) {}
  }

  if (!buffer) {
    res.status(404).json({
      success: false,
      error: `MIDI file for job "${jobId}" is not ready or could not be found.`,
    });
    return;
  }

  const isMThd = buffer.length >= 4 && buffer[0] === 0x4D && buffer[1] === 0x54 && buffer[2] === 0x68 && buffer[3] === 0x64;
  if (!isMThd) {
    res.status(400).json({
      success: false,
      error: 'Downloaded artifact does not begin with expected MThd signature.',
      httpStatus: 200,
      contentType: 'non-midi',
      contentLength: buffer.length,
      first16BytesHex: buffer.subarray(0, Math.min(16, buffer.length)).toString('hex'),
      first100CharsText: buffer.toString('utf-8', 0, Math.min(100, buffer.length)),
    });
    return;
  }

  res.setHeader('Content-Type', 'audio/midi');
  res.setHeader('Content-Disposition', 'attachment; filename="mirelo-test.mid"');
  res.setHeader('Content-Length', buffer.length);
  res.send(buffer);
});

// 3c. Raw Mirelo Response Inspection Endpoint
app.get('/api/transcribe/raw-response/:jobId', (req: Request, res: Response) => {
  if (process.env.ENABLE_DEBUG_ROUTES !== 'true') {
    res.status(404).json({ success: false, error: 'Not found' });
    return;
  }
  const jobId = cleanJobId(req.params.jobId);
  const rawData = getMireloRawResponse(jobId);

  if (!rawData) {
    res.status(404).json({ success: false, error: `Raw response for job ${jobId} not found.` });
    return;
  }

  res.json({ success: true, jobId, raw: rawData });
});

// 3d. Mirelo MIDI Debug Diagnostics Endpoint
app.get('/api/transcribe/debug/:jobId', (req: Request, res: Response) => {
  if (process.env.ENABLE_DEBUG_ROUTES !== 'true') {
    res.status(404).json({ success: false, error: 'Not found' });
    return;
  }
  const { jobId } = req.params;
  const debug = getMireloMidiDebug(jobId);

  if (!debug) {
    res.status(404).json({ success: false, error: `Debug info for job ${jobId} not found.` });
    return;
  }

  res.json({ success: true, debug });
});

// 4. Backward-compatible /api/transcribe endpoint
app.post('/api/transcribe', requireUser, upload.single('audio'), async (_req: Request, res: Response) => {
  res.status(410).json({
    success: false,
    error: 'This endpoint is no longer available.',
  });
});

// 3. Development / Testing Sample Endpoint
// Allows instant end-to-end testing of falling notes, chord display, and track selector
app.post('/api/transcribe/sample', requireUser, (_req: Request, res: Response) => {
  console.log('[Server] Generating sample multi-track piano arpeggio with chords...');

  const sampleNotes = [
    // Chord 1: C Major (0.0s - 2.0s)
    { note: 48, time: 100, duration: 1800, velocity: 85, trackName: 'Acoustic Piano', instrument: 'Piano' }, // C3
    { note: 60, time: 200, duration: 1600, velocity: 80, trackName: 'Acoustic Piano', instrument: 'Piano' }, // C4
    { note: 64, time: 500, duration: 1300, velocity: 78, trackName: 'Acoustic Piano', instrument: 'Piano' }, // E4
    { note: 67, time: 800, duration: 1000, velocity: 82, trackName: 'Acoustic Piano', instrument: 'Piano' }, // G4
    { note: 72, time: 1100, duration: 800, velocity: 88, trackName: 'Acoustic Piano', instrument: 'Piano' }, // C5
    { note: 36, time: 100, duration: 1800, velocity: 90, trackName: 'Acoustic Bass', instrument: 'Bass' },   // C2 Bass

    // Chord 2: A Minor (2.0s - 4.0s)
    { note: 45, time: 2100, duration: 1800, velocity: 85, trackName: 'Acoustic Piano', instrument: 'Piano' }, // A2
    { note: 57, time: 2200, duration: 1600, velocity: 80, trackName: 'Acoustic Piano', instrument: 'Piano' }, // A3
    { note: 60, time: 2500, duration: 1300, velocity: 76, trackName: 'Acoustic Piano', instrument: 'Piano' }, // C4
    { note: 64, time: 2800, duration: 1000, velocity: 80, trackName: 'Acoustic Piano', instrument: 'Piano' }, // E4
    { note: 69, time: 3100, duration: 800, velocity: 85, trackName: 'Acoustic Piano', instrument: 'Piano' }, // A4
    { note: 33, time: 2100, duration: 1800, velocity: 90, trackName: 'Acoustic Bass', instrument: 'Bass' },   // A1 Bass

    // Chord 3: F Major (4.0s - 6.0s)
    { note: 41, time: 4100, duration: 1800, velocity: 85, trackName: 'Acoustic Piano', instrument: 'Piano' }, // F2
    { note: 53, time: 4200, duration: 1600, velocity: 82, trackName: 'Acoustic Piano', instrument: 'Piano' }, // F3
    { note: 57, time: 4500, duration: 1300, velocity: 78, trackName: 'Acoustic Piano', instrument: 'Piano' }, // A3
    { note: 60, time: 4800, duration: 1000, velocity: 80, trackName: 'Acoustic Piano', instrument: 'Piano' }, // C4
    { note: 65, time: 5100, duration: 800, velocity: 86, trackName: 'Acoustic Piano', instrument: 'Piano' }, // F4
    { note: 29, time: 4100, duration: 1800, velocity: 90, trackName: 'Acoustic Bass', instrument: 'Bass' },   // F1 Bass

    // Chord 4: G Major (6.0s - 8.0s)
    { note: 43, time: 6100, duration: 1800, velocity: 88, trackName: 'Acoustic Piano', instrument: 'Piano' }, // G2
    { note: 55, time: 6200, duration: 1600, velocity: 84, trackName: 'Acoustic Piano', instrument: 'Piano' }, // G3
    { note: 59, time: 6500, duration: 1300, velocity: 80, trackName: 'Acoustic Piano', instrument: 'Piano' }, // B3
    { note: 62, time: 6800, duration: 1000, velocity: 82, trackName: 'Acoustic Piano', instrument: 'Piano' }, // D4
    { note: 67, time: 7100, duration: 800, velocity: 90, trackName: 'Acoustic Piano', instrument: 'Piano' }, // G4
    { note: 31, time: 6100, duration: 1800, velocity: 92, trackName: 'Acoustic Bass', instrument: 'Bass' },   // G1 Bass
  ];

  const pianoNotes = sampleNotes.filter(n => n.instrument === 'Piano');
  const bassNotes = sampleNotes.filter(n => n.instrument === 'Bass');

  const sampleResult: NormalizedTranscription = {
    id: `sample-mirelo-${Date.now()}`,
    source: 'sample',
    title: 'Mirelo Sample Arpeggio (Piano & Bass)',
    durationMs: 8500,
    key: 'C Major',
    tempo: 120,
    timeSignature: '4/4',
    instruments: ['Acoustic Piano', 'Acoustic Bass'],
    tracks: [
      {
        id: 'track-piano',
        name: 'Acoustic Piano',
        instrument: 'Piano',
        isPercussion: false,
        notes: pianoNotes,
      },
      {
        id: 'track-bass',
        name: 'Acoustic Bass',
        instrument: 'Bass',
        isPercussion: false,
        notes: bassNotes,
      }
    ],
    notes: sampleNotes,
    chords: [
      { chord: 'C Major', time: 100, duration: 1900 },
      { chord: 'A Minor', time: 2100, duration: 1900 },
      { chord: 'F Major', time: 4100, duration: 1900 },
      { chord: 'G Major', time: 6100, duration: 2000 },
    ],
    transcriptionTimeMs: 420,
    metadata: {
      model: 'Mirelo Audio-to-MIDI Pro (Test Mode)',
      notesCount: sampleNotes.length,
      chordsCount: 4,
    }
  };

  res.json({
    success: true,
    data: sampleResult,
  });
});

// Explicit 404 JSON handler for /api/* to ensure API calls never fall through to HTML SPA router
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: 'API endpoint not found',
  });
});

// Vite middleware for Dev vs Static for Production
async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const isHmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: isHmrDisabled ? false : undefined,
      },
      appType: 'spa',
    });
    if (isHmrDisabled) {
      app.get('/@vite/client', async (_req: Request, res: Response, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (transformed?.code) {
            let code = transformed.code;
            code = code
              .replace(
                /createConnection:\s*\(\)\s*=>\s*new WebSocket\([^)]+\)/g,
                'createConnection: () => { const d = new EventTarget(); d.readyState = 1; d.OPEN = 1; d.send = () => {}; d.close = () => {}; return d; }'
              )
              .replace(
                /new WebSocket\([^)]+\)/g,
                '(() => { const d = new EventTarget(); d.readyState = 1; d.OPEN = 1; d.send = () => {}; d.close = () => {}; return d; })()'
              )
              .replace(
                /reject\(\/\* @__PURE__ \*\/ new Error\("WebSocket closed without opened\."\)\);/g,
                'resolve();'
              );
            res.setHeader('Content-Type', 'application/javascript');
            return res.send(code);
          }
          next();
        } catch (e) {
          next(e);
        }
      });
    }

    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server running on ${port}`);
    console.log('ffmpeg binary found:', Boolean(ffmpegPath && fs.existsSync(ffmpegPath as string)));

    // Initial sweep for stale jobs
    (async () => {
      try {
        await sweepStaleJobs();
      } catch (err: any) {
        console.error('[Server:Sweep] Initial sweep error:', err?.message);
      }
    })();

    // Sweep every 10 minutes
    const sweepInterval = setInterval(async () => {
      try {
        await sweepStaleJobs();
      } catch (err: any) {
        console.error('[Server:Sweep] Recurring sweep error:', err?.message);
      }
    }, 10 * 60 * 1000);

    if (typeof sweepInterval.unref === 'function') {
      sweepInterval.unref();
    }
  });
}

startServer().catch((err) => {
  console.error('[AuraMIDI] Failed to start server:', err);
});
