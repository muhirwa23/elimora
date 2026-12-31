-- Runs of the cited-answer test set from the team console (/platform/evals). Each case's result is stored under its
-- id in results, so a run can be filled one question per request and a repeated question replaces its result.
create table if not exists eval_runs (
  id uuid primary key default gen_random_uuid(),
  started_by uuid references users(id) on delete set null,
  model text,
  set_names text[] not null default '{}',
  cases int not null default 0,
  results jsonb not null default '{}'::jsonb,
  score jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists eval_runs_created_idx on eval_runs (created_at desc);
