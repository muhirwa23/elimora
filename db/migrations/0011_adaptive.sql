-- Adaptive learning: an Elo-style model of each student (src/lib/adaptive), question difficulties learned from the
-- class, predictions kept for measuring the model, and every recommended next step with what came of it.
alter table learner_concepts add column if not exists delta real not null default 0;
alter table learner_concepts add column if not exists delta_n int not null default 0;
alter table learner_concepts add column if not exists wrong_streak int not null default 0;

create table if not exists learner_abilities (
  user_id uuid not null references users(id) on delete cascade,
  space_id uuid not null references spaces(id) on delete cascade,
  theta real not null default 0,
  theta_n int not null default 0,
  graded int not null default 0,
  right_sum real not null default 0,
  model_version text,
  updated_at timestamptz not null default now(),
  primary key (user_id, space_id)
);

create table if not exists learner_item_stats (
  space_id uuid not null references spaces(id) on delete cascade,
  item_ref text not null,
  b real not null,
  n int not null default 0,
  first_tries int not null default 0,
  first_right real not null default 0,
  updated_at timestamptz not null default now(),
  primary key (space_id, item_ref)
);

alter table learner_events add column if not exists item_ref text;
alter table learner_events add column if not exists predicted real;
alter table learner_events add column if not exists base_student real;
alter table learner_events add column if not exists base_item real;
alter table learner_events add column if not exists client_id text;
create unique index if not exists learner_events_client_uq on learner_events(user_id, client_id) where client_id is not null;
create index if not exists learner_events_item_idx on learner_events(user_id, item_ref) where item_ref is not null;

create table if not exists recommendations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  space_id uuid not null references spaces(id) on delete cascade,
  policy_version text not null,
  kind text not null,
  concept_keys text[] not null default '{}',
  reason text not null,
  chosen jsonb not null,
  candidates jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  taken_at timestamptz,
  taken_choice int,
  completed_at timestamptz,
  outcome real
);
create index if not exists recommendations_user_idx on recommendations(user_id, space_id, created_at desc);
create index if not exists recommendations_space_idx on recommendations(space_id, created_at desc);
