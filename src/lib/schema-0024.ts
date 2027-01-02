import { db } from "./db";

let ready: Promise<void> | null = null;

/** The SQL of migration 0024, kept equal to db/migrations/0024_exam_integrity.sql (a test checks). */
export const EXAM_INTEGRITY_SQL = `-- Exam integrity: how often a student left the exam page, copied or pasted text while taking a lecturer's exam.
-- One row per attempt with running totals, and the latest events (capped) for the lecturer's timeline. What was
-- copied or pasted is never kept, only how many characters. The row goes when the attempt goes.
create table if not exists attempt_integrity (
  attempt_id uuid primary key references attempts(id) on delete cascade,
  mode text not null default 'record',
  left_count int not null default 0,
  left_ms bigint not null default 0,
  paste_count int not null default 0,
  paste_chars int not null default 0,
  copy_count int not null default 0,
  blocked_count int not null default 0,
  fullscreen_exits int not null default 0,
  events jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
`;

/** Applies migration 0024 once per server when it hasn't run, because Vercel doesn't run migrations. */
export function ensureExamIntegritySchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ t: string | null }[]>`select to_regclass('attempt_integrity')::text as t`;
    if (row?.t) return;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(7310948261547024)`;
      await tx.unsafe(EXAM_INTEGRITY_SQL);
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
