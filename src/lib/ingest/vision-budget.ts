import { db } from "../db";
import { VisionReadError } from "./vision";

/**
 * A daily limit on pages read from photos and scans, per person and per institution, because every page sent to
 * a model that can see is paid for. Counted in rate_limits (one row a day for each, purged with the other rate
 * limits after two days, and removed with a deleted person's other rows since the key holds their id).
 *
 * VISION_PAGES_PER_USER_DAY (default 150) and VISION_PAGES_PER_INSTITUTION_DAY (default 2000); 0 turns a limit off.
 */

type Env = Record<string, string | undefined>;

export const DEFAULT_PAGES_PER_USER_DAY = 150;
export const DEFAULT_PAGES_PER_INSTITUTION_DAY = 2000;
export const VISION_BUDGET_KEY_PREFIX = "app:vision-pages:";

export interface VisionLimits {
  perUser: number;
  perInstitution: number;
}

const limit = (raw: string | undefined, dflt: number) => {
  const n = Number(raw?.trim());
  return raw?.trim() && Number.isInteger(n) && n >= 0 ? n : dflt;
};

export function visionLimits(env: Env = process.env): VisionLimits {
  return {
    perUser: limit(env.VISION_PAGES_PER_USER_DAY, DEFAULT_PAGES_PER_USER_DAY),
    perInstitution: limit(env.VISION_PAGES_PER_INSTITUTION_DAY, DEFAULT_PAGES_PER_INSTITUTION_DAY),
  };
}

/** The day in Rwanda (UTC+2 all year), so the limit starts again at midnight there. */
export function budgetDay(nowMs: number): string {
  return new Date(nowMs + 2 * 3600_000).toISOString().slice(0, 10);
}

export const budgetKey = (who: "user" | "inst", id: string, nowMs: number) => `${VISION_BUDGET_KEY_PREFIX}${budgetDay(nowMs)}:${who}:${id}`;

export function overUserLimit(pages: number, perDay: number): string {
  return pages > perDay
    ? `This has ${pages} pages, more than the ${perDay} pages of photos and scans that can be read for one person in a day. Split it into smaller files, or paste the text instead.`
    : `You have used today's limit for reading photos and scanned pages (${perDay} pages a day). Try again tomorrow, or paste the text instead.`;
}

export function overInstitutionLimit(pages: number, perDay: number): string {
  return pages > perDay
    ? `This has ${pages} pages, more than your school can have read from photos and scans in a day. Split it into smaller files, or paste the text instead.`
    : "Your school has used today's limit for reading photos and scanned pages. Try again tomorrow, or paste the text instead.";
}

/**
 * Counts `pages` against today's limits, or throws a VisionReadError (the job ends with its message) when that
 * would go over one. Both counts change together or not at all.
 */
export async function reserveVisionPages(who: { userId: string | null; institutionId: string | null }, pages: number, opts: { env?: Env; nowMs?: number } = {}): Promise<void> {
  if (pages <= 0) return;
  const { perUser, perInstitution } = visionLimits(opts.env);
  const now = opts.nowMs ?? Date.now();
  const checks: { key: string; perDay: number; message: string }[] = [];
  if (who.userId && perUser > 0) checks.push({ key: budgetKey("user", who.userId, now), perDay: perUser, message: overUserLimit(pages, perUser) });
  if (who.institutionId && perInstitution > 0)
    checks.push({ key: budgetKey("inst", who.institutionId, now), perDay: perInstitution, message: overInstitutionLimit(pages, perInstitution) });
  if (!checks.length) return;
  for (const c of checks) if (pages > c.perDay) throw new VisionReadError(c.message);
  await db().begin(async (tx) => {
    for (const c of checks) {
      const rows = await tx<{ count: number }[]>`
        insert into rate_limits (key, count, last_request) values (${c.key}, ${pages}, ${now}::bigint)
        on conflict (key) do update set count = rate_limits.count + ${pages}, last_request = ${now}::bigint
          where rate_limits.count + ${pages} <= ${c.perDay}
        returning count`;
      if (!rows.length) throw new VisionReadError(c.message);
    }
  });
}
