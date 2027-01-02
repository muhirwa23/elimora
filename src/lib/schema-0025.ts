import { db } from "./db";

let ready: Promise<void> | null = null;

/** The SQL of migration 0025, kept equal to db/migrations/0025_safety.sql (a test checks). */
export const SAFETY_SQL = `-- Safety checks: what a student sends to Algojua's AI is checked first. A worrying message gets a fixed, kind reply
-- in place of an AI answer and is kept here for the institution's safety contacts (staff named in settings), who are
-- told at once. Only a redacted excerpt and a frozen, redacted copy of the turns around it are kept.
create table if not exists safety_flags (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid references institutions(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  space_id uuid references spaces(id) on delete set null,
  source text not null check (source in ('chat','voice','writing','debate','lab','image','answer','lesson','other')),
  source_id text,
  category text not null,
  severity text not null check (severity in ('urgent','notice')),
  detector text not null check (detector in ('rules','ai','both')),
  confidence real,
  excerpt text not null,
  context jsonb not null default '[]'::jsonb,
  status text not null default 'open' check (status in ('open','handled','cleared')),
  first_viewed_at timestamptz,
  reviewed_by uuid references users(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now()
);
create index if not exists safety_flags_inst_idx on safety_flags (institution_id, status, created_at desc);
create index if not exists safety_flags_user_idx on safety_flags (user_id, created_at desc);

-- In-app messages to staff (and later guardians), with the email's state. Safety alerts never carry message text.
create table if not exists notices (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid references institutions(id) on delete cascade,
  to_user_id uuid references users(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  link text,
  read_at timestamptz,
  email_status text not null default 'none' check (email_status in ('none','queued','sent','failed')),
  created_at timestamptz not null default now()
);
create index if not exists notices_user_idx on notices (to_user_id, read_at, created_at desc);

-- A safety contact can pause a student's AI tutor; the student can appeal once per pause.
create table if not exists tutor_pauses (
  user_id uuid not null references users(id) on delete cascade,
  institution_id uuid not null references institutions(id) on delete cascade,
  until timestamptz,
  flag_id uuid references safety_flags(id) on delete set null,
  appeal_text text,
  appeal_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, institution_id)
);
`;

/** Applies migration 0025 once per server when it hasn't run, because Vercel doesn't run migrations. */
export function ensureSafetySchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ t: string | null }[]>`select to_regclass('tutor_pauses')::text as t`;
    if (row?.t) return;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(7310948261547025)`;
      await tx.unsafe(SAFETY_SQL);
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}
