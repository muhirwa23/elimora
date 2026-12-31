import { db } from "./db";

let ready: Promise<void> | null = null;

/** The SQL of migration 0022, kept equal to db/migrations/0022_invitation_birth_year.sql (a test checks). */
export const INVITATION_BIRTH_YEAR_SQL = `-- A class list imported from a spreadsheet can give a student's birth year. It is kept on the invitation, so a
-- student the institution says is under 16 still goes through guardian consent when they join, even if they leave
-- their own birth year out.
alter table invitations add column if not exists stated_birth_year int check (stated_birth_year between 1900 and 2100);
`;

/**
 * Applies migration 0022 once per server when it hasn't run, because Vercel doesn't run migrations.
 * Its one statement is idempotent ("if not exists").
 */
export function ensureInvitationBirthYearSchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from information_schema.columns
      where table_schema = current_schema() and table_name = 'invitations' and column_name = 'stated_birth_year'`;
    if (row?.n === 1) return;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(7310948261547022)`;
      await tx.unsafe(INVITATION_BIRTH_YEAR_SQL);
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
