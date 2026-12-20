import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, whop-signature",
};

/**
 * Finds a Supabase user ID by their Whop member ID in billing_customers.
 */
async function findUserByWhopMemberId(
  supabase: any,
  whopMemberId: string
): Promise<string | null> {
  if (!whopMemberId) return null;
  try {
    const { data, error } = await supabase
      .from("billing_customers")
      .select("user_id")
      .eq("whop_member_id", whopMemberId)
      .maybeSingle();

    if (!error && data?.user_id) {
      return data.user_id;
    }
  } catch (err: any) {
    console.warn("[whop-webhook] Error searching billing_customers by whop_member_id:", err?.message);
  }
  return null;
}

/**
 * Finds a Supabase user ID by their email in auth.users via Supabase Admin API.
 */
async function findUserByEmail(
  supabase: any,
  email: string
): Promise<string | null> {
  if (!email || typeof email !== "string") return null;
  const targetEmail = email.toLowerCase().trim();

  try {
    let page = 1;
    const perPage = 1000;
    while (page <= 5) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
      if (error || !data?.users?.length) break;

      const matched = data.users.find(
        (u: any) => u.email && u.email.toLowerCase().trim() === targetEmail
      );
      if (matched) {
        return matched.id;
      }

      if (data.users.length < perPage) break;
      page++;
    }
  } catch (err: any) {
    console.warn("[whop-webhook] Error searching auth.users by email:", err?.message);
  }

  return null;
}

/**
 * Resolves plan tier from metadata, data, or by querying billing_plans with plan ID.
 */
async function resolveTier(
  supabase: any,
  rawTier?: string | null,
  planId?: string | null
): Promise<string> {
  if (rawTier && typeof rawTier === "string" && rawTier.trim().length > 0) {
    return rawTier.toLowerCase().trim();
  }

  if (planId && typeof planId === "string") {
    try {
      const { data: planRow } = await supabase
        .from("billing_plans")
        .select("tier")
        .or(`whop_plan_id.eq.${planId},plan_id.eq.${planId},id.eq.${planId}`)
        .maybeSingle();

      if (planRow?.tier) {
        return planRow.tier.toLowerCase().trim();
      }
    } catch (err: any) {
      console.warn("[whop-webhook] Error looking up plan tier by planId:", err?.message);
    }
  }

  // Default tier for completed purchases when not otherwise specified
  return "plus";
}

/**
 * Whop webhook signature verification (Standard Webhooks spec).
 * Signature = base64(HMAC-SHA256(key=UTF8(whole ws_ secret incl. prefix),
 *   `${webhook-id}.${webhook-timestamp}.${rawBody}`)), header `v1,<sig>`.
 * Timestamps skewed >5 minutes are rejected.
 */
async function verifyWhopSignature(
  rawBody: string,
  webhookId: string | null,
  webhookTimestamp: string | null,
  webhookSignature: string | null,
  secret: string
): Promise<boolean> {
  if (!rawBody || !webhookId || !webhookTimestamp || !webhookSignature || !secret) return false;
  const ts = Number(webhookTimestamp);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${webhookId}.${webhookTimestamp}.${rawBody}`)
  );
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));

  for (const cand of webhookSignature.split(/\s+/).filter(Boolean)) {
    const sig = cand.startsWith("v1,") ? cand.slice(3) : cand;
    if (sig.length !== expected.length) continue;
    let diff = 0;
    for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
    if (diff === 0) return true;
  }
  return false;
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey =
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
      Deno.env.get("SUPABASE_SECRET_KEY") ||
      "";

    if (!supabaseUrl || !supabaseServiceKey) {
      console.error("[whop-webhook] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
      return new Response(JSON.stringify({ error: "Server configuration error" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const rawBody = await req.text().catch(() => "");
    const webhookSecret = Deno.env.get("WHOP_WEBHOOK_SECRET") ?? "";
    if (webhookSecret) {
      const valid = await verifyWhopSignature(
        rawBody,
        req.headers.get("webhook-id"),
        req.headers.get("webhook-timestamp"),
        req.headers.get("webhook-signature"),
        webhookSecret
      );
      if (!valid) {
        console.warn("[whop-webhook] Rejected request with invalid/missing signature.");
        return new Response(JSON.stringify({ success: false, error: "Invalid webhook signature" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    } else {
      console.warn("[whop-webhook] WHOP_WEBHOOK_SECRET not set; accepting unverified webhook (set it in production).");
    }

    let body: any = {};
    try { body = JSON.parse(rawBody); } catch { body = {}; }

    const actionRaw = body.action || body.event || body.type || body.topic || "";
    const action = typeof actionRaw === "string" ? actionRaw.toLowerCase().trim() : "";

    console.log(`[whop-webhook] Received webhook action: "${action}"`);

    // Handle ping/test events
    if (action === "ping" || action === "test" || !action) {
      return new Response(JSON.stringify({ success: true, message: "Ping received" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const data = body.data || body;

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
      body.email ||
      null;

    // Extract metadata
    const metadata =
      data.metadata ||
      data.membership?.metadata ||
      data.payment?.metadata ||
      body.metadata ||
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
        console.log(`[whop-webhook] Found user ${userId} by whop_member_id: ${whopMemberId}`);
      }
    }

    // B. Check email if not found
    if (!userId && email) {
      userId = await findUserByEmail(supabase, email);
      if (userId) {
        console.log(`[whop-webhook] Found user ${userId} by email: ${email}`);
      }
    }

    // C. Fall back to metadata user_id if supplied during checkout
    if (!userId && metadataUserId && typeof metadataUserId === "string" && metadataUserId.length > 10) {
      userId = metadataUserId;
      console.log(`[whop-webhook] Using user_id ${userId} from checkout metadata`);
    }

    // --- Idempotency: duplicate deliveries must not re-apply state changes ---
    const membershipStatusRaw = String(data.status || data.membership?.status || body.status || "").toLowerCase();
    const dedupKey =
      req.headers.get("webhook-id") ||
      body.id ||
      `${action}:${whopMemberId || email || ""}:${data.id || data.membership_id || data.membership?.id || data.payment?.id || ""}`;
    if (dedupKey && dedupKey !== ":") {
      try {
        const { error: dedupError } = await supabase.from("whop_webhook_events").insert({
          event_key: String(dedupKey).slice(0, 300),
          user_id: userId,
          action,
        });
        if (dedupError && (dedupError.code === "23505" || /duplicate|unique/i.test(dedupError.message || ""))) {
          console.log(`[whop-webhook] Duplicate event ignored: ${dedupKey}`);
          return new Response(JSON.stringify({ success: true, duplicate: true, action }), {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        if (dedupError) console.warn("[whop-webhook] dedup insert skipped:", dedupError.message);
      } catch (dedupErr: any) {
        console.warn("[whop-webhook] dedup check failed (continuing):", dedupErr?.message);
      }
    }

    // Trial-ending-soon notices are informational; the app server's reminder
    // sweep (jobs.sendTrialReminders) owns the actual email send.
    if (action.includes("trial") && (action.includes("ending") || action.includes("will_end") || action.includes("ending_soon"))) {
      return new Response(JSON.stringify({ success: true, action, trial_ending_soon: true }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Handle successful purchase / membership validation events
    const isValidOrPaymentSuccess =
      action === "membership.went_valid" ||
      action === "membership_went_valid" ||
      action === "membership.activated" ||
      action === "membership_activated" ||
      action === "payment.succeeded" ||
      action === "payment_succeeded" ||
      action === "membership.valid" ||
      (action.startsWith("membership") && (data.status === "valid" || membershipStatusRaw === "valid")) ||
      action === "order.completed";

    const hasTrialWindow = !!(
      data.trial_ends_at || data.trial_end || data.membership?.trial_ends_at || data.membership?.trial_end
    );
    const isTrialStart =
      !["active", "valid"].includes(membershipStatusRaw) &&
      (membershipStatusRaw === "trialing" ||
        membershipStatusRaw.includes("trial") ||
        data.trialing === true ||
        data.is_trial === true ||
        metadata.trial === true ||
        metadata.is_trial === true ||
        hasTrialWindow);

    if (isValidOrPaymentSuccess) {
      if (!userId) {
        console.warn(
          `[whop-webhook] Could not resolve Supabase user for action "${action}". whopMemberId=${whopMemberId}, email=${email}`
        );
        return new Response(
          JSON.stringify({
            success: false,
            warning: "User could not be found by member ID, email, or metadata.",
            whopMemberId,
            email,
          }),
          {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          }
        );
      }

      const tier = await resolveTier(supabase, rawTier, planId);

      // Trial activation: entitlement only — no paid tier activation, no credits.
      if (isTrialStart) {
        const { data: existing } = await supabase
          .from("billing_customers")
          .select("status, trial_started_at, trial_ends_at")
          .eq("user_id", userId)
          .maybeSingle();
        const alreadyTrialing =
          existing &&
          String(existing.status || "").toLowerCase() === "trialing" &&
          existing.trial_ends_at;
        const nowIso = new Date().toISOString();
        const trialPayload: Record<string, any> = {
          user_id: userId,
          whop_member_id: whopMemberId || null,
          tier,
          status: "trialing",
          trial_started_at: alreadyTrialing ? existing.trial_started_at : nowIso,
          trial_ends_at: alreadyTrialing
            ? existing.trial_ends_at
            : new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
          trial_plan_tier: tier,
        };
        if (!alreadyTrialing) {
          trialPayload.trial_success_count = 0;
          trialPayload.trial_reserved_count = 0;
          trialPayload.trial_reminder_sent_at = null;
        }
        const { error: trialErr } = await supabase
          .from("billing_customers")
          .upsert(trialPayload, { onConflict: "user_id" });
        if (trialErr) {
          console.error("[whop-webhook] Trial upsert failed:", trialErr.message);
          const { error: fbErr } = await supabase
            .from("billing_customers")
            .upsert(
              { user_id: userId, whop_member_id: whopMemberId || null, tier, status: "trialing" },
              { onConflict: "user_id" }
            );
          if (fbErr) {
            return new Response(JSON.stringify({ success: false, error: "Failed to record trial" }), {
              status: 500,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
        }
        console.log(`[whop-webhook] Trial activated for user ${userId} (tier=${tier}, ends=${trialPayload.trial_ends_at})`);
        return new Response(
          JSON.stringify({ success: true, action, userId, tier, whopMemberId, status: "trialing", trialEndsAt: trialPayload.trial_ends_at }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      console.log(
        `[whop-webhook] Upserting billing_customers for user_id=${userId}, whop_member_id=${whopMemberId}, tier=${tier}, status=active`
      );

      // Upsert into billing_customers
      const upsertPayload = {
        user_id: userId,
        whop_member_id: whopMemberId || null,
        tier,
        status: "active",
      };

      const { error: upsertError } = await supabase
        .from("billing_customers")
        .upsert(upsertPayload, {
          onConflict: "user_id",
        });

      if (upsertError) {
        console.error("[whop-webhook] Supabase upsert error:", upsertError.message);

        // Fallback update or insert
        const { data: existingRow } = await supabase
          .from("billing_customers")
          .select("user_id")
          .eq("user_id", userId)
          .maybeSingle();

        if (existingRow) {
          await supabase
            .from("billing_customers")
            .update({
              tier,
              status: "active",
              whop_member_id: whopMemberId || null,
            })
            .eq("user_id", userId);
        } else {
          await supabase.from("billing_customers").insert(upsertPayload);
        }
      } else {
        console.log(`[whop-webhook] Successfully upserted billing_customers row for user ${userId} (tier: ${tier})`);
      }

      // Award monthly plan credits ONLY on a real payment event (avoid double-award
      // when Whop sends both membership-activated and payment.succeeded per charge).
      try {
        const isPaymentEvent = action === "payment.succeeded" || action === "payment_succeeded";
        if (!isPaymentEvent) {
          console.log(`[whop-webhook] Membership valid (no payment event); monthly credits wait for payment.succeeded.`);
        } else {
        const { data: planInfo } = await supabase
          .from("billing_plans")
          .select("monthly_credits")
          .eq("tier", tier)
          .maybeSingle();

        if (planInfo?.monthly_credits && planInfo.monthly_credits > 0) {
          await supabase.from("credit_ledger").insert({
            user_id: userId,
            delta: planInfo.monthly_credits,
            reason: "subscription_payment",
          });
          console.log(`[whop-webhook] Awarded ${planInfo.monthly_credits} credits to user ${userId}`);
        }
        }
      } catch (ledgerErr: any) {
        console.warn("[whop-webhook] Note on credit ledger grant:", ledgerErr?.message);
      }

      return new Response(
        JSON.stringify({
          success: true,
          action,
          userId,
          tier,
          whopMemberId,
          status: "active",
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // Handle membership cancellation / invalidation events
    const isInvalidOrCanceled =
      action === "membership.went_invalid" ||
      action === "membership_went_invalid" ||
      action === "membership.deleted" ||
      action === "membership.cancelled" ||
      action === "membership.canceled";

    if (isInvalidOrCanceled) {
      if (userId) {
        await supabase
          .from("billing_customers")
          .update({ status: "canceled" })
          .eq("user_id", userId);
      } else if (whopMemberId) {
        await supabase
          .from("billing_customers")
          .update({ status: "canceled" })
          .eq("whop_member_id", whopMemberId);
      }

      return new Response(
        JSON.stringify({
          success: true,
          action,
          status: "canceled",
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        action,
        message: "Event acknowledged",
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err: any) {
    console.error("[whop-webhook] Unexpected error:", err);
    return new Response(
      JSON.stringify({ error: err?.message || "Internal server error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
