import { db } from "./db";

let ready: Promise<void> | null = null;

/** The SQL of migration 0026, kept equal to db/migrations/0026_writing.sql (a test checks). */
export const WRITING_SQL = `-- Writing coach: lecturers set writing tasks; students plan, draft and revise with a coach that never writes for
-- them; lecturers get the final text with a plain record of how it was written (time per stage, saved versions,
-- large pastes). Only the student and the course's lecturers can read a student's writing.
create table if not exists writing_tasks (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces(id) on delete cascade,
  title text not null,
  instructions text not null,
  kind text not null check (kind in ('essay','report','lab_report','reflection')),
  min_words int,
  max_words int,
  due_at timestamptz,
  coach_level text not null default 'full' check (coach_level in ('full','feedback','off')),
  rubric jsonb not null default '[]'::jsonb,
  source_document_ids jsonb not null default '[]'::jsonb,
  published boolean not null default false,
  closed boolean not null default false,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists writing_tasks_space_idx on writing_tasks (space_id, created_at desc);

create table if not exists writing_work (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references writing_tasks(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  stage text not null default 'understand' check (stage in ('understand','plan','draft','feedback','submitted')),
  restatement text,
  outline jsonb,
  body text not null default '',
  reflection text,
  feedback_rounds int not null default 0,
  stage_seconds jsonb not null default '{}'::jsonb,
  sessions int not null default 0,
  rev int not null default 0,
  save_device text,
  save_seq bigint,
  saved_at timestamptz,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  late boolean not null default false,
  reopened_at timestamptz,
  mark jsonb,
  marked_by uuid references users(id) on delete set null,
  marked_at timestamptz,
  unique (task_id, user_id)
);
create index if not exists writing_work_user_idx on writing_work (user_id);

create table if not exists writing_versions (
  work_id uuid not null references writing_work(id) on delete cascade,
  seq int not null,
  words int not null,
  body_gz bytea not null,
  created_at timestamptz not null default now(),
  primary key (work_id, seq)
);

create table if not exists writing_events (
  id bigserial primary key,
  work_id uuid not null references writing_work(id) on delete cascade,
  kind text not null check (kind in ('paste','session_start','stage_change','nudge','feedback','submit','reopen')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists writing_events_work_idx on writing_events (work_id, created_at);

create table if not exists writing_messages (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references writing_work(id) on delete cascade,
  role text not null check (role in ('user','coach')),
  stage text not null,
  content text not null,
  extras jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists writing_messages_work_idx on writing_messages (work_id, created_at);
`;

/** Applies migration 0026 once per server when it hasn't run, because Vercel doesn't run migrations. */
export function ensureWritingSchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ t: string | null }[]>`select to_regclass('writing_messages')::text as t`;
    if (row?.t) return;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(7310948261547026)`;
      await tx.unsafe(WRITING_SQL);
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
