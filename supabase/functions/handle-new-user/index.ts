import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/**
 * Supabase Edge Function: handle-new-user
 * Formerly granted 200 signup_trial credits. As of 2026-12-20 new users get
 * the 3-day Whop trial entitlement instead; this handler is now a no-op
 * acknowledgement (existing balances untouched). Kept for webhook compatibility.
 */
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
      console.error("[handle-new-user] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
      return new Response(JSON.stringify({ error: "Server configuration error" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    const payload = await req.json().catch(() => ({}));

    // Webhooks send the inserted record in payload.record or payload.user
    const record = payload.record || payload.user || payload;
    const userId = record.id;

    if (!userId || typeof userId !== "string") {
      return new Response(JSON.stringify({ error: "Missing user id in payload" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 2026-12-20: signup credit grant retired. New users receive the
    // card-backed 3-day Whop trial entitlement instead (activated by the
    // whop-webhook function on membership trial start). Existing balances
    // in credit_ledger are intentionally untouched.
    console.log(`[handle-new-user] New user ${userId}: no signup credits (trial entitlement model)`);
    return new Response(JSON.stringify({ success: true, credited: 0, reason: "trial_entitlement", userId }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("[handle-new-user] Unexpected error:", err?.message);
    return new Response(JSON.stringify({ error: err?.message || "Internal server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
