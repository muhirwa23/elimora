import { db } from "../db";

let ready: Promise<void> | null = null;

/** The SQL of migration 0017, kept equal to db/migrations/0017_invitations_keep_inviter.sql (a test checks). */
export const INVITATIONS_KEEP_INVITER_SQL = `-- An invitation belongs to the organisation, so it stays when the person who sent it deletes their account:
-- inviter_id is cleared (on delete set null) instead of the invitation being deleted with them.
alter table invitations alter column inviter_id drop not null;
alter table invitations drop constraint if exists invitations_inviter_id_fkey;
alter table invitations add constraint invitations_inviter_id_fkey
  foreign key (inviter_id) references users(id) on delete set null;
`;

/**
 * Applies migration 0017 once per server when it hasn't run, because Vercel doesn't run migrations.
 * Every statement in it can run again safely ("drop ... if exists", then the same constraint added back).
 */
export function ensureInvitationsKeepInviterSchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ onDelete: string | null }[]>`
      select c.confdeltype::text as on_delete from pg_constraint c
      where c.conrelid = 'invitations'::regclass and c.conname = 'invitations_inviter_id_fkey'`;
    // "n" is on delete set null.
    if (row?.onDelete === "n") return;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(7310948261547017)`;
      await tx.unsafe(INVITATIONS_KEEP_INVITER_SQL);
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
