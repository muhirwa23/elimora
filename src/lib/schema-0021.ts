import { db } from "./db";

let ready: Promise<void> | null = null;

/** The SQL of migration 0021, kept equal to db/migrations/0021_department_heads.sql (a test checks). */
export const DEPARTMENT_HEADS_SQL = `-- Heads of department: a coordinator membership can be limited to one department's courses.
-- Null keeps today's behaviour (the whole institution). The department is matched to spaces.department
-- ignoring case and extra spaces. An invitation carries the department until it is accepted.
alter table memberships add column if not exists department text;
alter table invitations add column if not exists department text;
`;

/**
 * Applies migration 0021 once per server when it hasn't run, because Vercel doesn't run migrations.
 * Every statement in it is idempotent ("if not exists").
 */
export function ensureDepartmentHeadsSchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from information_schema.columns
      where table_schema = current_schema() and column_name = 'department'
        and table_name in ('memberships', 'invitations')`;
    if (row?.n === 2) return;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(7310948261547021)`;
      await tx.unsafe(DEPARTMENT_HEADS_SQL);
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
