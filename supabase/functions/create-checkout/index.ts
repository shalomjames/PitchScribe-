import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing Authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const token = authHeader.replace("Bearer ", "");
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY") || "";
    const whopApiKey = Deno.env.get("WHOP_API_KEY") ?? "";

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Verify user identity from JWT
    const { data: { user }, error: userError } = await supabase.auth.getUser(token);
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => ({}));
    const tier = body.tier;

    if (!tier) {
      return new Response(JSON.stringify({ error: "Missing plan tier" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Check if user is already actively subscribed
    const { data: customer } = await supabase
      .from("billing_customers")
      .select("status, tier")
      .eq("user_id", user.id)
      .maybeSingle();

    if (customer && customer.status === "active") {
      return new Response(JSON.stringify({ error: "already_subscribed" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Look up plan details from billing_plans
    const { data: plan, error: planError } = await supabase
      .from("billing_plans")
      .select("*")
      .eq("tier", tier)
      .maybeSingle();

    if (planError || !plan) {
      return new Response(JSON.stringify({ error: "Plan not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const planId = plan.whop_plan_id || plan.plan_id || plan.id;

    // Call Whop to create a checkout configuration with redirect_url
    const res = await fetch("https://api.whop.com/api/v1/checkout_configurations", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${whopApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        plan_id: planId,
        metadata: {
          user_id: user.id,
          tier: tier,
        },
        redirect_url: "https://pitchscribe.art?checkout=success",
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error("[create-checkout] Whop checkout error:", errText);
      return new Response(JSON.stringify({ error: "Failed to create checkout configuration" }), {
        status: res.status,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const whopData = await res.json().catch(() => ({}));
    const checkoutUrl = whopData.purchase_url || whopData.url;
    const checkoutConfigurationId = whopData.id || whopData.checkout_configuration_id || null;

    return new Response(JSON.stringify({ url: checkoutUrl, checkoutConfigurationId }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("[create-checkout] Unexpected error:", err);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
