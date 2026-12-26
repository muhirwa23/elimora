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

let ready: Promise<void> | null = null;

/**
 * Creates the learner memory tables once per server (every statement is "if not exists"), because a host like
 * Vercel doesn't run migrations on its own.
 */
export function ensureMemorySchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ ok: boolean }[]>`select to_regclass('learner_profiles') is not null as ok`;
    if (!row?.ok) await sql.unsafe(MEMORY_SCHEMA_SQL);
    // Migration 0010: lab answers are a kind of event too.
    const [kind] = await sql<{ def: string }[]>`
      select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'learner_events'::regclass and conname = 'learner_events_kind_check'`;
    if (!kind || !/'lab'/.test(kind.def)) await sql.unsafe(LAB_KIND_SQL);
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
