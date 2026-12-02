-- VBT autoregulation: the coach switches it on per athlete; the athlete logs
-- a few warm-up sets (load + best-rep velocity) on a main lift and gets a
-- suggestion for the top set. One row per exercise in a session.

alter table public.profiles add column if not exists vbt_enabled boolean not null default false;

create table if not exists public.vbt_checks (
  id uuid primary key default gen_random_uuid(),
  exercise_id uuid not null unique references public.exercises(id) on delete cascade,
  athlete_id uuid not null references public.profiles(id) on delete cascade,
  exercise_inventory_id uuid references public.exercise_inventory(id) on delete set null,
  -- [{ "weight": 120, "velocity": 0.82 }, ...]
  warmups jsonb not null default '[]'::jsonb,
  prescribed_load numeric,
  suggested_load numeric,
  -- 'baseline' (not enough history yet), 'keep', 'increase', 'decrease'
  outcome text,
  phase text,
  -- what the athlete chose: 'used' (took the suggestion) or 'kept'
  decision text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists vbt_checks_athlete_inventory on public.vbt_checks (athlete_id, exercise_inventory_id, created_at desc);

alter table public.vbt_checks enable row level security;

create policy vbt_checks_athlete_all on public.vbt_checks
  for all using (athlete_id = (select auth.uid()))
  with check (athlete_id = (select auth.uid()));

create policy vbt_checks_coach_all on public.vbt_checks
  for all using (athlete_id in (select id from public.profiles where coach_id = (select auth.uid())))
  with check (athlete_id in (select id from public.profiles where coach_id = (select auth.uid())));
