import { db } from "./db";
import { LICENCE_GRACE_DAYS } from "./auth";
import { seatStatus } from "./tenancy";
import { appUrl, sendMail } from "./mail";

export type LicenceState = "active" | "grace" | "ended" | "none";

export interface LicenceRow {
  id: string; plan: "trial" | "pilot" | "standard"; seats: number; startsOn: string; endsOn: string;
  status: "active" | "suspended" | "cancelled"; notes: string | null; createdAt: string; current: boolean;
}

/**
 * Where an institution stands: its licences, places used, and whether students can still use it.
 * "grace": the last licence ended less than LICENCE_GRACE_DAYS ago; students keep access but nobody new can join.
 */
export async function licenceSummary(institutionId: string) {
  const sql = db();
  const licences = await sql<LicenceRow[]>`
    select id, plan, seats, starts_on::text, ends_on::text, status, notes, created_at,
      (status = 'active' and current_date between starts_on and ends_on) as current
    from licences where institution_id = ${institutionId} order by ends_on desc, created_at desc`;
  const seats = await seatStatus(sql, institutionId);
  const [g] = await sql<{ graceUntil: string | null; nextStarts: string | null }[]>`
    select (select (max(ends_on) + ${LICENCE_GRACE_DAYS}::int)::text from licences where institution_id = ${institutionId} and status = 'active'
              and ends_on < current_date and ends_on + ${LICENCE_GRACE_DAYS}::int >= current_date) as grace_until,
           (select min(starts_on)::text from licences where institution_id = ${institutionId} and status = 'active' and starts_on > current_date) as next_starts`;
  const current = licences.filter((l) => l.current);
  const state: LicenceState = current.length ? "active" : g.graceUntil ? "grace" : licences.length ? "ended" : "none";
  const endsOn = current.length ? current.map((l) => l.endsOn).sort().at(-1)! : null;
  const daysLeft = endsOn ? Math.round((Date.parse(endsOn) - Date.parse(new Date().toISOString().slice(0, 10))) / 864e5) : null;
  return { state, seats, licences, endsOn, daysLeft, graceUntil: g.graceUntil, nextStarts: g.nextStarts, graceDays: LICENCE_GRACE_DAYS };
}

/** Tells Elimora's platform admins about something they need to act on. Never fails the caller. */
export async function notifyPlatformAdmins(subject: string, text: string) {
  const admins = await db()<{ email: string }[]>`select email from users where platform_role = 'platform_admin' and not banned`;
  for (const a of admins) await sendMail(a.email, subject, `${text}\n\nOpen the platform console: ${appUrl("/platform")}\n`, "notice").catch(() => {});
}
