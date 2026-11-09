-- Migration: Automatically award 200 free signup trial credits to new users
-- Triggered on INSERT to auth.users

-- 1. Create the trigger function with SECURITY DEFINER so it has permission to insert into public.credit_ledger
CREATE OR REPLACE FUNCTION public.handle_new_user_signup_credits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Check if signup_trial has already been awarded to avoid duplicate credits
  IF NOT EXISTS (
    SELECT 1 FROM public.credit_ledger
    WHERE user_id = NEW.id AND reason = 'signup_trial'
  ) THEN
    INSERT INTO public.credit_ledger (user_id, delta, reason)
    VALUES (NEW.id, 200, 'signup_trial');
  END IF;

  RETURN NEW;
END;
$$;

-- 2. Ensure trigger idempotency
DROP TRIGGER IF EXISTS on_auth_user_created_signup_credits ON auth.users;

-- 3. Attach trigger to auth.users
CREATE TRIGGER on_auth_user_created_signup_credits
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user_signup_credits();

COMMENT ON FUNCTION public.handle_new_user_signup_credits() IS 'Automatically awards 200 signup trial credits into credit_ledger on new user registration.';
