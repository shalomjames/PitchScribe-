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
    const action = body.action;

    // Lookup user's billing record
    const { data: customer, error: custError } = await supabase
      .from("billing_customers")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();

    if (custError) {
      console.error("[manage-subscription] DB lookup error:", custError);
      return new Response(JSON.stringify({ error: "Database error" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!customer) {
      return new Response(JSON.stringify({ has_plan: false }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Lookup plan details from billing_plans
    let plan = null;
    if (customer.tier) {
      const { data: planData } = await supabase
        .from("billing_plans")
        .select("name, price_cents, monthly_credits")
        .eq("tier", customer.tier)
        .maybeSingle();
      plan = planData;
    }

    const membershipId = customer.whop_membership_id || customer.whop_member_id;

    if (action === "status") {
      return new Response(JSON.stringify({
        has_plan: customer.status === "active",
        status: customer.status,
        tier: customer.tier,
        plan_name: plan?.name ?? customer.tier,
        price_cents: plan?.price_cents ?? null,
        monthly_credits: plan?.monthly_credits ?? null,
        cancel_at_period_end: Boolean(customer.cancel_at_period_end),
        renewal_period_end: customer.current_period_end ?? null,
      }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!membershipId) {
      return new Response(JSON.stringify({ error: "No active membership found" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "cancel") {
      // Whop Cancel Membership at Period End
      const res = await fetch(`https://api.whop.com/api/v1/memberships/${membershipId}/cancel`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${whopApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          cancel_at_period_end: true,
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        console.error("[manage-subscription] Whop cancel error:", errText);
        return new Response(JSON.stringify({ error: "Failed to cancel membership in Whop" }), {
          status: res.status,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const whopData = await res.json().catch(() => ({}));
      const renewalEnd = whopData.renewal_period_end ?? customer.current_period_end;

      await supabase
        .from("billing_customers")
        .update({
          cancel_at_period_end: true,
          current_period_end: renewalEnd,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", user.id);

      return new Response(JSON.stringify({
        has_plan: true,
        status: "active",
        tier: customer.tier,
        plan_name: plan?.name ?? customer.tier,
        price_cents: plan?.price_cents ?? null,
        monthly_credits: plan?.monthly_credits ?? null,
        cancel_at_period_end: true,
        renewal_period_end: renewalEnd,
      }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "resume") {
      // Whop Uncancel Membership endpoint
      const res = await fetch(`https://api.whop.com/api/v1/memberships/${membershipId}/uncancel`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${whopApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      });

      if (!res.ok) {
        const errText = await res.text();
        console.error("[manage-subscription] Whop uncancel error:", errText);
        return new Response(JSON.stringify({ error: "Failed to uncancel membership in Whop" }), {
          status: res.status,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const whopData = await res.json().catch(() => ({}));
      const renewalEnd = whopData.renewal_period_end ?? customer.current_period_end;

      await supabase
        .from("billing_customers")
        .update({
          cancel_at_period_end: false,
          current_period_end: renewalEnd,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", user.id);

      return new Response(JSON.stringify({
        has_plan: true,
        status: "active",
        tier: customer.tier,
        plan_name: plan?.name ?? customer.tier,
        price_cents: plan?.price_cents ?? null,
        monthly_credits: plan?.monthly_credits ?? null,
        cancel_at_period_end: false,
        renewal_period_end: renewalEnd,
      }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Invalid action" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("[manage-subscription] Unexpected error:", err);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
