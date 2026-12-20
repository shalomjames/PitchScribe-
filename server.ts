import 'dotenv/config';
import express, { Request, Response } from 'express';
import compression from 'compression';
import cors, { CorsOptions } from 'cors';
import crypto from 'crypto';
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
import {
  submitDettatoJob,
  getDettatoJobStatus,
  getDettatoMidiBuffer,
  getDettatoConfig,
  isDettatoJobId,
} from './server/dettatoService.js';
import { NormalizedTranscription } from './src/types/transcription.js';
import { requireUser, getSupabaseAdmin } from './server/auth.js';
import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  getAudioSeconds,
  costForSeconds,
  startJob,
  attachMireloJob,
  failJob,
  completeJob,
  getOwnedJob,
  sweepStaleJobs,
  getTrialStatus,
  sendTrialReminders,
  getUserClipLimit,
  formatLimitDuration,
  rehostAndPersistSheetMusicAssets,
  resolveStoredSheetMusicSignedUrl,
  downloadStoredSheetMusicBuffer,
  deleteStoredSheetMusicAssets,
  parseSupabaseStorageRef,
} from './server/jobs.js';
import { extractAudioWithFfmpeg, isVideoMedia } from './server/audioExtractor.js';
import { handleWhopWebhook } from './server/whopWebhook.js';
import {
  sendWelcomeEmail,
  sendCheckinEmail,
  isExcludedEmail,
  isValidEmail,
  normalizeEmail,
} from './server/emailService.js';

function getR2Client(): S3Client | null {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!accountId || !accessKeyId || !secretAccessKey) {
    console.error('[Server:R2] Missing R2 credentials');
    return null;
  }
  return new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });
}

type TranscriptionProvider = 'mirelo' | 'dettato';

function getDefaultTranscriptionProvider(): TranscriptionProvider {
  return process.env.TRANSCRIPTION_PROVIDER?.trim().toLowerCase() === 'dettato' ? 'dettato' : 'mirelo';
}

/**
 * Provider selection: per-request `x-transcription-provider` header is honoured
 * ONLY when ALLOW_PROVIDER_OVERRIDE=true (staging testing). Otherwise the
 * server-side TRANSCRIPTION_PROVIDER env decides (default: mirelo, so
 * production behaviour is unchanged when this code ships).
 */
function resolveTranscriptionProvider(req: Request): TranscriptionProvider {
  if (process.env.ALLOW_PROVIDER_OVERRIDE === 'true') {
    const header = String(req.headers['x-transcription-provider'] || '').trim().toLowerCase();
    if (header === 'dettato' || header === 'mirelo') return header;
  }
  return getDefaultTranscriptionProvider();
}

function getProviderMidiBuffer(jobId: string, providerJobId: string): Buffer | null {
  if (isDettatoJobId(providerJobId) || isDettatoJobId(jobId)) {
    return getDettatoMidiBuffer(providerJobId) || getDettatoMidiBuffer(jobId);
  }
  return getMireloMidiBuffer(jobId) || getMireloMidiBuffer(providerJobId);
}

async function refreshProviderJob(providerJobId: string): Promise<void> {
  if (isDettatoJobId(providerJobId)) {
    await getDettatoJobStatus(providerJobId);
  } else {
    await getMireloJobStatus(providerJobId);
  }
}

async function persistAndRehostSheetMusicAssets(
  userId: string,
  jobId: string,
  pdfUrl?: string | null,
  musicXmlUrl?: string | null
): Promise<{ sheetMusicPdfRef: string | null; musicXmlRef: string | null }> {
  if (!pdfUrl && !musicXmlUrl) {
    return { sheetMusicPdfRef: null, musicXmlRef: null };
  }
  try {
    return await rehostAndPersistSheetMusicAssets({
      userId,
      jobId,
      mireloPdfUrl: pdfUrl,
      mireloMusicXmlUrl: musicXmlUrl,
    });
  } catch (err: any) {
    console.warn(`[Server:Songs] Exception rehosting sheet music assets for job ${jobId}:`, err?.message);
    return { sheetMusicPdfRef: null, musicXmlRef: null };
  }
}

async function resolveSongSheetMusicUrls(songRow: any): Promise<{
  sheetMusicPdfUrl: string | null;
  musicXmlUrl: string | null;
}> {
  if (!songRow) return { sheetMusicPdfUrl: null, musicXmlUrl: null };
  const sheetMusicPdfUrl = await resolveStoredSheetMusicSignedUrl(songRow.sheet_music_pdf_url);
  let musicXmlUrl: string | null = null;
  if (songRow.music_xml_url) {
    if (parseSupabaseStorageRef(songRow.music_xml_url)) {
      musicXmlUrl = `/api/songs/${encodeURIComponent(songRow.id)}/musicxml`;
    } else if (
      typeof songRow.music_xml_url === 'string' &&
      (songRow.music_xml_url.startsWith('http://') || songRow.music_xml_url.startsWith('https://'))
    ) {
      musicXmlUrl = songRow.music_xml_url;
    }
  }
  return { sheetMusicPdfUrl, musicXmlUrl };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getServerPort(): number {
  const portArgIndex = process.argv.indexOf('--port');
  if (portArgIndex !== -1 && process.argv[portArgIndex + 1]) {
    const p = parseInt(process.argv[portArgIndex + 1], 10);
    if (!isNaN(p) && p > 0) return p;
  }
  if (process.env.PORT && process.env.PORT !== '8080') {
    const p = parseInt(process.env.PORT, 10);
    if (!isNaN(p) && p > 0) return p;
  }
  return 3000;
}

const PORT = getServerPort();
const app = express();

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
  allowedHeaders: ['Content-Type', 'Authorization', 'x-admin-secret', 'x-transcription-provider'],
};

// Enable gzip compression for JS, WASM, CSS, JSON responses
app.use(compression({ threshold: 1024 }));

// Mount CORS middleware at the very top of the middleware chain
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Body parsers (capture raw body for Whop webhook signature verification)
app.use(express.json({
  limit: '60mb',
  verify: (req: Request, _res: Response, buf: Buffer) => {
    if (req.url && req.url.includes('whop')) {
      (req as any).rawBody = buf.toString('utf8');
    }
  },
}));
app.use(express.urlencoded({ extended: true, limit: '60mb' }));

// Multer disk storage for audio/video uploads (hard limit of 100MB for all file uploads)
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
  limits: { fileSize: 100 * 1024 * 1024 },
});

// Middleware for handling file upload and catching Multer errors gracefully
const handleAudioUpload = (req: Request, res: Response, next: express.NextFunction) => {
  upload.single('audio')(req, res, (err: any) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          success: false,
          code: 'file_too_large',
          error: 'This file is too large. Maximum file size is 100MB.',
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
  const defaultProvider = getDefaultTranscriptionProvider();
  const allowProviderOverride = process.env.ALLOW_PROVIDER_OVERRIDE === 'true';
  if (defaultProvider === 'dettato') {
    const dettatoConfig = getDettatoConfig();
    res.json({
      hasApiKey: dettatoConfig.hasCredentials,
      provider: 'Dettato (Modal)',
      baseUrl: dettatoConfig.endpointUrl,
      model: 'Dettato',
      defaultProvider,
      allowProviderOverride,
    });
    return;
  }
  const config = getMireloConfig();
  res.json({
    hasApiKey: Boolean(config.apiKey && config.apiKey.length > 5),
    provider: 'Mirelo Audio-to-MIDI Pro',
    baseUrl: config.baseUrl,
    model: 'Audio-to-MIDI Pro',
    defaultProvider,
    allowProviderOverride,
  });
});

const WELCOME_EMAIL_MAX_ACCOUNT_AGE_MS = 24 * 60 * 60 * 1000;
const welcomeEmailAttemptedUserIds = new Set<string>();

async function maybeSendWelcomeEmailForUser(user: any): Promise<void> {
  try {
    const userId = user?.id;
    const email = typeof user?.email === 'string' ? user.email.trim() : '';
    if (!userId || !email) return;

    if (user.user_metadata?.welcome_email_sent === true) return;
    if (welcomeEmailAttemptedUserIds.has(userId)) return;

    // Only treat recently created accounts as new signups so existing users never receive a welcome email unexpectedly
    const createdAtMs = user.created_at ? Date.parse(user.created_at) : NaN;
    if (!Number.isFinite(createdAtMs) || Date.now() - createdAtMs > WELCOME_EMAIL_MAX_ACCOUNT_AGE_MS) {
      return;
    }

    if (welcomeEmailAttemptedUserIds.size > 10000) {
      welcomeEmailAttemptedUserIds.clear();
    }
    welcomeEmailAttemptedUserIds.add(userId);

    if (isExcludedEmail(email)) {
      return;
    }

    const result = await sendWelcomeEmail(email);

    if (result.sent || result.reason === 'excluded') {
      const supabase = getSupabaseAdmin();
      if (supabase) {
        try {
          await supabase.auth.admin.updateUserById(userId, {
            user_metadata: {
              ...(user.user_metadata || {}),
              welcome_email_sent: true,
              welcome_email_sent_at: new Date().toISOString(),
            },
          });
        } catch (metaErr: any) {
          console.warn('[Server:WelcomeEmail] Failed to persist welcome_email_sent metadata:', metaErr?.message);
        }
      }
    } else if (result.reason !== 'missing_api_key') {
      // Allow retry on transient Resend failure
      welcomeEmailAttemptedUserIds.delete(userId);
    }
  } catch (err: any) {
    console.warn('[Server:WelcomeEmail] Non-blocking welcome email error:', err?.message);
  }
}

// 1b. User Limits Endpoint (returns max clip length & tier)
app.get('/api/me/limits', requireUser, async (_req: Request, res: Response) => {
  const user = res.locals.user;
  const userId = user.id;

  // Trigger non-blocking welcome email for newly signed up users
  void maybeSendWelcomeEmailForUser(user).catch((err) => {
    console.warn('[Server:WelcomeEmail] Unhandled welcome email error:', err?.message);
  });

  try {
    const limits = await getUserClipLimit(userId);
    const trial = await getTrialStatus(userId).catch(() => null);
    res.json({
      success: true,
      maxClipSeconds: limits.maxClipSeconds,
      max_clip_seconds: limits.maxClipSeconds,
      tier: limits.tier,
      hasActivePlan: limits.hasActivePlan,
      has_active_plan: limits.hasActivePlan,
      trial: trial
        ? {
            active: trial.active,
            expired: trial.expired,
            endsAt: trial.endsAt,
            successes: trial.successes,
            remaining: trial.remaining,
          }
        : null,
    });
  } catch (err: any) {
    console.error('[Server:Limits] Error loading user limits:', err?.message);
    res.json({
      success: true,
      maxClipSeconds: 60,
      max_clip_seconds: 60,
      tier: 'free',
      hasActivePlan: false,
      has_active_plan: false,
    });
  }
});

// 1b-2. Whop Webhook Endpoints (receives membership.went_valid, payment.succeeded, etc.)
app.post('/api/webhooks/whop', handleWhopWebhook);
app.post('/api/webhook/whop', handleWhopWebhook);
app.post('/webhook/whop', handleWhopWebhook);
app.post('/api/whop/webhook', handleWhopWebhook);

// 1c. Direct Cloud Storage Signed URL Endpoint (Cloudflare R2)
app.get('/api/upload/signed-url', requireUser, async (req: Request, res: Response) => {
  const { filename, filetype, filesize } = req.query;

  if (!filename || typeof filename !== 'string' || !filetype || typeof filetype !== 'string') {
    res.status(400).json({ success: false, error: 'Missing required query parameters: filename and filetype.' });
    return;
  }

  if (filesize && Number(filesize) > 100 * 1024 * 1024) {
    res.status(413).json({
      success: false,
      code: 'file_too_large',
      error: 'This file is too large. Maximum file size is 100MB.',
    });
    return;
  }

  const r2 = getR2Client();
  if (!r2) {
    res.status(503).json({ success: false, error: 'Storage client unavailable.' });
    return;
  }

  const user = res.locals.user;
  const userId = user?.id || 'anonymous';
  const safeFilename = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `uploads/${userId}/${Date.now()}-${safeFilename}`;

  try {
    const command = new PutObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME || 'pitchscribe-uploads',
      Key: storagePath,
      ContentType: filetype,
    });

    const signedUrl = await getSignedUrl(r2, command, { expiresIn: 3600 });

    res.json({ success: true, signedUrl, storagePath });
  } catch (err: any) {
    console.error('[Server:Upload] Error generating R2 signed URL:', err);
    res.status(500).json({ success: false, error: err?.message || 'Failed to generate upload URL.' });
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
    if (req.file.size > 100 * 1024 * 1024) {
      try { await fs.promises.unlink(req.file.path); } catch (_) {}
      res.status(413).json({
        success: false,
        code: 'file_too_large',
        error: 'This file is too large. Maximum file size is 100MB.',
      });
      return;
    }
    tempFilePath = req.file.path;
    originalFilename = req.file.originalname || 'audio.wav';
    rawMimeType = req.file.mimetype || 'audio/wav';
  } else if (storagePath && typeof storagePath === 'string') {
    originalFilename = (typeof bodyFilename === 'string' && bodyFilename) ? bodyFilename : 'audio.wav';
    rawMimeType = typeof bodyMime === 'string' ? bodyMime : 'audio/wav';

    const r2 = getR2Client();
    if (!r2) {
      res.status(503).json({ success: false, error: 'Storage client unavailable.' });
      return;
    }

    try {
      const getCmd = new GetObjectCommand({
        Bucket: process.env.R2_BUCKET_NAME || 'pitchscribe-uploads',
        Key: storagePath,
      });
      const r2Response = await r2.send(getCmd);
      const chunks: Buffer[] = [];
      for await (const chunk of r2Response.Body as AsyncIterable<Uint8Array>) {
        chunks.push(Buffer.from(chunk));
      }
      const fileBuffer = Buffer.concat(chunks);
      if (fileBuffer.length > 100 * 1024 * 1024) {
        res.status(413).json({
          success: false,
          code: 'file_too_large',
          error: 'This file is too large. Maximum file size is 100MB.',
        });
        return;
      }
      const ext = path.extname(storagePath) || '.wav';
      tempFilePath = path.join(os.tmpdir(), `upload-${Date.now()}${ext}`);
      await fs.promises.writeFile(tempFilePath, fileBuffer);
    } catch (downloadErr: any) {
      console.error('[Server:Submit] Failed to download file from R2:', downloadErr?.message);
      res.status(500).json({ success: false, error: 'Failed to retrieve uploaded file from storage. Please try uploading again.' });
      return;
    }

    // Fire-and-forget: delete from R2 after download
    r2.send(new DeleteObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME || 'pitchscribe-uploads',
      Key: storagePath,
    })).catch(e => console.warn('[Server:Submit] Failed to delete R2 file after download:', e?.message));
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

  // Always normalize audio through ffmpeg: converts to mono MP3 192kbps.
  // Mirelo recommends compressed formats; this also prevents near-limit failures for large WAV files.
  try {
    const extracted = await extractAudioWithFfmpeg(tempFilePath, originalFilename, {
      trimStartSec,
      trimEndSec,
    });
    processedBuffer = extracted.buffer;
    processedName = extracted.filename;
    processedMime = extracted.mimetype;
  } catch (extractErr: any) {
    try { await fs.promises.unlink(tempFilePath); } catch (_) {}
    console.error('[Server:Submit] ffmpeg normalization failed:', extractErr?.message);
    res.status(400).json({
      success: false,
      error: extractErr?.message || "We couldn't read the audio from this file. Try another file.",
    });
    return;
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
      const errorMsg = userLimits.tier === 'trial'
        ? 'Trial transcriptions are limited to 60 seconds per song. Trim your audio to continue.'
        : !userLimits.hasActivePlan
          ? 'Free accounts are limited to 1-minute uploads. Upgrade to transcribe longer tracks.'
          : `Your plan allows up to ${formattedLimit}. Trim your audio to continue.`;
      res.status(413).json({
        success: false,
        code: 'clip_too_long',
        maxClipSeconds: userLimits.maxClipSeconds,
        tier: userLimits.tier,
        hasActivePlan: userLimits.hasActivePlan,
        audioSeconds: seconds,
        error: errorMsg,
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

  // 3. Verify sufficient credits / trial allowance
  if (!started.ok) {
    if (started.reason === 'trial_exhausted') {
      res.status(402).json({
        success: false,
        code: 'trial_exhausted',
        error: "You've used all 7 of your free trial transcriptions. Upgrade to keep transcribing.",
      });
      return;
    }
    if (started.reason === 'trial_expired') {
      res.status(402).json({
        success: false,
        code: 'trial_expired',
        error: 'Your 3-day free trial has ended. Upgrade to keep transcribing.',
      });
      return;
    }
    res.status(402).json({
      success: false,
      code: "insufficient_credits",
      error: `This song needs ${costForSeconds(seconds)} credits and you don't have enough.`,
    });
    return;
  }

  // Generate unique song ID and persist original audio to Cloudflare R2
  const songId = crypto.randomUUID();
  const audioExt = (path.extname(processedName) || path.extname(originalFilename) || '.mp3').replace('.', '') || 'mp3';
  const objectKey = `users/${userId}/songs/${songId}/original.${audioExt}`;

  let r2KeyStored: string | null = null;
  const r2 = getR2Client();
  if (r2) {
    try {
      await r2.send(new PutObjectCommand({
        Bucket: process.env.R2_BUCKET_NAME || 'pitchscribe-uploads',
        Key: objectKey,
        Body: processedBuffer,
        ContentType: processedMime,
      }));
      r2KeyStored = objectKey;
    } catch (r2Err: any) {
      console.error(`[Server:R2] Failed to save original audio to R2:`, r2Err?.message);
    }
  } else {
    console.warn(`[Server:R2] R2 client unavailable (missing R2_ACCOUNT_ID/R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY). Song ${songId} saved without original audio.`);
  }

  // Create persistent song row in Supabase songs table
  const supabase = getSupabaseAdmin();
  const cleanTitle = originalFilename.replace(/\.[^/.]+$/, '').replace(/_/g, ' ');
  let persistedSongId: string | null = null;
  if (supabase) {
    try {
      const { error: songInsertErr } = await supabase.from('songs').insert({
        id: songId,
        user_id: userId,
        job_id: started.jobId,
        title: cleanTitle,
        original_audio_object_key: r2KeyStored,
        original_filename: originalFilename,
        duration_seconds: seconds,
        settings: {
          originalAudioVolume: 1.0,
          midiVolume: 0.3,
          syncEnabled: true,
          transpose: 0,
          tempoRatio: 1.0,
          mutedOriginal: false,
          mutedMidi: false,
        },
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      if (songInsertErr) {
        console.error(`[Server:Songs] Failed to insert songs row for song ${songId} (job ${started.jobId}):`, songInsertErr.message, songInsertErr.details || '', songInsertErr.hint || '');
      } else {
        persistedSongId = songId;
      }
    } catch (songDbErr: any) {
      console.error(`[Server:Songs] Exception inserting songs row:`, songDbErr?.message);
    }
  }

  // Respond to client immediately with internal job id, song id, and status 'uploading'
  res.json({
    success: true,
    jobId: started.jobId,
    songId: persistedSongId,
    hasOriginalAudio: Boolean(r2KeyStored),
    status: 'uploading',
    fileName: processedName,
    audioDurationSeconds: seconds,
  });

  // Background work: submit to the selected transcription provider, attach its job ID, handle cached complete
  const internalJobId = started.jobId;
  const audioBuffer = processedBuffer;
  const fileName = processedName;
  const audioMimeType = processedMime;
  const transcriptionProvider = resolveTranscriptionProvider(req);

  (async () => {
    try {
      const jobResult = transcriptionProvider === 'dettato'
        ? await submitDettatoJob(audioBuffer, fileName, audioMimeType)
        : await submitMireloJob(audioBuffer, fileName, audioMimeType);

      // Provider job ID is stored in the existing mirelo_job_id column (no schema change);
      // Dettato ids carry the `dettato_` prefix so later polling can route by provider.
      await attachMireloJob(internalJobId, jobResult.jobId);

      // If jobResult.status === 'succeeded' (provider returned a cached/immediate result)
      if (jobResult.status === 'succeeded') {
        const buffer = transcriptionProvider === 'dettato'
          ? getDettatoMidiBuffer(jobResult.jobId)
          : getMireloMidiBuffer(jobResult.jobId);
        const row = await getOwnedJob(userId, jobResult.jobId);
        if (buffer && row) {
          try {
            await completeJob(row, buffer);
            await persistAndRehostSheetMusicAssets(
              userId,
              row.id,
              jobResult.data?.sheetMusicPdfUrl,
              jobResult.data?.musicXmlUrl
            );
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
    const statusResult = isDettatoJobId(mireloJobId)
      ? await getDettatoJobStatus(mireloJobId)
      : await getMireloJobStatus(mireloJobId, fileNameFallback);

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
      const buffer = getProviderMidiBuffer(jobId, mireloJobId);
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
        const pdfUrl = statusResult.data?.sheetMusicPdfUrl || null;
        const xmlUrl = statusResult.data?.musicXmlUrl || null;
        await persistAndRehostSheetMusicAssets(userId, job.id, pdfUrl, xmlUrl);

        let linkedSongId: string | null = null;
        let hasOriginalAudio = false;
        let storedPdfUrl: string | null = null;
        let storedMusicXmlUrl: string | null = null;
        const sb = getSupabaseAdmin();
        if (sb) {
          try {
            const { data: songRow } = await sb
              .from('songs')
              .select('*')
              .eq('job_id', job.id)
              .eq('user_id', userId)
              .maybeSingle();
            if (songRow) {
              linkedSongId = songRow.id;
              hasOriginalAudio = Boolean(songRow.original_audio_object_key);
              const resolved = await resolveSongSheetMusicUrls(songRow);
              storedPdfUrl = resolved.sheetMusicPdfUrl;
              storedMusicXmlUrl = resolved.musicXmlUrl;
            }
          } catch (_) {}
        }

        const responseData = statusResult.data
          ? {
              ...statusResult.data,
              ...(storedPdfUrl ? { sheetMusicPdfUrl: storedPdfUrl } : {}),
              ...(storedMusicXmlUrl ? { musicXmlUrl: storedMusicXmlUrl } : {}),
            }
          : null;

        res.json({
          success: true,
          jobId: statusResult.jobId || jobId,
          songId: linkedSongId,
          hasOriginalAudio,
          sheetMusicPdfUrl: storedPdfUrl,
          musicXmlUrl: storedMusicXmlUrl,
          status: 'succeeded',
          progress: 100,
          message: statusResult.message || '',
          data: responseData,
          midiDebug: statusResult.midiDebug || null,
          debugInfo: statusResult.debugInfo || (statusResult.data as any)?.debugInfo || null,
          error: null,
        });
        return;
      }
    }

    let linkedSongId: string | null = null;
    let hasOriginalAudio = false;
    let storedPdfUrl: string | null = null;
    let storedMusicXmlUrl: string | null = null;
    if (statusResult.status === 'succeeded') {
      const pdfUrl = statusResult.data?.sheetMusicPdfUrl || null;
      const xmlUrl = statusResult.data?.musicXmlUrl || null;
      if (pdfUrl || xmlUrl) {
        await persistAndRehostSheetMusicAssets(userId, job.id, pdfUrl, xmlUrl);
      }
      const sb = getSupabaseAdmin();
      if (sb) {
        try {
          const { data: songRow } = await sb
            .from('songs')
            .select('*')
            .eq('job_id', job.id)
            .eq('user_id', userId)
            .maybeSingle();
          if (songRow) {
            linkedSongId = songRow.id;
            hasOriginalAudio = Boolean(songRow.original_audio_object_key);
            const resolved = await resolveSongSheetMusicUrls(songRow);
            storedPdfUrl = resolved.sheetMusicPdfUrl;
            storedMusicXmlUrl = resolved.musicXmlUrl;
          }
        } catch (_) {}
      }
    }

    const responseData = statusResult.data
      ? {
          ...statusResult.data,
          ...(storedPdfUrl ? { sheetMusicPdfUrl: storedPdfUrl } : {}),
          ...(storedMusicXmlUrl ? { musicXmlUrl: storedMusicXmlUrl } : {}),
        }
      : null;

    res.json({
      success: true,
      jobId: statusResult.jobId || jobId,
      ...(linkedSongId ? { songId: linkedSongId, hasOriginalAudio } : {}),
      ...(storedPdfUrl ? { sheetMusicPdfUrl: storedPdfUrl } : {}),
      ...(storedMusicXmlUrl ? { musicXmlUrl: storedMusicXmlUrl } : {}),
      status: statusResult.status,
      progress: statusResult.progress ?? (statusResult.status === 'succeeded' ? 100 : 50),
      message: statusResult.message || '',
      data: responseData,
      midiDebug: statusResult.midiDebug || null,
      debugInfo: statusResult.debugInfo || (statusResult.data as any)?.debugInfo || null,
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
  let buffer = getProviderMidiBuffer(jobId, mireloId);

  if (!buffer) {
    try {
      await refreshProviderJob(mireloId);
      buffer = getProviderMidiBuffer(jobId, mireloId);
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
  res.setHeader('Content-Disposition', `attachment; filename="${isDettatoJobId(mireloId) ? 'dettato-transcription.mid' : 'mirelo-test.mid'}"`);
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
  let buffer = getProviderMidiBuffer(jobId, mireloId);

  if (!buffer) {
    try {
      await refreshProviderJob(mireloId);
      buffer = getProviderMidiBuffer(jobId, mireloId);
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
  res.setHeader('Content-Disposition', 'attachment; filename="' + (isDettatoJobId(mireloId) ? 'dettato-transcription.mid' : 'mirelo-test.mid') + '"');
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

// ==========================================
// PERSISTENT SONGS & AUDIO STORAGE ENDPOINTS
// ==========================================

// 5a. List user's persistent songs
app.get('/api/songs', requireUser, async (_req: Request, res: Response) => {
  const userId = res.locals.user.id;
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    res.status(503).json({ success: false, error: 'Database service unavailable' });
    return;
  }

  try {
    const { data: songsData, error: songsErr } = await supabase
      .from('songs')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (songsErr) {
      console.error('[Server:Songs] Error fetching songs:', songsErr.message);
      res.status(500).json({ success: false, error: "We couldn't load your songs." });
      return;
    }

    const songsList = songsData || [];
    const jobIds = songsList.map((s: any) => s.job_id).filter(Boolean);
    const midiByJob = new Map<string, any>();

    if (jobIds.length > 0) {
      const { data: midiData } = await supabase
        .from('midi_files')
        .select('job_id, storage_path, size_bytes, note_count')
        .in('job_id', jobIds);
      (midiData || []).forEach((m: any) => midiByJob.set(m.job_id, m));
    }

    const songs = await Promise.all(
      songsList.map(async (s: any) => {
        const midi = midiByJob.get(s.job_id);
        const resolved = await resolveSongSheetMusicUrls(s);
        return {
          id: s.id,
          jobId: s.job_id,
          title: s.title,
          durationSeconds: Number(s.duration_seconds) || 0,
          originalFilename: s.original_filename,
          hasOriginalAudio: Boolean(s.original_audio_object_key),
          sheetMusicPdfUrl: resolved.sheetMusicPdfUrl,
          musicXmlUrl: resolved.musicXmlUrl,
          hasMidi: Boolean(midi),
          noteCount: midi?.note_count || null,
          midiStoragePath: midi?.storage_path || null,
          settings: s.settings || {},
          createdAt: s.created_at,
          updatedAt: s.updated_at,
        };
      })
    );

    res.json({ success: true, songs });
  } catch (err: any) {
    console.error('[Server:Songs] Exception fetching songs:', err?.message);
    res.status(500).json({ success: false, error: "We couldn't load your songs." });
  }
});

// 5b. Get single song metadata
app.get('/api/songs/:id', requireUser, async (req: Request, res: Response) => {
  const userId = res.locals.user.id;
  const songId = req.params.id;
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    res.status(503).json({ success: false, error: 'Database service unavailable' });
    return;
  }

  try {
    const { data: song, error } = await supabase
      .from('songs')
      .select('*')
      .eq('id', songId)
      .maybeSingle();

    if (error || !song) {
      res.status(404).json({ success: false, error: 'Song not found.' });
      return;
    }

    if (song.user_id !== userId) {
      res.status(403).json({ success: false, error: 'Access denied.' });
      return;
    }

    let midi = null;
    if (song.job_id) {
      const { data: midiData } = await supabase
        .from('midi_files')
        .select('*')
        .eq('job_id', song.job_id)
        .maybeSingle();
      midi = midiData;
    }

    const resolved = await resolveSongSheetMusicUrls(song);

    res.json({
      success: true,
      song: {
        id: song.id,
        jobId: song.job_id,
        title: song.title,
        durationSeconds: Number(song.duration_seconds) || 0,
        originalFilename: song.original_filename,
        hasOriginalAudio: Boolean(song.original_audio_object_key),
        sheetMusicPdfUrl: resolved.sheetMusicPdfUrl,
        musicXmlUrl: resolved.musicXmlUrl,
        settings: song.settings || {},
        createdAt: song.created_at,
        updatedAt: song.updated_at,
        midi,
      }
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Error fetching song.' });
  }
});

// 5c. Get fresh presigned URL for song's original audio from Cloudflare R2 (max 60 min expiry)
app.get('/api/songs/:id/audio-url', requireUser, async (req: Request, res: Response) => {
  const userId = res.locals.user.id;
  const songId = req.params.id;
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    res.status(503).json({ success: false, error: 'Database service unavailable' });
    return;
  }

  try {
    const { data: song, error } = await supabase
      .from('songs')
      .select('user_id, original_audio_object_key, original_filename')
      .eq('id', songId)
      .maybeSingle();

    if (error || !song) {
      res.status(404).json({ success: false, error: 'Song not found.' });
      return;
    }

    if (song.user_id !== userId) {
      res.status(403).json({ success: false, error: 'Access denied.' });
      return;
    }

    if (!song.original_audio_object_key) {
      res.status(404).json({ success: false, error: 'No original audio recording found for this song.' });
      return;
    }

    const r2 = getR2Client();
    if (!r2) {
      res.status(503).json({ success: false, error: 'Cloudflare R2 storage service unavailable.' });
      return;
    }

    const command = new GetObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME || 'pitchscribe-uploads',
      Key: song.original_audio_object_key,
    });

    // 3600 seconds = 60 minutes expiry maximum
    const audioUrl = await getSignedUrl(r2, command, { expiresIn: 3600 });

    res.json({
      success: true,
      audioUrl,
      expiresIn: 3600,
      objectKey: song.original_audio_object_key,
      filename: song.original_filename,
    });
  } catch (err: any) {
    console.error('[Server:AudioUrl] Error generating audio URL:', err?.message);
    res.status(500).json({ success: false, error: 'Failed to generate audio playback URL.' });
  }
});

// 5c-2. Serve re-hosted MusicXML binary from Supabase Storage for OSMD rendering
app.get('/api/songs/:id/musicxml', requireUser, async (req: Request, res: Response) => {
  const userId = res.locals.user.id;
  const songId = req.params.id;
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    res.status(503).json({ success: false, error: 'Database service unavailable' });
    return;
  }

  try {
    const { data: song, error } = await supabase
      .from('songs')
      .select('*')
      .eq('id', songId)
      .maybeSingle();

    if (error || !song) {
      res.status(404).json({ success: false, error: 'Song not found.' });
      return;
    }

    if (song.user_id !== userId) {
      res.status(403).json({ success: false, error: 'Access denied.' });
      return;
    }

    if (!song.music_xml_url || !parseSupabaseStorageRef(song.music_xml_url)) {
      res.status(404).json({ success: false, error: 'MusicXML score not found for this song.' });
      return;
    }

    const artifact = await downloadStoredSheetMusicBuffer(song.music_xml_url);
    if (!artifact) {
      res.status(404).json({ success: false, error: 'MusicXML file could not be retrieved from storage.' });
      return;
    }

    res.setHeader('Content-Type', artifact.contentType);
    res.setHeader('Content-Length', artifact.buffer.length);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(artifact.buffer);
  } catch (err: any) {
    console.error('[Server:MusicXML] Error serving MusicXML:', err?.message);
    res.status(500).json({ success: false, error: 'Failed to load MusicXML score.' });
  }
});

// 5d. Persist playback settings (volume, sync, transpose, tempo) in songs.settings JSONB
app.put('/api/songs/:id/settings', requireUser, async (req: Request, res: Response) => {
  const userId = res.locals.user.id;
  const songId = req.params.id;
  const { settings } = req.body || {};
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    res.status(503).json({ success: false, error: 'Database service unavailable' });
    return;
  }

  try {
    const { data: existing, error: findErr } = await supabase
      .from('songs')
      .select('user_id, settings')
      .eq('id', songId)
      .maybeSingle();

    if (findErr || !existing) {
      res.status(404).json({ success: false, error: 'Song not found.' });
      return;
    }

    if (existing.user_id !== userId) {
      res.status(403).json({ success: false, error: 'Access denied.' });
      return;
    }

    const mergedSettings = { ...(existing.settings || {}), ...(settings || {}) };
    const { error: updateErr } = await supabase
      .from('songs')
      .update({
        settings: mergedSettings,
        updated_at: new Date().toISOString(),
      })
      .eq('id', songId);

    if (updateErr) {
      res.status(500).json({ success: false, error: 'Failed to update song settings.' });
      return;
    }

    res.json({ success: true, settings: mergedSettings });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Error updating settings.' });
  }
});

// 5e. Delete song (removes R2 audio object, Supabase midi file, and database records)
app.delete('/api/songs/:id', requireUser, async (req: Request, res: Response) => {
  const userId = res.locals.user.id;
  const songId = req.params.id;
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    res.status(503).json({ success: false, error: 'Database service unavailable' });
    return;
  }

  try {
    const { data: song, error: findErr } = await supabase
      .from('songs')
      .select('*')
      .eq('id', songId)
      .maybeSingle();

    if (findErr || !song) {
      res.status(404).json({ success: false, error: 'Song not found.' });
      return;
    }

    if (song.user_id !== userId) {
      res.status(403).json({ success: false, error: 'Access denied.' });
      return;
    }

    // 1. Delete original audio object from Cloudflare R2 if present
    if (song.original_audio_object_key) {
      const r2 = getR2Client();
      if (r2) {
        try {
          await r2.send(new DeleteObjectCommand({
            Bucket: process.env.R2_BUCKET_NAME || 'pitchscribe-uploads',
            Key: song.original_audio_object_key,
          }));
        } catch (r2Err: any) {
          console.warn(`[Server:DeleteSong] R2 object deletion warning for ${song.original_audio_object_key}:`, r2Err?.message);
        }
      }
    }

    // 2. Delete MIDI file from Supabase storage and midi_files table if job_id exists
    if (song.job_id) {
      try {
        const { data: midiRow } = await supabase
          .from('midi_files')
          .select('storage_path')
          .eq('job_id', song.job_id)
          .maybeSingle();

        if (midiRow?.storage_path) {
          await supabase.storage
            .from('midi-files')
            .remove([midiRow.storage_path]);
        }

        await supabase
          .from('midi_files')
          .delete()
          .eq('job_id', song.job_id);
      } catch (midiDelErr: any) {
        console.warn(`[Server:DeleteSong] MIDI cleanup warning:`, midiDelErr?.message);
      }
    }

    // 2b. Delete re-hosted MusicXML & PDF sheet music assets from Supabase storage
    await deleteStoredSheetMusicAssets([song.sheet_music_pdf_url, song.music_xml_url]);

    // 3. Delete song row from songs table
    const { error: delErr } = await supabase
      .from('songs')
      .delete()
      .eq('id', songId);

    if (delErr) {
      res.status(500).json({ success: false, error: 'Failed to delete song record.' });
      return;
    }

    res.json({ success: true, message: 'Song and associated audio/MIDI deleted successfully.' });
  } catch (err: any) {
    console.error('[Server:DeleteSong] Error:', err?.message);
    res.status(500).json({ success: false, error: 'Failed to delete song.' });
  }
});

// ==========================================
// ADMIN EMAIL ENDPOINTS (SECRET-PROTECTED)
// ==========================================

function verifyAdminSecret(providedSecret: string | undefined, expectedSecret: string): boolean {
  if (!providedSecret || !expectedSecret) return false;
  const providedDigest = crypto.createHash('sha256').update(providedSecret).digest();
  const expectedDigest = crypto.createHash('sha256').update(expectedSecret).digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

app.post('/api/admin/send-checkin-emails', async (req: Request, res: Response) => {
  const expectedSecret = process.env.ADMIN_SECRET?.trim();
  if (!expectedSecret) {
    res.status(503).json({
      success: false,
      error: 'Admin email endpoint is not configured.',
    });
    return;
  }

  const providedSecret = req.get('x-admin-secret')?.trim();
  if (!verifyAdminSecret(providedSecret, expectedSecret)) {
    res.status(401).json({
      success: false,
      error: 'Unauthorized',
    });
    return;
  }

  const rawEmails = req.body?.emails;
  if (!Array.isArray(rawEmails) || rawEmails.length === 0) {
    res.status(400).json({
      success: false,
      error: 'Request body must include a non-empty "emails" array.',
    });
    return;
  }

  if (rawEmails.length > 500) {
    res.status(400).json({
      success: false,
      error: 'Maximum 500 emails per request.',
    });
    return;
  }

  const uniqueEmails: string[] = [];
  const seen = new Set<string>();
  let invalidCount = 0;

  for (const entry of rawEmails) {
    if (typeof entry !== 'string' || !isValidEmail(entry)) {
      invalidCount += 1;
      continue;
    }
    const normalized = normalizeEmail(entry);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      uniqueEmails.push(normalized);
    }
  }

  let sentCount = 0;
  let skippedCount = invalidCount;
  let failedCount = 0;

  for (const email of uniqueEmails) {
    if (isExcludedEmail(email)) {
      skippedCount += 1;
      continue;
    }
    const result = await sendCheckinEmail(email);
    if (result.sent) {
      sentCount += 1;
    } else if (result.skipped) {
      skippedCount += 1;
    } else {
      failedCount += 1;
    }
  }

  res.json({
    success: true,
    sentCount,
    skippedCount,
    failedCount,
    totalProcessed: uniqueEmails.length + invalidCount,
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
    app.use('/assets', express.static(path.resolve(__dirname, 'dist', 'assets'), {
      maxAge: '1y',
      immutable: true,
    }));
    app.use(express.static(path.resolve(__dirname, 'dist'), {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        } else if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }));
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  const port = PORT;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server running on ${port}`);

    // Initial sweep for stale jobs + trial-ending reminders
    (async () => {
      try {
        await sweepStaleJobs();
      } catch (err: any) {
        console.error('[Server:Sweep] Initial sweep error:', err?.message);
      }
      try {
        await sendTrialReminders();
      } catch (err: any) {
        console.error('[Server:TrialReminder] Initial sweep error:', err?.message);
      }
    })();

    // Sweep every 10 minutes
    const sweepInterval = setInterval(async () => {
      try {
        await sendTrialReminders();
      } catch (err: any) {
        console.error('[Server:TrialReminder] Sweep error:', err?.message);
      }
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
