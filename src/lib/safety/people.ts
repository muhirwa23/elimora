// Who sees safety flags and gets safety alerts in an institution, in-app notices with their email, and tutor pauses.
import { db } from "../db";
import { appUrl, sendMail } from "../mail";
import { ensureSafetySchema } from "../schema-0025";
import type { Membership, Viewer } from "../auth";

/** The staff named as safety contacts in the institution's settings, if they are still active staff there. */
export async function safetyContactIds(institutionId: string): Promise<string[]> {
  const [inst] = await db()<{ settings: { safety?: { contacts?: unknown } } | null }[]>`select settings from institutions where id = ${institutionId}`;
  const raw = inst?.settings?.safety?.contacts;
  const ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)) : [];
  if (!ids.length) return [];
  const rows = await db()<{ userId: string }[]>`
    select user_id from memberships where institution_id = ${institutionId} and status = 'active' and role <> 'student' and user_id = any(${ids}::uuid[])`;
  return rows.map((r) => r.userId);
}

/**
 * Everyone told about an urgent flag: the safety contacts, and the owner and admins too. The guide's "email the
 * owner and admins if nobody opens it in 2 hours" needs a run every 15 minutes, which the daily cron can't do, so they
 * are told at once instead; with no safety contact set, nothing is lost.
 */
export async function alertRecipients(institutionId: string): Promise<{ id: string; email: string; name: string }[]> {
  const contacts = await safetyContactIds(institutionId);
  return db()<{ id: string; email: string; name: string }[]>`
    select distinct u.id, u.email, u.name from memberships m join users u on u.id = m.user_id
    where m.institution_id = ${institutionId} and m.status = 'active' and not u.banned
      and (m.role in ('owner', 'admin') or m.user_id = any(${contacts}::uuid[]))`;
}

/** Owners and admins always see flags; other staff only when named as a safety contact. */
export async function canReviewSafety(user: Viewer, m: Membership | null): Promise<boolean> {
  if (!m || m.status !== "active" || m.role === "student") return false;
  if (m.role === "owner" || m.role === "admin") return true;
  return (await safetyContactIds(m.institutionId)).includes(user.id);
}

export interface NoticeInput {
  institutionId: string | null;
  to: { id: string; email: string }[];
  kind: string;
  title: string;
  body: string;
  /** A path in the app, such as /institution/safety/abc. */
  link?: string;
  email?: { subject: string; text: string };
}

/** In-app notices for each person, and an email each when asked. An email that fails leaves the notice in place. */
export async function sendNotice(n: NoticeInput): Promise<void> {
  await ensureSafetySchema();
  const sql = db();
  for (const person of n.to) {
    const [row] = await sql<{ id: string }[]>`
      insert into notices (institution_id, to_user_id, kind, title, body, link, email_status)
      values (${n.institutionId}, ${person.id}, ${n.kind}, ${n.title}, ${n.body}, ${n.link ?? null}, ${n.email ? "queued" : "none"}) returning id`;
    if (!n.email) continue;
    try {
      await sendMail(person.email, n.email.subject, n.email.text, "notice");
      await sql`update notices set email_status = 'sent' where id = ${row.id}`;
    } catch (err) {
      console.error("[safety] notice email failed", err instanceof Error ? err.message : err);
      await sql`update notices set email_status = 'failed' where id = ${row.id}`;
    }
  }
}

export const safetyLink = (flagId: string) => `/institution/safety?flag=${flagId}`;
export const safetyEmailText = (flagId: string) =>
  `A student needs a check-in. Open Algojua to see it:\n${appUrl(safetyLink(flagId))}\n\nThis email never contains what the student wrote. Please don't forward it.`;

export interface TutorPause {
  until: Date | null;
  appealAt: Date | null;
}

/** The student's pause in this institution, if one is in force. */
export async function activePause(userId: string, institutionId: string | null): Promise<TutorPause | null> {
  if (!institutionId) return null;
  await ensureSafetySchema();
  const [p] = await db()<TutorPause[]>`
    select until, appeal_at from tutor_pauses where user_id = ${userId} and institution_id = ${institutionId} and (until is null or until > now())`;
  return p ?? null;
}
