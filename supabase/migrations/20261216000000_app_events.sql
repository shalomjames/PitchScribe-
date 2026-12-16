-- Migration: app_events — minimal product analytics (pricing funnel instrumentation).
-- Privacy: only event name + small typed properties (trigger/tier/source/sale_active).
-- No emails, names, file names, song titles, payment details, or free text are stored.
-- Read access is intentionally absent for clients: read aggregates from the Supabase
-- dashboard (SQL editor / table editor, service role) — see docs/analytics-queries.sql.

create table if not exists public.app_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  event text not null,
  properties jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  -- Keep payloads tiny: well under 2 KB of stored JSON per row.
  constraint app_events_properties_size check (pg_column_size(properties) < 2048),
  constraint app_events_event_length check (char_length(event) between 1 and 64)
);

create index if not exists app_events_event_created_idx
  on public.app_events (event, created_at);

alter table public.app_events drop constraint if exists app_events_event_length;
alter table public.app_events
  add constraint app_events_event_length check (char_length(event) between 1 and 64);

alter table public.app_events enable row level security;

-- Least privilege: clients get INSERT only (revoke everything else, including any
-- defaults). Reads happen only via the dashboard / service role.
revoke all on public.app_events from anon, authenticated;
grant insert on public.app_events to authenticated;

-- Signed-in users may insert only their own events. No select/update/delete policies
-- are granted to clients, so rows cannot be read or tampered with from the app.
drop policy if exists app_events_insert_own on public.app_events;
create policy app_events_insert_own
  on public.app_events
  for insert
  to authenticated
  with check (auth.uid() = user_id);
