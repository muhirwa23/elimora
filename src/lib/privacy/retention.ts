import { db } from "../db";

/**
 * Clears personal data the app no longer needs, once a day (see runDailyUpkeep in ../background.ts).
 *
 * - Sent, failed or stuck emails keep their row (to, subject, kind, status) for 30 days of delivery history, then
 *   lose their body: bodies hold sign-in, verification and reset links. Emails that were only kept because no
 *   mail server was set up ("kept") are deleted after 30 days.
 * - Rate-limit rows (keys hold IP addresses and emails) are deleted 2 days after their last window started. Every
 *   limit in the app uses a window of 1 day or less, and a pause set for the future (the voice pause) is never
 *   old, so no running limit is cut short.
 * - Expired sign-in sessions and expired verification tokens are deleted.
 *
 * Each step deletes or updates at most BATCH rows per statement and MAX_BATCHES statements per run, so a run is
 * short even after a long gap; the next day carries on. Running it twice changes nothing more.
 */

export const MAIL_KEEP_DAYS = 30;
export const RATE_LIMIT_KEEP_MS = 2 * 24 * 3600 * 1000;
export const CLEARED_BODY = "[cleared]";
export const BATCH = 1000;
export const MAX_BATCHES = 20;

/**
 * Rate-limit keys kept whatever their age: limits whose window or pause may run longer than RATE_LIMIT_KEEP_MS.
 * None does today; the voice pause (app:tts-pause) stores the time it ends, which is in the future while it runs.
 * Add a key prefix here before adding a limit with a window longer than 2 days.
 */
export const LONG_RATE_LIMIT_PREFIXES: readonly string[] = ["app:tts-pause"];

export type MailDecision = "clear" | "delete" | "keep";

/** What happens to one mail_outbox row. Mirrors the SQL in purgeMail (tested on its own). */
export function mailDecision(row: { status: string; createdAt: Date; bodyText: string }, now: Date): MailDecision {
  if (now.getTime() - row.createdAt.getTime() <= MAIL_KEEP_DAYS * 864e5) return "keep";
  if (row.status === "kept") return "delete";
  return row.bodyText === CLEARED_BODY ? "keep" : "clear";
}

/** Whether a rate_limits row may go. Mirrors the SQL in purgeRateLimits. `lastRequest` is in ms, as stored. */
export function rateLimitExpired(row: { key: string; lastRequest: number }, nowMs: number): boolean {
  if (LONG_RATE_LIMIT_PREFIXES.some((p) => row.key.startsWith(p))) return false;
  return row.lastRequest < nowMs - RATE_LIMIT_KEEP_MS;
}

export interface PurgeCounts {
  mailCleared: number;
  mailDeleted: number;
  rateLimits: number;
  verifications: number;
  sessions: number;
}

/** Runs one bounded statement until it touches fewer than BATCH rows (or MAX_BATCHES runs). Returns rows touched. */
async function inBatches(step: () => Promise<number>): Promise<number> {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const n = await step();
    total += n;
    if (n < BATCH) break;
  }
  return total;
}

async function purgeMail(): Promise<Pick<PurgeCounts, "mailCleared" | "mailDeleted">> {
  const sql = db();
  const days = MAIL_KEEP_DAYS;
  const mailCleared = await inBatches(async () =>
    (await sql`
      update mail_outbox set body_text = ${CLEARED_BODY}
      where id in (
        select id from mail_outbox
        where status <> 'kept' and created_at < now() - make_interval(days => ${days}) and body_text <> ${CLEARED_BODY}
        limit ${BATCH})`).count,
  );
  const mailDeleted = await inBatches(async () =>
    (await sql`
      delete from mail_outbox
      where id in (select id from mail_outbox where status = 'kept' and created_at < now() - make_interval(days => ${days}) limit ${BATCH})`).count,
  );
  return { mailCleared, mailDeleted };
}

async function purgeRateLimits(nowMs: number): Promise<number> {
  const sql = db();
  const cutoff = nowMs - RATE_LIMIT_KEEP_MS;
  const keep = LONG_RATE_LIMIT_PREFIXES.map((p) => p.replace(/[\\%_]/g, (c) => `\\${c}`) + "%");
  return inBatches(async () =>
    (await sql`
      delete from rate_limits
      where id in (
        select id from rate_limits
        where last_request < ${cutoff} and not (key like any(${keep}::text[]))
        limit ${BATCH})`).count,
  );
}

async function purgeExpired(table: "verifications" | "auth_sessions"): Promise<number> {
  const sql = db();
  return inBatches(async () =>
    (await sql`delete from ${sql(table)} where id in (select id from ${sql(table)} where expires_at < now() limit ${BATCH})`).count,
  );
}

/** One pass of the daily clean-up. Each step stands alone, so one failing doesn't stop the others. */
export async function purgePersonalData(nowMs = Date.now()): Promise<PurgeCounts> {
  const counts: PurgeCounts = { mailCleared: 0, mailDeleted: 0, rateLimits: 0, verifications: 0, sessions: 0 };
  const steps: [string, () => Promise<void>][] = [
    ["mail", async () => void Object.assign(counts, await purgeMail())],
    ["rate limits", async () => void (counts.rateLimits = await purgeRateLimits(nowMs))],
    ["verifications", async () => void (counts.verifications = await purgeExpired("verifications"))],
    ["sessions", async () => void (counts.sessions = await purgeExpired("auth_sessions"))],
  ];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (err) {
      console.error(`[privacy] clearing old ${name} failed`, err instanceof Error ? err.message : err);
    }
  }
  return counts;
}

const DAILY_KEY = "app:privacy-upkeep";
const DAILY_GAP_MS = 20 * 3600 * 1000;

/**
 * Claims today's clean-up for this server, so it runs once a day across every instance however often the job
 * runner is kicked. The claim is a rate_limits row (it is only needed for a day, so the purge may delete it).
 */
export async function claimDailyRun(nowMs = Date.now()): Promise<boolean> {
  const rows = await db()`
    insert into rate_limits (key, count, last_request) values (${DAILY_KEY}, 1, ${nowMs})
    on conflict (key) do update set count = rate_limits.count + 1, last_request = ${nowMs}
      where rate_limits.last_request < ${nowMs - DAILY_GAP_MS}
    returning key`;
  return rows.length > 0;
}
