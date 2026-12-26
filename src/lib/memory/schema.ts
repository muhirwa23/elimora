import { db } from "../db";

/** The same statements as db/migrations/0009_learner_memory.sql (a test keeps the two equal). */
export const MEMORY_SCHEMA_SQL = `-- Learner memory: what the tutor remembers about each student, per class, tied to concepts in the class material.
-- The app also creates these at first use (src/lib/memory/schema.ts), because Vercel doesn't run migrations.

create table if not exists learner_concepts (
  user_id uuid not null references users(id) on delete cascade,
  space_id uuid not null references spaces(id) on delete cascade,
  concept_key text not null,          -- normalised label, used to match the same idea across quizzes, cards and lessons
  label text not null,
  mastery real not null default 0.5,  -- 0..1 moving estimate
  attempts int not null default 0,
  correct int not null default 0,
  wrong int not null default 0,
  repeat_wrong int not null default 0, -- wrong again on the try straight after a wrong one
  streak int not null default 0,       -- right in a row
  asked int not null default 0,        -- chat questions about it
  last_outcome real,
  last_seen_at timestamptz,
  interval_days real not null default 0,
  next_review_at timestamptz,
  misconception text,                  -- the exact mistake last made, from the student's own answer
  misconception_event_id bigint,
  misconception_at timestamptz,
  helped text,                         -- what was followed by a right answer after a mistake
  helped_event_id bigint,
  updated_at timestamptz not null default now(),
  primary key (user_id, space_id, concept_key)
);
create index if not exists learner_concepts_space_idx on learner_concepts(space_id, concept_key);
create index if not exists learner_concepts_due_idx on learner_concepts(user_id, space_id, next_review_at);

create table if not exists learner_events (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  space_id uuid not null references spaces(id) on delete cascade,
  concept_key text not null,
  label text not null,
  kind text not null check (kind in ('quiz','exam','practice','flashcard','lesson_check','chat','reteach')),
  outcome real,                        -- 0..1, null for exposures (a question asked, a reteach given)
  variant text check (variant in ('personal','default','holdout')),
  detail jsonb not null default '{}'::jsonb,
  source_type text,                    -- attempt | study_set | chat_message | practice
  source_id text,
  created_at timestamptz not null default now()
);
create index if not exists learner_events_user_idx on learner_events(user_id, space_id, created_at desc);
create index if not exists learner_events_concept_idx on learner_events(space_id, concept_key, user_id, created_at);
create index if not exists learner_events_age_idx on learner_events(created_at);

create table if not exists learner_profiles (
  user_id uuid primary key references users(id) on delete cascade,
  style text check (style in ('steps','examples','short','visual')),
  pace text check (pace in ('slower','normal','faster')),
  paused boolean not null default false,
  updated_at timestamptz not null default now()
);
`;

/** The same statements as db/migrations/0010_lab_memory.sql. */
export const LAB_KIND_SQL = `alter table learner_events drop constraint if exists learner_events_kind_check;
alter table learner_events add constraint learner_events_kind_check
  check (kind in ('quiz','exam','practice','flashcard','lesson_check','chat','reteach','lab'));`;

/** The same statements as db/migrations/0011_adaptive.sql (a test keeps the two equal). */
export const ADAPTIVE_SQL = `-- Adaptive learning: an Elo-style model of each student (src/lib/adaptive), question difficulties learned from the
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
`;

/** The same statements as db/migrations/0013_fsrs_and_mistake_fix.sql (a test keeps the two equal). */
export const FSRS_AND_MISTAKE_FIX_SQL = `-- FSRS forgetting-curve memory state on learner_concepts + persisted "Fix the Tutor's Mistake" exercises.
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
`;

let ready: Promise<void> | null = null;

/**
 * Creates the learner memory tables once per server (every statement is "if not exists"), because a host like
 * Vercel doesn't run migrations on its own.
 */
// Unique deterministic 64-bit lock key serializing concurrent cold-start runtime DDL.
const MEMORY_SCHEMA_LOCK_KEY = "7310948261547019";

async function memorySchemaCurrent(sql: ReturnType<typeof db>): Promise<boolean> {
  const [state] = await sql<{
    profiles: boolean;
    recommendations: boolean;
    mistakeFix: boolean;
    fsrsCol: boolean;
    kindDef: string | null;
  }[]>`
    select
      to_regclass('learner_profiles') is not null as profiles,
      to_regclass('recommendations') is not null as recommendations,
      to_regclass('mistake_fix_exercises') is not null as mistake_fix,
      exists (
        select 1 from information_schema.columns
        where table_schema = current_schema()
          and table_name = 'learner_concepts'
          and column_name = 'fsrs_stability'
      ) as fsrs_col,
      (
        select pg_get_constraintdef(oid)
        from pg_constraint
        where conrelid = to_regclass('learner_events')
          and conname = 'learner_events_kind_check'
      ) as kind_def`;
  return Boolean(
    state?.profiles &&
      state.recommendations &&
      state.mistakeFix &&
      state.fsrsCol &&
      state.kindDef &&
      /'lab'/.test(state.kindDef) &&
      /'mistake_fix'/.test(state.kindDef),
  );
}

export function ensureMemorySchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    if (await memorySchemaCurrent(sql)) return;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(${MEMORY_SCHEMA_LOCK_KEY}::bigint)`;
      const [row] = await tx<{ ok: boolean }[]>`select to_regclass('learner_profiles') is not null as ok`;
      if (!row?.ok) await tx.unsafe(MEMORY_SCHEMA_SQL);
      // Migration 0010: lab answers are a kind of event too.
      const [kind] = await tx<{ def: string }[]>`
        select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'learner_events'::regclass and conname = 'learner_events_kind_check'`;
      if (!kind || !/'lab'/.test(kind.def)) await tx.unsafe(LAB_KIND_SQL);
      // Migration 0011: adaptive learning.
      const [adaptive] = await tx<{ ok: boolean }[]>`select to_regclass('recommendations') is not null as ok`;
      if (!adaptive?.ok) await tx.unsafe(ADAPTIVE_SQL);
      // Migration 0013: FSRS forgetting-curve memory state + Fix the Tutor's Mistake exercises.
      const [mf] = await tx<{ ok: boolean }[]>`select to_regclass('mistake_fix_exercises') is not null as ok`;
      const [fsrsCol] = await tx<{ ok: boolean }[]>`
        select exists (
          select 1 from information_schema.columns
          where table_schema = current_schema() and table_name = 'learner_concepts' and column_name = 'fsrs_stability'
        ) as ok`;
      const [mfKind] = await tx<{ def: string }[]>`
        select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'learner_events'::regclass and conname = 'learner_events_kind_check'`;
      if (!mf?.ok || !fsrsCol?.ok || !mfKind || !/'mistake_fix'/.test(mfKind.def)) {
        await tx.unsafe(FSRS_AND_MISTAKE_FIX_SQL);
      }
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
