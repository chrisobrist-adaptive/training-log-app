-- Neighbouring exercises in a training day that share a superset_group are
-- performed as a superset. Null = not supersetted. Copied as-is when a day,
-- week or block is duplicated (groups are only ever compared within a day).
alter table public.exercises add column if not exists superset_group uuid;
