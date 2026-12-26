import { db } from "../db";

let ready: Promise<void> | null = null;

/** The SQL of migration 0012, kept equal to db/migrations/0012_organisations.sql (a test checks). */
export const ORGANISATIONS_SQL = `-- Organisations that buy Algojua: requests from the website, and an owner invitation sent by the Algojua team
-- (the organisation's administrator sets their own password through it). Also applied at runtime by
-- src/lib/onboarding/schema.ts, so a host that never ran this migration still works.
alter table invitations drop constraint if exists invitations_role_check;
alter table invitations add constraint invitations_role_check
  check (role in ('owner','admin','coordinator','course_admin','teacher','contributor','student'));

create table if not exists organisation_requests (
  id uuid primary key default gen_random_uuid(),
  organisation_name text not null check (char_length(organisation_name) between 2 and 120),
  kind text not null check (kind in ('university','school','organisation','programme')),
  contact_name text not null check (char_length(contact_name) between 2 and 80),
  email text not null check (char_length(email) <= 160),
  phone text check (char_length(phone) <= 40),
  students int check (students between 1 and 100000),
  message text check (char_length(message) <= 1000),
  status text not null default 'open' check (status in ('open','done','declined')),
  institution_id uuid references institutions(id) on delete set null,
  handled_by uuid references users(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists organisation_requests_open_idx on organisation_requests(created_at desc) where status = 'open';
`;

/** Applies migration 0012 once per server when it hasn't run (Vercel doesn't migrate on its own). */
export function ensureOrganisationSchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ table: string | null; def: string | null }[]>`
      select to_regclass('organisation_requests')::text as table,
        (select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'invitations'::regclass and conname = 'invitations_role_check') as def`;
    if (row?.table && row.def && /'owner'/.test(row.def)) return;
    await sql.begin(async (tx) => {
      await tx.unsafe(ORGANISATIONS_SQL);
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
