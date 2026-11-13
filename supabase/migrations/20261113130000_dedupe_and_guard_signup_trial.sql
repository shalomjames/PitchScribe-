-- Migration: Deduplicate existing signup_trial credits and enforce atomic DB-level uniqueness

-- 1. Remove any duplicate signup_trial rows per user, preserving the earliest row
WITH ranked_trials AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY user_id
      ORDER BY created_at ASC, id ASC
    ) AS rn
  FROM public.credit_ledger
  WHERE reason = 'signup_trial'
)
DELETE FROM public.credit_ledger cl
USING ranked_trials rt
WHERE cl.id = rt.id
  AND rt.rn > 1;

-- 2. Enforce at the database level that each user can have at most ONE signup_trial entry
CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_ledger_unique_signup_trial
  ON public.credit_ledger (user_id)
  WHERE reason = 'signup_trial';

-- 3. Make the signup trigger insert a single atomic operation
CREATE OR REPLACE FUNCTION public.handle_new_user_signup_credits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.credit_ledger (user_id, delta, reason)
  SELECT NEW.id, 200, 'signup_trial'
  WHERE NOT EXISTS (
    SELECT 1 FROM public.credit_ledger
    WHERE user_id = NEW.id AND reason = 'signup_trial'
  )
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;
