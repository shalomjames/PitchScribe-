import { Request, Response } from 'express';
import { getSupabaseAdmin } from './auth.js';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Finds a Supabase user ID by their Whop member ID in billing_customers.
 */
async function findUserByWhopMemberId(
  supabase: SupabaseClient,
  whopMemberId: string
): Promise<string | null> {
  if (!whopMemberId) return null;
  try {
    const { data, error } = await supabase
      .from('billing_customers')
      .select('user_id')
      .eq('whop_member_id', whopMemberId)
      .maybeSingle();

    if (!error && data?.user_id) {
      return data.user_id;
    }
  } catch (err: any) {
    console.warn('[Whop:Webhook] Error searching billing_customers by whop_member_id:', err?.message);
  }
  return null;
}

/**
 * Finds a Supabase user ID by their email in auth.users via Supabase Admin API.
 */
async function findUserByEmail(
  supabase: SupabaseClient,
  email: string
): Promise<string | null> {
  if (!email || typeof email !== 'string') return null;
  const targetEmail = email.toLowerCase().trim();

  try {
    let page = 1;
    const perPage = 1000;
    while (page <= 5) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
      if (error || !data?.users?.length) break;

      const matched = data.users.find(
        (u) => u.email && u.email.toLowerCase().trim() === targetEmail
      );
      if (matched) {
        return matched.id;
      }

      if (data.users.length < perPage) break;
      page++;
    }
  } catch (err: any) {
    console.warn('[Whop:Webhook] Error searching auth.users by email:', err?.message);
  }

  return null;
}

/**
 * Resolves plan tier from metadata, data, or by querying billing_plans with plan ID.
 */
async function resolveTier(
  supabase: SupabaseClient,
  rawTier?: string | null,
  planId?: string | null
): Promise<string> {
  if (rawTier && typeof rawTier === 'string' && rawTier.trim().length > 0) {
    return rawTier.toLowerCase().trim();
  }

  if (planId && typeof planId === 'string') {
    try {
      const { data: planRow } = await supabase
        .from('billing_plans')
        .select('tier')
        .or(`whop_plan_id.eq.${planId},plan_id.eq.${planId},id.eq.${planId}`)
        .maybeSingle();

      if (planRow?.tier) {
        return planRow.tier.toLowerCase().trim();
      }
    } catch (err: any) {
      console.warn('[Whop:Webhook] Error looking up plan tier by planId:', err?.message);
    }
  }

  // Default tier for completed purchases when not otherwise specified
  return 'plus';
}

/**
 * Core processor for Whop webhook events.
 */
export async function processWhopWebhook(
  body: any,
  customSupabase?: SupabaseClient | null
): Promise<{ status: number; body: any }> {
  const supabase = customSupabase ?? getSupabaseAdmin();
  if (!supabase) {
    console.error('[Whop:Webhook] Supabase admin client unavailable.');
    return { status: 503, body: { error: 'Supabase admin client unavailable' } };
  }

  const payload = body || {};
  const actionRaw = payload.action || payload.event || payload.type || payload.topic || '';
  const action = typeof actionRaw === 'string' ? actionRaw.toLowerCase().trim() : '';

  console.log(`[Whop:Webhook] Processing webhook action: "${action}"`);

  // Handle ping/test events quickly
  if (action === 'ping' || action === 'test' || !action) {
    return { status: 200, body: { success: true, message: 'Ping received' } };
  }

  const data = payload.data || payload;

  // Extract Whop member identifier
  const whopMemberId =
    data.member_id ||
    data.whop_member_id ||
    data.user_id ||
    data.user?.id ||
    data.membership?.member_id ||
    data.membership?.user_id ||
    data.membership_id ||
    data.membership?.id ||
    data.id ||
    null;

  // Extract email
  const email =
    data.email ||
    data.user?.email ||
    data.membership?.email ||
    data.membership?.user?.email ||
    data.customer?.email ||
    payload.email ||
    null;

  // Extract metadata
  const metadata =
    data.metadata ||
    data.membership?.metadata ||
    data.payment?.metadata ||
    payload.metadata ||
    {};

  const metadataUserId =
    metadata.user_id ||
    metadata.userId ||
    data.supabase_user_id ||
    null;

  const rawTier =
    metadata.tier ||
    data.tier ||
    data.plan?.tier ||
    data.membership?.plan?.tier ||
    null;

  const planId =
    data.plan_id ||
    data.plan?.id ||
    data.membership?.plan_id ||
    null;

  // 1. Locate the Supabase user
  let userId: string | null = null;

  // A. Check Whop member ID first
  if (whopMemberId) {
    userId = await findUserByWhopMemberId(supabase, whopMemberId);
    if (userId) {
      console.log(`[Whop:Webhook] Found user ${userId} by whop_member_id: ${whopMemberId}`);
    }
  }

  // B. Check email if not found
  if (!userId && email) {
    userId = await findUserByEmail(supabase, email);
    if (userId) {
      console.log(`[Whop:Webhook] Found user ${userId} by email: ${email}`);
    }
  }

  // C. Fall back to metadata user_id if supplied during checkout
  if (!userId && metadataUserId && typeof metadataUserId === 'string' && metadataUserId.length > 10) {
    userId = metadataUserId;
    console.log(`[Whop:Webhook] Using user_id ${userId} from checkout metadata`);
  }

  // Handle successful purchase / membership validation events
  const isValidOrPaymentSuccess =
    action === 'membership.went_valid' ||
    action === 'membership_went_valid' ||
    action === 'payment.succeeded' ||
    action === 'payment_succeeded' ||
    action === 'membership.valid' ||
    (action.startsWith('membership') && data.status === 'valid') ||
    action === 'order.completed';

  if (isValidOrPaymentSuccess) {
    if (!userId) {
      console.warn(
        `[Whop:Webhook] Could not resolve Supabase user for action "${action}". whopMemberId=${whopMemberId}, email=${email}`
      );
      return {
        status: 200,
        body: {
          success: false,
          warning: 'User could not be found by member ID, email, or metadata.',
          whopMemberId,
          email,
        },
      };
    }

    const tier = await resolveTier(supabase, rawTier, planId);

    console.log(
      `[Whop:Webhook] Upserting billing_customers for user_id=${userId}, whop_member_id=${whopMemberId}, tier=${tier}, status=active`
    );

    // Upsert into billing_customers matching:
    // INSERT INTO billing_customers (user_id, whop_member_id, tier, status)
    // VALUES (user_id, whop_member_id, 'plus', 'active')
    // ON CONFLICT (user_id) DO UPDATE 
    // SET tier = EXCLUDED.tier, 
    //     status = EXCLUDED.status,
    //     whop_member_id = EXCLUDED.whop_member_id;
    const upsertPayload = {
      user_id: userId,
      whop_member_id: whopMemberId || null,
      tier,
      status: 'active',
    };

    const { error: upsertError } = await supabase
      .from('billing_customers')
      .upsert(upsertPayload, {
        onConflict: 'user_id',
      });

    if (upsertError) {
      console.error('[Whop:Webhook] Supabase upsert error:', upsertError.message);

      // Fallback: check if row exists, then update or insert explicitly
      const { data: existingRow } = await supabase
        .from('billing_customers')
        .select('user_id')
        .eq('user_id', userId)
        .maybeSingle();

      if (existingRow) {
        const { error: updateErr } = await supabase
          .from('billing_customers')
          .update({
            tier,
            status: 'active',
            whop_member_id: whopMemberId || null,
          })
          .eq('user_id', userId);

        if (updateErr) {
          console.error('[Whop:Webhook] Fallback update failed:', updateErr.message);
        }
      } else {
        const { error: insertErr } = await supabase
          .from('billing_customers')
          .insert(upsertPayload);

        if (insertErr) {
          console.error('[Whop:Webhook] Fallback insert failed:', insertErr.message);
        }
      }
    } else {
      console.log(`[Whop:Webhook] Successfully upserted billing_customers row for user ${userId} (tier: ${tier})`);
    }

    // Award monthly plan credits into credit_ledger if plan has monthly_credits configured
    try {
      const { data: planInfo } = await supabase
        .from('billing_plans')
        .select('monthly_credits')
        .eq('tier', tier)
        .maybeSingle();

      if (planInfo?.monthly_credits && planInfo.monthly_credits > 0) {
        await supabase.from('credit_ledger').insert({
          user_id: userId,
          delta: planInfo.monthly_credits,
          reason: 'subscription_payment',
        });
        console.log(`[Whop:Webhook] Awarded ${planInfo.monthly_credits} credits to user ${userId}`);
      }
    } catch (ledgerErr: any) {
      console.warn('[Whop:Webhook] Note on credit ledger grant:', ledgerErr?.message);
    }

    return {
      status: 200,
      body: {
        success: true,
        action,
        userId,
        tier,
        whopMemberId,
        status: 'active',
      },
    };
  }

  // Handle membership cancellation / invalidation events
  const isInvalidOrCanceled =
    action === 'membership.went_invalid' ||
    action === 'membership_went_invalid' ||
    action === 'membership.deleted' ||
    action === 'membership.cancelled' ||
    action === 'membership.canceled';

  if (isInvalidOrCanceled) {
    if (userId) {
      await supabase
        .from('billing_customers')
        .update({ status: 'canceled' })
        .eq('user_id', userId);
      console.log(`[Whop:Webhook] Marked subscription canceled for user ${userId}`);
    } else if (whopMemberId) {
      await supabase
        .from('billing_customers')
        .update({ status: 'canceled' })
        .eq('whop_member_id', whopMemberId);
      console.log(`[Whop:Webhook] Marked subscription canceled for whop_member_id ${whopMemberId}`);
    }

    return {
      status: 200,
      body: {
        success: true,
        action,
        status: 'canceled',
      },
    };
  }

  // Default acknowledgement for other events
  return {
    status: 200,
    body: {
      success: true,
      action,
      message: 'Event acknowledged',
    },
  };
}

/**
 * Express Route Handler for Whop Webhooks.
 * Supports:
 * - membership.went_valid
 * - payment.succeeded
 * - membership.went_invalid / membership.deleted
 */
export async function handleWhopWebhook(req: Request, res: Response): Promise<void> {
  const result = await processWhopWebhook(req.body);
  res.status(result.status).json(result.body);
}
