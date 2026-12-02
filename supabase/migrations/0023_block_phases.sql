-- Training phase per lift set directly on a block in the program builder
-- (VBT caps its increases by phase), and a deload flag per week (no VBT
-- increases in a deload week).
alter table public.blocks add column if not exists squat_phase text;
alter table public.blocks add column if not exists bench_phase text;
alter table public.blocks add column if not exists deadlift_phase text;
alter table public.weeks add column if not exists is_deload boolean not null default false;
