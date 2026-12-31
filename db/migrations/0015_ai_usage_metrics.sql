-- Speed and cost of each AI call, so the team can see answer times, errors, fallbacks and cost per student.
-- All new columns are nullable: rows logged before this migration simply have no timing or cost.
alter table ai_usage
  add column if not exists provider text,
  add column if not exists ms_total int,
  add column if not exists ms_first_token int,
  add column if not exists ok boolean default true,
  add column if not exists fallback boolean,
  add column if not exists cost_usd_micros bigint;

-- The team console reads every institution's usage by date.
create index if not exists ai_usage_created_idx on ai_usage (created_at);
