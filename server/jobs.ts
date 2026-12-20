import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { parseBuffer } from 'music-metadata';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdmin, isLocalTestMode } from './auth.js';
import { parseMIDIFile } from '../src/utils/midiParser.js';
import { downloadMireloArtifactBuffer } from './mireloService.js';
import { sendTrialEndingEmail } from './emailService.js';

export const CREDITS_PER_SECOND = 2.0;
export const MAX_SECONDS = 900;

export interface StartJobParams {
  userId: string;
  sourceName: string;
  seconds: number;
}

export type StartJobResult =
  | { ok: true; jobId: string; cost: number }
  | { ok: false; reason: 'insufficient_credits' | 'trial_exhausted' | 'trial_expired' };

export interface TranscriptionJobRow {
  id: string;
  user_id: string;
  source_name: string;
  audio_seconds: number;
  credits_reserved: number;
  status: string;
  mirelo_job_id?: string | null;
  note_count?: number | null;
  tempo_bpm?: number | null;
  error_message?: string | null;
  created_at: string;
  completed_at?: string | null;
}

/**
 * LOCAL PREVIEW MODE store (see isLocalTestMode in auth.ts): in-memory job
 * rows + MIDI buffers, with completed MIDIs also written to
 * ./local-test-data/midi/. Never used in production; no external service.
 */
const localJobs = new Map<string, TranscriptionJobRow>();
const localMidiBuffers = new Map<string, Buffer>();

function localFailJobRow(jobId: string, message: string): void {
  const row = localJobs.get(jobId);
  if (row && ['created', 'uploading', 'processing'].includes(row.status)) {
    row.status = 'failed';
    row.error_message = (message || 'Transcription failed').slice(0, 200);
    if (isLocalTrialTest()) {
      const st = localTrialState();
      if (st.reservations > 0) st.reservations--;
    }
  }
}

// ---------------------------------------------------------------------------
// Free-trial entitlement (3 days / 7 successes / 60s max, card-backed via Whop)
// Trial jobs use credits_reserved = 0 as their marker and never touch the
// credit ledger. Paid accounts (status='active') keep the existing credit flow.
// ---------------------------------------------------------------------------
export const TRIAL_MAX_SUCCESSES = 7;
export const TRIAL_MAX_SECONDS = 60;
export const TRIAL_DURATION_MS = 72 * 3600 * 1000;

export interface TrialStatus {
  active: boolean;
  expired: boolean;
  endsAt: string | null;
  successes: number;
  reserved: number;
  remaining: number;
  tier: string | null;
}

const inactiveTrial: TrialStatus = { active: false, expired: false, endsAt: null, successes: 0, reserved: 0, remaining: 0, tier: null };

function isLocalTrialTest(): boolean {
  return isLocalTestMode() && process.env.LOCAL_TRIAL_TEST === 'true';
}

let _localTrialState: { startedAt: number; endsAt: number; successes: number; reservations: number } | null = null;
function localTrialState() {
  if (!_localTrialState) {
    const now = Date.now();
    _localTrialState = {
      startedAt: now,
      endsAt: process.env.LOCAL_TRIAL_EXPIRED === 'true' ? now - 1000 : now + TRIAL_DURATION_MS,
      successes: 0,
      reservations: 0,
    };
  }
  return _localTrialState;
}

async function fetchBillingCustomerRow(supabase: SupabaseClient, userId: string): Promise<any | null> {
  const ext = await supabase
    .from('billing_customers')
    .select('tier, status, whop_member_id, trial_started_at, trial_ends_at, trial_plan_tier, trial_success_count, trial_reserved_count, trial_reminder_sent_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (!ext.error) return ext.data;
  // Pre-migration fallback (trial columns absent): basic select
  const basic = await supabase
    .from('billing_customers')
    .select('tier, status, whop_member_id')
    .eq('user_id', userId)
    .maybeSingle();
  return basic.data ?? null;
}

export async function getTrialStatus(
  userId: string,
  customSupabase?: SupabaseClient | null
): Promise<TrialStatus> {
  if (isLocalTestMode()) {
    if (!isLocalTrialTest()) return inactiveTrial;
    const st = localTrialState();
    const now = Date.now();
    const expired = st.endsAt <= now;
    return {
      active: !expired,
      expired,
      endsAt: new Date(st.endsAt).toISOString(),
      successes: st.successes,
      reserved: st.reservations,
      remaining: Math.max(0, TRIAL_MAX_SUCCESSES - st.successes - st.reservations),
      tier: 'trial',
    };
  }

  const supabase = customSupabase ?? getSupabaseAdmin();
  if (!supabase) return inactiveTrial;

  try {
    const row = await fetchBillingCustomerRow(supabase, userId);
    if (!row || String(row.status || '').toLowerCase() !== 'trialing') return inactiveTrial;
    const endsAt = row.trial_ends_at ? new Date(row.trial_ends_at) : null;
    const expired = !endsAt || isNaN(endsAt.getTime()) || endsAt.getTime() <= Date.now();
    const successes = Number(row.trial_success_count || 0);
    const reserved = Number(row.trial_reserved_count || 0);
    return {
      active: !expired,
      expired,
      endsAt: row.trial_ends_at || null,
      successes,
      reserved,
      remaining: Math.max(0, TRIAL_MAX_SUCCESSES - successes - reserved),
      tier: row.trial_plan_tier || row.tier || null,
    };
  } catch (err: any) {
    console.warn('[Jobs:Trial] getTrialStatus failed:', err?.message);
    return inactiveTrial;
  }
}

/**
 * Reads the duration of an audio buffer in seconds using music-metadata.
 * Throws friendly user-facing errors if unreadable or exceeds limit.
 */
export async function getAudioSeconds(buffer: Buffer, mime?: string): Promise<number> {
  let metadata;
  try {
    metadata = await parseBuffer(buffer, mime ? { mimeType: mime } : undefined, { duration: true });
  } catch (_err) {
    throw new Error("We couldn't read the length of this audio.");
  }

  const duration = metadata.format.duration;
  if (typeof duration !== 'number' || isNaN(duration) || duration <= 0) {
    throw new Error("We couldn't read the length of this audio.");
  }

  if (duration > MAX_SECONDS) {
    throw new Error("Songs can be up to 15 minutes long.");
  }

  return duration;
}

/**
 * Calculates credit cost for a given audio duration in seconds.
 */
export function costForSeconds(seconds: number): number {
  return Math.ceil(seconds * CREDITS_PER_SECOND);
}

export interface UserClipLimit {
  maxClipSeconds: number;
  tier: string;
  hasActivePlan: boolean;
}

export function formatLimitDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * Returns the clip duration limit (in seconds) and active tier for a user.
 * Users on the free tier (no active subscription row in billing_customers) are limited to 60s (1 minute).
 * Paid users (active status in billing_customers) receive their plan limit from billing_plans.
 */
export async function getUserClipLimit(
  userId: string,
  customSupabase?: SupabaseClient | null
): Promise<UserClipLimit> {
  if (isLocalTestMode()) {
    if (isLocalTrialTest()) {
      return { maxClipSeconds: TRIAL_MAX_SECONDS, tier: 'trial', hasActivePlan: false };
    }
    return { maxClipSeconds: MAX_SECONDS, tier: 'local-test', hasActivePlan: true };
  }
  const freeLimit = 60; // 60 seconds (1 minute) for free accounts
  const freeTier = 'free';
  const supabase = customSupabase ?? getSupabaseAdmin();

  if (!supabase) {
    return { maxClipSeconds: freeLimit, tier: freeTier, hasActivePlan: false };
  }

  try {
    // 1. Fetch customer subscription record from billing_customers
    const customer = await fetchBillingCustomerRow(supabase, userId);

    // Trialing users get the trial entitlement (60s max), never paid-plan limits
    if (customer && String(customer.status || '').toLowerCase() === 'trialing') {
      const endsAt = customer.trial_ends_at ? new Date(customer.trial_ends_at).getTime() : 0;
      if (endsAt > Date.now()) {
        return { maxClipSeconds: TRIAL_MAX_SECONDS, tier: 'trial', hasActivePlan: false };
      }
      return { maxClipSeconds: freeLimit, tier: freeTier, hasActivePlan: false };
    }

    // Check if subscription status is active/valid (trialing handled above)
    const status = customer?.status ? customer.status.trim().toLowerCase() : '';
    const isActive = status === 'active' || status === 'valid';

    if (!customer || !isActive || !customer.tier || customer.tier.trim().toLowerCase() === 'free') {
      return { maxClipSeconds: freeLimit, tier: freeTier, hasActivePlan: false };
    }

    // Paid users: read their tier (e.g. 'plus', 'starter', 'pro', 'studio')
    const tier = customer.tier.trim().toLowerCase();

    // 2. Fetch plan max_clip_seconds from billing_plans
    const { data: plan, error: planErr } = await supabase
      .from('billing_plans')
      .select('max_clip_seconds, tier')
      .ilike('tier', tier)
      .maybeSingle();

    if (planErr) {
      console.warn('[Server:getUserClipLimit] billing_plans query warning:', planErr.message);
    }

    // Tier fallback limits if max_clip_seconds is not populated in billing_plans table
    const TIER_FALLBACK_LIMITS: Record<string, number> = {
      free: 60,
      starter: 180,
      plus: 300,
      pro: 600,
      studio: 1800,
    };

    const maxClipSeconds =
      typeof plan?.max_clip_seconds === 'number' && plan.max_clip_seconds > 0
        ? plan.max_clip_seconds
        : (TIER_FALLBACK_LIMITS[tier] || 300);

    return { maxClipSeconds, tier, hasActivePlan: true };
  } catch (err: any) {
    console.error('[Server:getUserClipLimit] Error fetching limit:', err?.message);
    return { maxClipSeconds: freeLimit, tier: freeTier, hasActivePlan: false };
  }
}

/**
 * Inserts a new transcription_jobs record and reserves credits via RPC.
 * If insufficient credits or RPC error occurs, the job row is deleted.
 */
export async function startJob({
  userId,
  sourceName,
  seconds,
}: StartJobParams): Promise<StartJobResult> {
  if (isLocalTestMode()) {
    if (isLocalTrialTest()) {
      const st = localTrialState();
      if (st.endsAt <= Date.now()) return { ok: false, reason: 'trial_expired' };
      if (st.successes + st.reservations >= TRIAL_MAX_SUCCESSES) return { ok: false, reason: 'trial_exhausted' };
      st.reservations++;
      const jobId = crypto.randomUUID();
      localJobs.set(jobId, {
        id: jobId,
        user_id: userId,
        source_name: (sourceName || 'Audio').slice(0, 200),
        audio_seconds: Math.round(seconds * 100) / 100,
        credits_reserved: 0,
        status: 'uploading',
        created_at: new Date().toISOString(),
      });
      return { ok: true, jobId, cost: 0 };
    }
    const jobId = crypto.randomUUID();
    const cost = costForSeconds(seconds);
    localJobs.set(jobId, {
      id: jobId,
      user_id: userId,
      source_name: (sourceName || 'Audio').slice(0, 200),
      audio_seconds: Math.round(seconds * 100) / 100,
      credits_reserved: cost,
      status: 'uploading',
      created_at: new Date().toISOString(),
    });
    return { ok: true, jobId, cost };
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    throw new Error("Service is temporarily unavailable.");
  }

  // Trial entitlement path (no credits touched): reserve a slot atomically,
  // then create the job with credits_reserved = 0 as its trial marker.
  const trial = await getTrialStatus(userId, supabase);
  if (trial.expired) {
    return { ok: false, reason: 'trial_expired' };
  }
  if (trial.active) {
    const { data: reserved, error: rpcError } = await supabase.rpc('reserve_trial_transcription', {
      p_user_id: userId,
    });
    if (rpcError) {
      console.error('[Jobs:Trial] reserve_trial_transcription failed:', rpcError.message);
      throw new Error("Unable to start transcription job.");
    }
    if (!reserved) {
      return { ok: false, reason: 'trial_exhausted' };
    }
    const { data: trialJob, error: trialInsertError } = await supabase
      .from('transcription_jobs')
      .insert({
        user_id: userId,
        source_name: (sourceName || 'Audio').slice(0, 200),
        audio_seconds: Math.round(seconds * 100) / 100,
        credits_reserved: 0,
        status: 'uploading',
      })
      .select('id')
      .single();
    if (trialInsertError || !trialJob) {
      try { await supabase.rpc('release_trial_reservation', { p_user_id: userId }); } catch (_) {}
      throw new Error("Unable to start transcription job.");
    }
    return { ok: true, jobId: trialJob.id, cost: 0 };
  }

  const cost = costForSeconds(seconds);
  const roundedSeconds = Math.round(seconds * 100) / 100;
  const truncatedName = (sourceName || 'Audio').slice(0, 200);

  const { data: job, error: insertError } = await supabase
    .from('transcription_jobs')
    .insert({
      user_id: userId,
      source_name: truncatedName,
      audio_seconds: roundedSeconds,
      credits_reserved: cost,
      status: 'uploading',
    })
    .select('id')
    .single();

  if (insertError || !job) {
    throw new Error("Unable to start transcription job.");
  }

  const jobId = job.id;

  try {
    const { data: reserved, error: rpcError } = await supabase.rpc('reserve_credits', {
      p_user_id: userId,
      p_amount: cost,
      p_job_id: jobId,
    });

    if (rpcError) {
      await supabase.from('transcription_jobs').delete().eq('id', jobId);
      throw new Error("Unable to reserve transcription credits.");
    }

    if (!reserved) {
      await supabase.from('transcription_jobs').delete().eq('id', jobId);
      return { ok: false, reason: 'insufficient_credits' };
    }

    return { ok: true, jobId, cost };
  } catch (err: any) {
    try {
      await supabase.from('transcription_jobs').delete().eq('id', jobId);
    } catch (_delErr) {}
    if (err.message && err.message.includes('reserve')) {
      throw err;
    }
    throw new Error("Unable to start transcription job.");
  }
}

/**
 * Associates an upstream Mirelo job ID with the persistent job and marks status 'processing'.
 */
export async function attachMireloJob(jobId: string, mireloJobId: string): Promise<void> {
  if (isLocalTestMode()) {
    const row = localJobs.get(jobId);
    if (row) {
      row.mirelo_job_id = mireloJobId;
      row.status = 'processing';
    }
    return;
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    throw new Error("Service is temporarily unavailable.");
  }

  const { error } = await supabase
    .from('transcription_jobs')
    .update({
      mirelo_job_id: mireloJobId,
      status: 'processing',
    })
    .eq('id', jobId);

  if (error) {
    throw new Error("Unable to link transcription job.");
  }
}

/**
 * Marks a job as failed (if still in created/uploading/processing) and refunds credits via RPC.
 * Safe to call multiple times.
 */
export async function failJob(jobId: string, userId: string, message: string): Promise<void> {
  if (isLocalTestMode()) {
    const row = localJobs.get(jobId);
    if (row && row.user_id === userId) localFailJobRow(jobId, message);
    return;
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) return;

  const safeMessage = (message || 'Transcription failed').slice(0, 200);

  // (a) read the job's current status; if it is not created/uploading/processing, return;
  const { data: job, error: fetchError } = await supabase
    .from('transcription_jobs')
    .select('status, credits_reserved')
    .eq('id', jobId)
    .maybeSingle();

  if (fetchError || !job) {
    return;
  }

  const validStatuses = ['created', 'uploading', 'processing'];
  if (!validStatuses.includes(job.status)) {
    return;
  }

  // Trial jobs (credits_reserved = 0) never held credits: release the trial
  // reservation instead of refunding, after the status update below succeeds
  // in marking the job failed. (A failed transcription must not consume trial.)
  const isTrialJob = Number((job as any).credits_reserved || 0) === 0;

  if (!isTrialJob) {
    // (b) call rpc('refund_credits') and check { error }; if there is an error, log the job id and THROW, leaving the status unchanged so the sweeper retries;
    const { error: rpcError } = await supabase.rpc('refund_credits', {
      p_user_id: userId,
      p_job_id: jobId,
    });

    if (rpcError) {
      console.error(`[Jobs:Refund] Failed to refund credits for job ${jobId}`);
      throw new Error("Unable to refund credits.");
    }
  }

  // (c) only then update status to 'failed' with the guard on the previous statuses.
  const { error: updateError } = await supabase
    .from('transcription_jobs')
    .update({
      status: 'failed',
      error_message: safeMessage,
    })
    .eq('id', jobId)
    .in('status', ['created', 'uploading', 'processing']);

  if (updateError) {
    console.error(`[Jobs:Status] Failed to update status to failed for job ${jobId}`);
  } else if (isTrialJob) {
    const { error: relError } = await supabase.rpc('release_trial_reservation', { p_user_id: userId });
    if (relError) {
      console.warn(`[Jobs:Trial] release_trial_reservation failed for job ${jobId}:`, relError.message);
    }
  }
}

/**
 * Retrieves the newest transcription_jobs row matching the user ID and identifier (either internal job UUID or Mirelo job ID).
 */
export async function getOwnedJob(
  userId: string,
  identifier: string
): Promise<TranscriptionJobRow | null> {
  if (isLocalTestMode()) {
    if (!identifier) return null;
    for (const row of localJobs.values()) {
      if (row.user_id !== userId) continue;
      if (row.id === identifier || row.mirelo_job_id === identifier) return row;
    }
    return null;
  }

  const supabase = getSupabaseAdmin();
  if (!supabase || !identifier) return null;

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier);

  let query = supabase
    .from('transcription_jobs')
    .select('*')
    .eq('user_id', userId);

  if (isUuid) {
    query = query.or(`id.eq.${identifier},mirelo_job_id.eq.${identifier}`);
  } else {
    query = query.eq('mirelo_job_id', identifier);
  }

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) return null;
  return data as TranscriptionJobRow;
}

/**
 * Completes a job idempotently:
 * - If already succeeded, returns immediately.
 * - Parses MIDI for note count and tempo; if 0 notes, fails job.
 * - Uploads .mid to storage bucket 'midi-files' at `${userId}/${job.id}.mid`.
 * - Upserts midi_files table row.
 * - Updates transcription_jobs status to 'succeeded' and finalizes credits.
 */
export async function completeJob(
  job: TranscriptionJobRow,
  midiBuffer: Buffer
): Promise<void> {
  if (job.status === 'succeeded') {
    return;
  }

  if (isLocalTestMode()) {
    const row = localJobs.get(job.id) ?? job;
    if (row.status === 'succeeded') return;

    const localArrayBuffer = midiBuffer.buffer.slice(
      midiBuffer.byteOffset,
      midiBuffer.byteOffset + midiBuffer.byteLength
    ) as ArrayBuffer;

    let parsed: any;
    try {
      parsed = parseMIDIFile(localArrayBuffer, job.source_name || 'Transcription');
    } catch (_err) {
      localFailJobRow(job.id, 'We were unable to process the notes in this audio.');
      return;
    }

    if (!parsed.notes || parsed.notes.length === 0) {
      localFailJobRow(job.id, 'No notes could be found in this audio.');
      return;
    }

    const midiDir = path.join(process.cwd(), 'local-test-data', 'midi');
    await fs.promises.mkdir(midiDir, { recursive: true });
    await fs.promises.writeFile(path.join(midiDir, `${job.id}.mid`), midiBuffer);
    localMidiBuffers.set(job.id, midiBuffer);

    row.status = 'succeeded';
    row.note_count = parsed.notes.length;
    row.tempo_bpm = parsed.bpm ? Math.round(parsed.bpm) : null;
    row.completed_at = new Date().toISOString();
    if (isLocalTrialTest() && Number(row.credits_reserved || 0) === 0) {
      const st = localTrialState();
      st.successes++;
      if (st.reservations > 0) st.reservations--;
    }
    return;
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    throw new Error("Service is temporarily unavailable.");
  }

  const arrayBuffer = midiBuffer.buffer.slice(
    midiBuffer.byteOffset,
    midiBuffer.byteOffset + midiBuffer.byteLength
  ) as ArrayBuffer;

  let parsed: any;
  try {
    parsed = parseMIDIFile(arrayBuffer, job.source_name || 'Transcription');
  } catch (_err) {
    await failJob(job.id, job.user_id, "We were unable to process the notes in this audio.");
    return;
  }

  const noteCount = parsed.notes ? parsed.notes.length : 0;
  const bpm = parsed.bpm ? Math.round(parsed.bpm) : null;

  if (noteCount === 0) {
    await failJob(job.id, job.user_id, "No notes could be found in this audio.");
    return;
  }

  const sha256 = crypto.createHash('sha256').update(midiBuffer).digest('hex');
  const storagePath = `${job.user_id}/${job.id}.mid`;

  // 1. Upload buffer to storage bucket 'midi-files'
  const { error: storageError } = await supabase.storage
    .from('midi-files')
    .upload(storagePath, midiBuffer, {
      contentType: 'audio/midi',
      upsert: true,
    });

  if (storageError) {
    console.error(`[Jobs:Storage] Upload failed for job ${job.id}`);
    throw new Error("We couldn't save your MIDI right now. Please try again.");
  }

  // 2. Upsert midi_files row
  const { error: midiFileError } = await supabase
    .from('midi_files')
    .upsert(
      {
        job_id: job.id,
        user_id: job.user_id,
        storage_path: storagePath,
        size_bytes: midiBuffer.byteLength,
        note_count: noteCount,
        sha256,
      },
      { onConflict: 'job_id' }
    );

  if (midiFileError) {
    console.error(`[Jobs:DB] midi_files upsert failed for job ${job.id}`);
    throw new Error("We couldn't save your MIDI right now. Please try again.");
  }

  // 3. Update status to succeeded ONLY if still in created/uploading/processing
  const now = new Date().toISOString();
  const { data: updatedRows, error: updateError } = await supabase
    .from('transcription_jobs')
    .update({
      status: 'succeeded',
      note_count: noteCount,
      tempo_bpm: bpm,
      completed_at: now,
    })
    .eq('id', job.id)
    .in('status', ['created', 'uploading', 'processing'])
    .select('id, credits_reserved');

  if (updateError || !updatedRows || updatedRows.length === 0) {
    return;
  }

  const creditsToFinalize = updatedRows[0].credits_reserved ?? job.credits_reserved;
  if (Number(creditsToFinalize || 0) > 0) {
    const { error: finalizeError } = await supabase.rpc('finalize_job_credits', {
      p_user_id: job.user_id,
      p_job_id: job.id,
      p_final: creditsToFinalize,
    });

    if (finalizeError) {
      console.error(`[Jobs:Credits] finalize_job_credits failed for job ${job.id}`);
    }
  } else {
    // Trial job: count exactly one successful transcription (idempotent via
    // the succeeded-status guard above + reservation floor in the RPC).
    const { error: trialError } = await supabase.rpc('complete_trial_transcription', {
      p_user_id: job.user_id,
    });
    if (trialError) {
      console.warn(`[Jobs:Trial] complete_trial_transcription failed for job ${job.id}:`, trialError.message);
    }
  }
}

/**
 * Sends the ~24h-before-trial-end reminder email exactly once per trial.
 * Idempotency: atomically claims the row by setting trial_reminder_sent_at
 * (conditional update), sends, and releases the claim only if sending failed
 * (so the next sweep retries). No-op in local mode / without Supabase.
 */
export async function sendTrialReminders(): Promise<void> {
  if (isLocalTestMode()) return;

  const supabase = getSupabaseAdmin();
  if (!supabase) return;

  const now = new Date();
  const windowEnd = new Date(now.getTime() + 24 * 3600 * 1000 + 10 * 60 * 1000); // sweep runs every 10 min

  const { data: rows, error } = await supabase
    .from('billing_customers')
    .select('user_id, tier, trial_plan_tier, trial_ends_at')
    .eq('status', 'trialing')
    .is('trial_reminder_sent_at', null)
    .gt('trial_ends_at', now.toISOString())
    .lte('trial_ends_at', windowEnd.toISOString());

  if (error) {
    if (!/trial_ends_at|trial_reminder/i.test(error.message || '')) {
      console.warn('[Jobs:TrialReminder] query failed:', error.message);
    }
    return;
  }
  if (!rows || rows.length === 0) return;

  for (const row of rows as any[]) {
    // Claim atomically: only the sweep that flips null -> timestamp sends.
    const { data: claimed, error: claimError } = await supabase
      .from('billing_customers')
      .update({ trial_reminder_sent_at: now.toISOString() })
      .eq('user_id', row.user_id)
      .is('trial_reminder_sent_at', null)
      .select('user_id');

    if (claimError || !claimed || claimed.length === 0) continue;

    try {
      const { data: userData } = await supabase.auth.admin.getUserById(row.user_id);
      const email = userData?.user?.email;
      if (!email) continue;

      const planTier = row.trial_plan_tier || row.tier || null;
      let amountLabel = 'your plan price';
      let planName: string | null = planTier;
      if (planTier) {
        const { data: plan } = await supabase
          .from('billing_plans')
          .select('name, price_cents')
          .ilike('tier', planTier)
          .maybeSingle();
        if (plan) {
          planName = (plan as any).name || planTier;
          if (typeof (plan as any).price_cents === 'number') {
            amountLabel = `$${((plan as any).price_cents / 100).toFixed(2)}/month`;
          }
        }
      }

      const billingDateLabel = new Date(row.trial_ends_at).toLocaleDateString(undefined, {
        month: 'long', day: 'numeric', year: 'numeric',
      });

      const res = await sendTrialEndingEmail(email, { planName, amountLabel, billingDateLabel });
      if (!res.sent && !res.skipped) {
        // Send failed: release claim so a later sweep retries.
        await supabase
          .from('billing_customers')
          .update({ trial_reminder_sent_at: null })
          .eq('user_id', row.user_id);
        console.warn(`[Jobs:TrialReminder] send failed for user ${row.user_id}:`, res.error || res.reason);
      } else {
        console.log(`[Jobs:TrialReminder] reminder sent/claimed for user ${row.user_id} (skipped=${!!res.skipped})`);
      }
    } catch (err: any) {
      console.warn(`[Jobs:TrialReminder] failed for user ${row.user_id}:`, err?.message);
      try {
        await supabase
          .from('billing_customers')
          .update({ trial_reminder_sent_at: null })
          .eq('user_id', row.user_id);
      } catch (_) {}
    }
  }
}

/**
 * Finds jobs in created/uploading/processing older than 30 minutes and fails + refunds each.
 */
export async function sweepStaleJobs(): Promise<void> {
  if (isLocalTestMode()) return;

  const supabase = getSupabaseAdmin();
  if (!supabase) return;

  const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString();

  const { data: staleJobs, error } = await supabase
    .from('transcription_jobs')
    .select('id, user_id')
    .in('status', ['created', 'uploading', 'processing'])
    .lt('created_at', thirtyMinutesAgo);

  if (error || !staleJobs || staleJobs.length === 0) {
    return;
  }

  for (const job of staleJobs) {
    try {
      await failJob(job.id, job.user_id, "Job timed out before completion.");
    } catch (_err) {
      // Continue sweeping remaining jobs
    }
  }
}

export const SHEET_MUSIC_BUCKET = 'sheet-music';
const SUPABASE_STORAGE_URI_PREFIX = 'supabase://';

let sheetMusicBucketVerified = false;
const rehostInFlightByJob = new Map<string, Promise<{ sheetMusicPdfRef: string | null; musicXmlRef: string | null }>>();

export function parseSupabaseStorageRef(
  value?: string | null
): { bucket: string; path: string } | null {
  if (!value || typeof value !== 'string') return null;
  if (!value.startsWith(SUPABASE_STORAGE_URI_PREFIX)) return null;
  const remainder = value.slice(SUPABASE_STORAGE_URI_PREFIX.length);
  const slashIdx = remainder.indexOf('/');
  if (slashIdx <= 0 || slashIdx === remainder.length - 1) return null;
  return {
    bucket: remainder.slice(0, slashIdx),
    path: remainder.slice(slashIdx + 1),
  };
}

async function ensureSheetMusicBucket(supabase: SupabaseClient): Promise<boolean> {
  if (sheetMusicBucketVerified) return true;
  try {
    const { data, error } = await supabase.storage.getBucket(SHEET_MUSIC_BUCKET);
    if (!error && data) {
      sheetMusicBucketVerified = true;
      return true;
    }
    const { error: createErr } = await supabase.storage.createBucket(SHEET_MUSIC_BUCKET, {
      public: false,
      fileSizeLimit: 52428800,
    });
    if (!createErr || createErr.message?.toLowerCase().includes('already exists')) {
      sheetMusicBucketVerified = true;
      return true;
    }
    console.warn(`[Jobs:Storage] Could not create bucket ${SHEET_MUSIC_BUCKET}:`, createErr.message);
    return false;
  } catch (err: any) {
    console.warn(`[Jobs:Storage] Bucket check error for ${SHEET_MUSIC_BUCKET}:`, err?.message);
    return false;
  }
}

/**
 * Downloads MusicXML and PDF from Mirelo's temporary URLs while fresh,
 * uploads both binaries into Supabase Storage, and persists their permanent
 * storage references onto public.songs.
 */
export async function rehostAndPersistSheetMusicAssets(params: {
  userId: string;
  jobId: string;
  mireloPdfUrl?: string | null;
  mireloMusicXmlUrl?: string | null;
}): Promise<{ sheetMusicPdfRef: string | null; musicXmlRef: string | null }> {
  const { userId, jobId, mireloPdfUrl, mireloMusicXmlUrl } = params;
  const supabase = getSupabaseAdmin();
  if (!supabase || !userId || !jobId) {
    return { sheetMusicPdfRef: null, musicXmlRef: null };
  }

  // Check if song already has re-hosted Supabase Storage references
  try {
    const { data: existingSong } = await supabase
      .from('songs')
      .select('*')
      .eq('job_id', jobId)
      .eq('user_id', userId)
      .maybeSingle();

    const existingPdfRef = parseSupabaseStorageRef(existingSong?.sheet_music_pdf_url)
      ? existingSong.sheet_music_pdf_url
      : null;
    const existingXmlRef = parseSupabaseStorageRef(existingSong?.music_xml_url)
      ? existingSong.music_xml_url
      : null;

    if (
      (!mireloPdfUrl || existingPdfRef) &&
      (!mireloMusicXmlUrl || existingXmlRef)
    ) {
      return {
        sheetMusicPdfRef: existingPdfRef,
        musicXmlRef: existingXmlRef,
      };
    }
  } catch (_) {}

  const existingPromise = rehostInFlightByJob.get(jobId);
  if (existingPromise) {
    return await existingPromise;
  }

  const task = (async () => {
    let sheetMusicPdfRef: string | null = null;
    let musicXmlRef: string | null = null;

    const bucketOk = await ensureSheetMusicBucket(supabase);
    if (!bucketOk) {
      return { sheetMusicPdfRef: null, musicXmlRef: null };
    }

    if (mireloMusicXmlUrl) {
      try {
        const xmlArtifact = await downloadMireloArtifactBuffer(mireloMusicXmlUrl, 'musicxml');
        if (xmlArtifact) {
          const storagePath = `${userId}/${jobId}.${xmlArtifact.extension}`;
          const { error: uploadErr } = await supabase.storage
            .from(SHEET_MUSIC_BUCKET)
            .upload(storagePath, xmlArtifact.buffer, {
              contentType: xmlArtifact.contentType,
              upsert: true,
            });
          if (uploadErr) {
            console.warn(`[Jobs:Storage] MusicXML upload failed for job ${jobId}:`, uploadErr.message);
          } else {
            musicXmlRef = `${SUPABASE_STORAGE_URI_PREFIX}${SHEET_MUSIC_BUCKET}/${storagePath}`;
          }
        }
      } catch (err: any) {
        console.warn(`[Jobs:Storage] MusicXML rehost error for job ${jobId}:`, err?.message);
      }
    }

    if (mireloPdfUrl) {
      try {
        const pdfArtifact = await downloadMireloArtifactBuffer(mireloPdfUrl, 'pdf');
        if (pdfArtifact) {
          const storagePath = `${userId}/${jobId}.pdf`;
          const { error: uploadErr } = await supabase.storage
            .from(SHEET_MUSIC_BUCKET)
            .upload(storagePath, pdfArtifact.buffer, {
              contentType: pdfArtifact.contentType,
              upsert: true,
            });
          if (uploadErr) {
            console.warn(`[Jobs:Storage] PDF upload failed for job ${jobId}:`, uploadErr.message);
          } else {
            sheetMusicPdfRef = `${SUPABASE_STORAGE_URI_PREFIX}${SHEET_MUSIC_BUCKET}/${storagePath}`;
          }
        }
      } catch (err: any) {
        console.warn(`[Jobs:Storage] PDF rehost error for job ${jobId}:`, err?.message);
      }
    }

    if (sheetMusicPdfRef || musicXmlRef) {
      const updatePayload: Record<string, any> = {
        updated_at: new Date().toISOString(),
      };
      if (sheetMusicPdfRef) updatePayload.sheet_music_pdf_url = sheetMusicPdfRef;
      if (musicXmlRef) updatePayload.music_xml_url = musicXmlRef;

      const { error: updateErr } = await supabase
        .from('songs')
        .update(updatePayload)
        .eq('job_id', jobId)
        .eq('user_id', userId);

      if (updateErr) {
        // If music_xml_url column is not migrated yet, still persist sheet_music_pdf_url
        if (musicXmlRef && sheetMusicPdfRef && updateErr.message?.includes('music_xml_url')) {
          console.warn(`[Jobs:DB] music_xml_url column missing (migration needed). Saving sheet_music_pdf_url only.`);
          await supabase
            .from('songs')
            .update({
              sheet_music_pdf_url: sheetMusicPdfRef,
              updated_at: new Date().toISOString(),
            })
            .eq('job_id', jobId)
            .eq('user_id', userId);
        } else {
          console.warn(`[Jobs:DB] Could not persist sheet music references for job ${jobId}:`, updateErr.message);
        }
      }
    }

    return { sheetMusicPdfRef, musicXmlRef };
  })();

  rehostInFlightByJob.set(jobId, task);
  try {
    return await task;
  } finally {
    if (rehostInFlightByJob.get(jobId) === task) {
      rehostInFlightByJob.delete(jobId);
    }
  }
}

/**
 * Resolves a stored sheet music reference (supabase://bucket/path) into a fresh signed HTTPS URL,
 * or passes through legacy external HTTP(S) URLs.
 */
export async function resolveStoredSheetMusicSignedUrl(
  storedValue?: string | null,
  expiresInSeconds: number = 3600
): Promise<string | null> {
  if (!storedValue) return null;
  const parsed = parseSupabaseStorageRef(storedValue);
  if (!parsed) {
    return storedValue.startsWith('http://') || storedValue.startsWith('https://') ? storedValue : null;
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.storage
      .from(parsed.bucket)
      .createSignedUrl(parsed.path, expiresInSeconds);
    if (error || !data?.signedUrl) {
      return null;
    }
    return data.signedUrl;
  } catch {
    return null;
  }
}

/**
 * Downloads a re-hosted sheet music binary from Supabase Storage.
 */
export async function downloadStoredSheetMusicBuffer(
  storedValue: string
): Promise<{ buffer: Buffer; contentType: string; extension: string } | null> {
  const parsed = parseSupabaseStorageRef(storedValue);
  if (!parsed) return null;
  const supabase = getSupabaseAdmin();
  if (!supabase) return null;

  const { data, error } = await supabase.storage
    .from(parsed.bucket)
    .download(parsed.path);

  if (error || !data) {
    return null;
  }

  const ab = await data.arrayBuffer();
  const buffer = Buffer.from(ab);
  const lowerPath = parsed.path.toLowerCase();

  if (lowerPath.endsWith('.pdf')) {
    return { buffer, contentType: 'application/pdf', extension: 'pdf' };
  }
  if (lowerPath.endsWith('.mxl')) {
    return { buffer, contentType: 'application/vnd.recordare.musicxml', extension: 'mxl' };
  }
  return { buffer, contentType: 'application/vnd.recordare.musicxml+xml', extension: 'musicxml' };
}

/**
 * Deletes any Supabase-hosted MusicXML or PDF objects associated with a song.
 */
export async function deleteStoredSheetMusicAssets(
  storedValues: Array<string | null | undefined>
): Promise<void> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return;

  const byBucket = new Map<string, string[]>();
  for (const val of storedValues) {
    const parsed = parseSupabaseStorageRef(val);
    if (!parsed) continue;
    const list = byBucket.get(parsed.bucket) || [];
    list.push(parsed.path);
    byBucket.set(parsed.bucket, list);
  }

  for (const [bucket, paths] of byBucket.entries()) {
    try {
      await supabase.storage.from(bucket).remove(paths);
    } catch (err: any) {
      console.warn(`[Jobs:Storage] Failed deleting sheet music objects in ${bucket}:`, err?.message);
    }
  }
}
