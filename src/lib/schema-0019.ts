import { db } from "./db";

let ready: Promise<void> | null = null;

/** The SQL of migration 0019, kept equal to db/migrations/0019_setup_timing.sql (a test checks). */
export const SETUP_TIMING_SQL = `-- Course set-up: a lecturer's upload can be got ready for students (a whiteboard lesson, a quiz and flashcards made
-- as soon as it is read), and how long that takes is measured, so "a course set up within 15 minutes" can be checked.
alter table documents add column if not exists ready_at timestamptz;
-- Who asked for the material to be got ready (their name is on the study sets), and whether they asked at upload.
alter table documents add column if not exists prepare_by uuid references users(id) on delete set null;
alter table documents add column if not exists prepare_on_upload boolean not null default false;
-- The first time a study set became ready; edits and remakes leave it alone.
alter table study_sets add column if not exists ready_at timestamptz;
alter table jobs add column if not exists finished_at timestamptz;
create index if not exists documents_prepare_ready_idx on documents (ready_at) where prepare_on_upload;
`;

/**
 * Applies migration 0019 once per server when it hasn't run, because Vercel doesn't run migrations.
 * Every statement in it is idempotent ("if not exists").
 */
export function ensureSetupSchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from information_schema.columns
      where table_schema = current_schema() and (
        (table_name = 'documents' and column_name in ('ready_at', 'prepare_by', 'prepare_on_upload'))
        or (table_name = 'study_sets' and column_name = 'ready_at')
        or (table_name = 'jobs' and column_name = 'finished_at'))`;
    if (row?.n === 5 && (await sql`select to_regclass('documents_prepare_ready_idx') as i`)[0]?.i) return;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(7310948261547019)`;
      await tx.unsafe(SETUP_TIMING_SQL);
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
