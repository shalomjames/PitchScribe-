import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/**
 * Supabase Edge Function: handle-new-user
 * Listens for auth.users insert events or webhooks and automatically inserts a row
 * into public.credit_ledger with delta: 200 and reason: 'signup_trial'.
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

    console.log(`[handle-new-user] Processing signup trial credits for user: ${userId}`);

    // Check if user already has a signup_trial ledger entry (idempotency check using count to avoid maybeSingle multi-row errors)
    const { count, error: checkError } = await supabase
      .from("credit_ledger")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("reason", "signup_trial");

    if (checkError) {
      console.error("[handle-new-user] Error checking existing ledger:", checkError.message);
      return new Response(JSON.stringify({ error: checkError.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if ((count ?? 0) > 0) {
      console.log(`[handle-new-user] User ${userId} already has signup_trial credits (${count}). Skipping.`);
      return new Response(JSON.stringify({ success: true, message: "Already credited" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Insert 200 credits into credit_ledger
    const { error: insertError } = await supabase
      .from("credit_ledger")
      .insert({
        user_id: userId,
        delta: 200,
        reason: "signup_trial",
      });

    if (insertError) {
      console.error("[handle-new-user] Error inserting credit_ledger row:", insertError.message);
      return new Response(JSON.stringify({ error: insertError.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log(`[handle-new-user] Successfully credited 200 signup_trial credits to user ${userId}`);
    return new Response(JSON.stringify({ success: true, credited: 200, userId }), {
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
