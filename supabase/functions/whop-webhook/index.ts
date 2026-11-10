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
    const body = await req.json().catch(() => ({}));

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

    // Handle successful purchase / membership validation events
    const isValidOrPaymentSuccess =
      action === "membership.went_valid" ||
      action === "membership_went_valid" ||
      action === "payment.succeeded" ||
      action === "payment_succeeded" ||
      action === "membership.valid" ||
      (action.startsWith("membership") && data.status === "valid") ||
      action === "order.completed";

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

      // Award monthly plan credits into credit_ledger if plan has monthly_credits configured
      try {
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
