-- Reporting queries for public.app_events (paste into Supabase SQL editor).
-- Event names: credits_prompt_shown, credits_plan_tapped, pricing_screen_opened,
-- checkout_opened, checkout_completed, credits_prompt_dismissed.
-- Properties: trigger, tier, source, mode, sale_active (booleans/strings only).

-- (a) Counts per event per day (last 30 days)
select
  (created_at at time zone 'Africa/Kigali')::date as day,
  event,
  count(*) as events,
  count(distinct user_id) as users
from public.app_events
where created_at >= now() - interval '30 days'
group by 1, 2
order by 1 desc, 3 desc;

-- (b) Funnel, last 7 days: prompt seen -> plan tapped -> checkout opened -> completed
-- (distinct users per stage; a user counts in a stage if they fired that event in-window)
with stages as (
  select
    event,
    count(distinct user_id) as users
  from public.app_events
  where created_at >= now() - interval '7 days'
    and event in ('credits_prompt_shown', 'credits_plan_tapped', 'checkout_opened', 'checkout_completed')
  group by event
)
select
  (select users from stages where event = 'credits_prompt_shown') as saw_prompt_users,
  (select users from stages where event = 'credits_plan_tapped') as tapped_users,
  (select users from stages where event = 'checkout_opened') as checkout_users,
  (select users from stages where event = 'checkout_completed') as completed_users;

-- (c) Which credits-prompt trigger leads to the most plan taps (last 30 days)
select
  coalesce(properties->>'trigger', '(unknown)') as trigger,
  count(distinct user_id) filter (where event = 'credits_prompt_shown') as shown_users,
  count(distinct user_id) filter (where event = 'credits_plan_tapped') as tapped_users
from public.app_events
where created_at >= now() - interval '30 days'
  and event in ('credits_prompt_shown', 'credits_plan_tapped')
group by 1
order by tapped_users desc;

-- (d) Sale vs non-sale conversion (checkout_opened -> checkout_completed, distinct users)
select
  coalesce(properties->>'sale_active', '(unset)') as sale_active,
  count(distinct user_id) filter (where event = 'checkout_opened') as opened_users,
  count(distinct user_id) filter (where event = 'checkout_completed') as completed_users
from public.app_events
where created_at >= now() - interval '90 days'
  and event in ('checkout_opened', 'checkout_completed')
group by 1
order by 1;
