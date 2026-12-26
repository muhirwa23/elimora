-- FSRS forgetting-curve memory state on learner_concepts + persisted "Fix the Tutor's Mistake" exercises.
-- Also applied idempotently at runtime in src/lib/memory/schema.ts.

alter table learner_concepts add column if not exists fsrs_stability double precision;
alter table learner_concepts add column if not exists fsrs_difficulty double precision;
alter table learner_concepts add column if not exists fsrs_reps integer not null default 0;
alter table learner_concepts add column if not exists fsrs_lapses integer not null default 0;
alter table learner_concepts add column if not exists fsrs_state smallint not null default 0;
alter table learner_concepts add column if not exists fsrs_due_at timestamptz;
alter table learner_concepts add column if not exists fsrs_last_review_at timestamptz;
create index if not exists learner_concepts_fsrs_due_idx on learner_concepts(user_id, space_id, fsrs_due_at);

alter table learner_events drop constraint if exists learner_events_kind_check;
alter table learner_events add constraint learner_events_kind_check
  check (kind in ('quiz','exam','practice','flashcard','lesson_check','chat','reteach','lab','mistake_fix'));

create table if not exists mistake_fix_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  space_id uuid not null references spaces(id) on delete cascade,
  concept_key text not null,
  concept_label text not null,
  misconception text not null,
  difficulty text not null default 'medium',
  problem text not null,
  steps jsonb not null,
  error_step_index smallint not null,
  correct_step text not null,
  expected_reasoning text not null,
  graded_at timestamptz,
  selected_step_index smallint,
  explanation text,
  corrected_work text,
  passed boolean,
  explanation_score real,
  feedback text,
  created_at timestamptz not null default now()
);
create index if not exists mistake_fix_user_idx on mistake_fix_exercises(user_id, space_id, created_at desc);
