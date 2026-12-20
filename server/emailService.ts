import { Resend } from 'resend';

const FROM_ADDRESS = 'PitchScribe <noreply@pitchscribe.art>';

export const EXCLUDED_EMAILS = new Set([
  'mayathorne6@gmail.com',
  'chris@gmail.com',
  'mike@gmail.com',
  'sam.babdud@gmail.com',
]);

export interface SendEmailResult {
  sent: boolean;
  skipped?: boolean;
  reason?: 'excluded' | 'invalid_email' | 'missing_api_key' | 'send_failed';
  id?: string;
  error?: string;
}

let resendClient: Resend | null = null;
let cachedApiKey: string | undefined;

function getResendClient(): Resend | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return null;
  }
  if (!resendClient || cachedApiKey !== apiKey) {
    resendClient = new Resend(apiKey);
    cachedApiKey = apiKey;
  }
  return resendClient;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  if (typeof email !== 'string') return false;
  const normalized = normalizeEmail(email);
  if (!normalized || normalized.length > 320) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized);
}

export function isExcludedEmail(email: string): boolean {
  if (typeof email !== 'string') return false;
  return EXCLUDED_EMAILS.has(normalizeEmail(email));
}

async function sendPlainTextEmail(
  email: string,
  subject: string,
  text: string,
  kind: 'welcome' | 'checkin' | 'trial_reminder'
): Promise<SendEmailResult> {
  if (!isValidEmail(email)) {
    return { sent: false, skipped: true, reason: 'invalid_email' };
  }

  const normalized = normalizeEmail(email);

  // Enforce global exclusion list for all email types
  if (isExcludedEmail(normalized)) {
    console.log(`[Email:${kind}] Skipped excluded recipient.`);
    return { sent: false, skipped: true, reason: 'excluded' };
  }

  const resend = getResendClient();
  if (!resend) {
    console.warn(`[Email:${kind}] RESEND_API_KEY is not configured; skipping email send.`);
    return { sent: false, skipped: true, reason: 'missing_api_key' };
  }

  try {
    const { data, error } = await resend.emails.send({
      from: FROM_ADDRESS,
      to: normalized,
      subject,
      text,
    });

    if (error) {
      console.error(`[Email:${kind}] Resend API error:`, error.message || 'Unknown error');
      return {
        sent: false,
        reason: 'send_failed',
        error: error.message || 'Failed to send email',
      };
    }

    return {
      sent: true,
      id: data?.id,
    };
  } catch (err: any) {
    console.error(`[Email:${kind}] Unexpected send error:`, err?.message || 'Unknown error');
    return {
      sent: false,
      reason: 'send_failed',
      error: err?.message || 'Failed to send email',
    };
  }
}

export async function sendWelcomeEmail(email: string): Promise<SendEmailResult> {
  const subject = 'Welcome to PitchScribe 🎹';
  const text = [
    'Hi there,',
    '',
    "Welcome to PitchScribe — we're glad you're here.",
    '',
    "Upload any song and we'll turn it into playable notes instantly. It's completely free to get started.",
    '',
    '→ https://pitchscribe.art',
    '',
    'If you ever have questions, just reply to this email.',
    '',
    '— The PitchScribe Team',
  ].join('\n');

  return sendPlainTextEmail(email, subject, text, 'welcome');
}

export async function sendTrialEndingEmail(
  email: string,
  params: { planName?: string | null; amountLabel: string; billingDateLabel: string }
): Promise<SendEmailResult> {
  const subject = 'Your PitchScribe free trial ends soon';
  const text = [
    'Hi there,',
    '',
    'Your 3-day PitchScribe free trial is ending soon.',
    '',
    `Your subscription${params.planName ? ` (${params.planName})` : ''} will automatically begin and your card will be charged ${params.amountLabel} on ${params.billingDateLabel}, unless you cancel before then.`,
    '',
    'To cancel before the first charge, open PitchScribe → menu → Manage plan, or cancel from your Whop account at https://whop.com before the billing date.',
    '',
    'Enjoying PitchScribe? No action needed — your subscription will simply continue.',
    '',
    '— The PitchScribe Team',
  ].join('\n');

  return sendPlainTextEmail(email, subject, text, 'trial_reminder');
}

export async function sendCheckinEmail(email: string): Promise<SendEmailResult> {
  const subject = 'How are you finding PitchScribe?';
  const text = [
    'Hi there,',
    '',
    'You signed up for PitchScribe a little while ago and we wanted to check in.',
    '',
    'How are you finding it so far? Is there anything we can improve or make easier?',
    '',
    'We read every reply — just hit reply and let us know.',
    '',
    '— The PitchScribe Team',
  ].join('\n');

  return sendPlainTextEmail(email, subject, text, 'checkin');
}
