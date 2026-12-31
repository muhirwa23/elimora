import { db } from "./db";

let ready: Promise<void> | null = null;

/** The SQL of migration 0018, kept equal to db/migrations/0018_exam_review.sql (a test checks). */
export const EXAM_REVIEW_SQL = `-- A lecturer checks every question of a class exam before students see it. When they share it, who approved it and
-- when is kept on the exam. (Each question's own "checked" tick lives in the question JSON as "reviewed".)
alter table exams add column if not exists approved_at timestamptz;
alter table exams add column if not exists approved_by uuid references users(id) on delete set null;
`;

/**
 * Applies migration 0018 once per server when it hasn't run, because Vercel doesn't run migrations.
 * Every statement in it is idempotent ("add column if not exists").
 */
export function ensureExamReviewSchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from information_schema.columns
      where table_schema = current_schema() and table_name = 'exams' and column_name in ('approved_at', 'approved_by')`;
    if (row?.n === 2) return;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(7310948261547018)`;
      await tx.unsafe(EXAM_REVIEW_SQL);
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
