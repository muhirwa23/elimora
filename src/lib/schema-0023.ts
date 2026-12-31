import { db } from "./db";

let ready: Promise<void> | null = null;

/** The SQL of migration 0023, kept equal to db/migrations/0023_offline_safety.sql (a test checks). */
export const OFFLINE_SAFETY_SQL = `-- Work sent again after a dropped connection is counted once, and an exam's older autosave can't overwrite a newer one.

-- A request id sent by the browser (a flashcard rating sent again from the device's queue, a quiz handed in twice)
-- and the answer given the first time. Rows older than 30 days are removed as new ones come in.
create table if not exists request_keys (
  user_id uuid not null references users(id) on delete cascade,
  scope text not null,
  key text not null,
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, scope, key)
);
create index if not exists request_keys_created_idx on request_keys (created_at);

-- The last autosave of an exam attempt: which browser sent it, that browser's save number, and when it landed.
alter table attempts add column if not exists save_device text;
alter table attempts add column if not exists save_seq bigint;
alter table attempts add column if not exists saved_at timestamptz;
`;

/**
 * Applies migration 0023 once per server when it hasn't run, because Vercel doesn't run migrations.
 * Every statement in it is idempotent ("if not exists").
 */
export function ensureOfflineSafetySchema(): Promise<void> {
  ready ??= (async () => {
    const sql = db();
    const [row] = await sql<{ keys: string | null; n: number }[]>`
      select to_regclass('request_keys')::text as keys,
        (select count(*)::int from information_schema.columns
          where table_schema = current_schema() and table_name = 'attempts' and column_name in ('save_device', 'save_seq', 'saved_at')) as n`;
    if (row?.keys && row.n === 3) return;
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(7310948261547023)`;
      await tx.unsafe(OFFLINE_SAFETY_SQL);
    });
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

/** A request id from the browser: letters, digits and a few marks, up to 80 characters. */
export function cleanRequestKey(raw: string | null | undefined): string | null {
  const k = (raw ?? "").trim();
  return /^[A-Za-z0-9:._-]{8,80}$/.test(k) ? k : null;
}

export class RequestInProgressError extends Error {
  constructor() {
    super("This is still being saved. Try again in a moment.");
  }
}

/**
 * Runs `work` once for one request id of one person. A repeat (the browser sent it again after a dropped
 * connection, or two tabs sent the same queued item) gets the first answer back instead of doing the work twice.
 * While the first is still running, a repeat waits for it (up to `waitMs`), then gives up with
 * RequestInProgressError. If the work fails, the id is released so the request can be tried again.
 */
export async function onceForRequest<T>(
  userId: string,
  scope: string,
  key: string,
  work: () => Promise<T>,
  opts: { waitMs?: number; pollMs?: number } = {},
): Promise<{ value: T; repeated: boolean }> {
  await ensureOfflineSafetySchema();
  const sql = db();
  const claimed = await sql`insert into request_keys (user_id, scope, key) values (${userId}, ${scope}, ${key})
    on conflict (user_id, scope, key) do nothing returning 1 as ok`;
  if (claimed.length) {
    let value: T;
    try {
      value = await work();
    } catch (err) {
      await sql`delete from request_keys where user_id = ${userId} and scope = ${scope} and key = ${key}`.catch(() => {});
      throw err;
    }
    await sql`update request_keys set response = ${sql.json((value ?? null) as never)}
      where user_id = ${userId} and scope = ${scope} and key = ${key}`;
    // Old ids of this person are let go now and then; a repeat after 30 days isn't expected.
    if (Math.random() < 0.05) await sql`delete from request_keys where user_id = ${userId} and created_at < now() - interval '30 days'`.catch(() => {});
    return { value, repeated: false };
  }
  const waitMs = opts.waitMs ?? 20_000;
  const pollMs = opts.pollMs ?? 400;
  const until = Date.now() + waitMs;
  for (;;) {
    // Read as text: the database driver would otherwise rename keys inside the stored answer.
    const [row] = await sql<{ response: string | null }[]>`
      select response::text as response from request_keys where user_id = ${userId} and scope = ${scope} and key = ${key}`;
    if (row?.response != null) return { value: JSON.parse(row.response) as T, repeated: true };
    // The first try failed and let the id go: this one does the work.
    if (!row) return onceForRequest(userId, scope, key, work, { ...opts, waitMs: Math.max(0, until - Date.now()) });
    if (Date.now() >= until) throw new RequestInProgressError();
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
