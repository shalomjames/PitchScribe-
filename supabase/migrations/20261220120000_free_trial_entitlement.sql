-- Migration: 3-day free trial entitlement (replaces new-user signup credits)
--
-- New users no longer receive 200 signup credits. Instead, a card-backed
-- Whop trial (configured on the Whop variants, trial_period_days=3) creates
-- a trialing billing_customers row via webhook, and the server enforces:
--   * 72-hour expiry from trial activation
--   * max 7 *successful* transcriptions (separate counter, not credits)
--   * max 60 seconds per song (enforced in server code via tier limits)
-- Existing credit balances / ledger rows are NOT touched by this migration.
-- Existing paying customers (status='active') are unaffected.
--
-- Apply BEFORE deploying the accompanying server code.

-- ---------------------------------------------------------------------------
-- 0. Widen billing_customers_status_check (live DB only allows active/inactive;
--    code writes 'trialing' and 'canceled' — verified exhaustively across
--    server + edge functions: those are the only two new values ever written.
--    Existing rows (active/inactive) remain valid under the widened check.
--    NOTE: this section alone is safe to apply at any time; sections 1-4
--    (esp. the signup-credit trigger retirement in §4) should be applied in
--    the deploy window, once the server code and Whop trial are ready.)
-- ---------------------------------------------------------------------------
ALTER TABLE public.billing_customers
  DROP CONSTRAINT IF EXISTS billing_customers_status_check;
ALTER TABLE public.billing_customers
  ADD CONSTRAINT billing_customers_status_check
  CHECK (status IN ('active','inactive','trialing','canceled'));

-- ---------------------------------------------------------------------------
-- 1. Trial entitlement columns on billing_customers
-- ---------------------------------------------------------------------------
ALTER TABLE public.billing_customers
  ADD COLUMN IF NOT EXISTS trial_started_at    timestamptz,
  ADD COLUMN IF NOT EXISTS trial_ends_at       timestamptz,
  ADD COLUMN IF NOT EXISTS trial_plan_tier     text,
  ADD COLUMN IF NOT EXISTS trial_success_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS trial_reserved_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS trial_reminder_sent_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_billing_customers_trial_reminder
  ON public.billing_customers (trial_ends_at)
  WHERE status = 'trialing' AND trial_reminder_sent_at IS NULL;

-- ---------------------------------------------------------------------------
-- 2. Webhook idempotency log (duplicate deliveries must not double-apply)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.whop_webhook_events (
  event_key  text PRIMARY KEY,
  user_id    uuid NULL,
  action     text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.whop_webhook_events ENABLE ROW LEVEL SECURITY;
-- No permissive policies: only the service role (used by webhook handlers) writes here.

-- ---------------------------------------------------------------------------
-- 3. Atomic trial slot RPCs (server enforces via these; no client access needed
--    beyond service role because EXECUTE is granted to service_role only below)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reserve_trial_transcription(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  updated int;
BEGIN
  UPDATE public.billing_customers
  SET trial_reserved_count = trial_reserved_count + 1
  WHERE user_id = p_user_id
    AND status = 'trialing'
    AND trial_ends_at IS NOT NULL
    AND trial_ends_at > now()
    AND (trial_success_count + trial_reserved_count) < 7;
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN updated > 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_trial_transcription(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.billing_customers
  SET trial_success_count = trial_success_count + 1,
      trial_reserved_count = GREATEST(trial_reserved_count - 1, 0)
  WHERE user_id = p_user_id
    AND status = 'trialing'
    AND trial_reserved_count > 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_trial_reservation(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.billing_customers
  SET trial_reserved_count = GREATEST(trial_reserved_count - 1, 0)
  WHERE user_id = p_user_id
    AND status = 'trialing'
    AND trial_reserved_count > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_trial_transcription(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_trial_transcription(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.release_trial_reservation(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reserve_trial_transcription(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_trial_transcription(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_trial_reservation(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Stop granting signup credits to NEW users (existing balances preserved;
--    the unique signup_trial index/ledger history is left untouched)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user_signup_credits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- 2026-12-20: 200-credit signup grant retired. New users get the
  -- card-backed 3-day Whop trial entitlement instead (see webhook handler).
  -- Existing credit_ledger rows/balances are intentionally untouched.
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.handle_new_user_signup_credits() IS
  'Retired 2026-12-20: new users receive the 3-day Whop trial entitlement, not signup credits. Existing balances preserved.';
