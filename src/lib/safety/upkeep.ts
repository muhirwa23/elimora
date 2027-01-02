// Daily safety upkeep, run with the other daily clean-up: the digest of notice flags for each institution's
// reviewers, and removing what is kept only for a while.
import { db } from "../db";
import { ensureSafetySchema } from "../schema-0025";
import { alertRecipients, sendNotice } from "./people";

/** How long flags are kept: 12 months (Muhirwa's choice, Jan 2, 2027; a lawyer to confirm under Law 058/2021). */
export const FLAG_KEEP_DAYS = 365;
/** Read notices are kept this long. */
export const NOTICE_KEEP_DAYS = 90;

/** One in-app notice per reviewer listing the last day's notice flags. No email, no text from the messages. */
export async function sendSafetyDigests(): Promise<number> {
  await ensureSafetySchema();
  const rows = await db()<{ institutionId: string; n: number }[]>`
    select institution_id, count(*)::int as n from safety_flags
    where severity = 'notice' and status = 'open' and institution_id is not null and created_at > now() - interval '24 hours'
    group by institution_id`;
  for (const r of rows) {
    const to = await alertRecipients(r.institutionId);
    await sendNotice({
      institutionId: r.institutionId,
      to,
      kind: "safety_digest",
      title: r.n === 1 ? "1 message to look at from the last day" : `${r.n} messages to look at from the last day`,
      body: "Messages to the tutor that were declined, such as swearing or trying to break its rules. Nothing urgent.",
      link: "/institution/safety?severity=notice",
    });
  }
  return rows.length;
}

/** Deletes flags past their keeping time, read notices past theirs, and pauses that have ended. */
export async function purgeSafety(): Promise<{ flags: number; notices: number; pauses: number }> {
  await ensureSafetySchema();
  const sql = db();
  const flags = await sql`delete from safety_flags where created_at < now() - make_interval(days => ${FLAG_KEEP_DAYS}) returning id`;
  const notices = await sql`delete from notices where read_at is not null and created_at < now() - make_interval(days => ${NOTICE_KEEP_DAYS}) returning id`;
  const pauses = await sql`delete from tutor_pauses where until is not null and until < now() - interval '30 days' returning user_id`;
  await sql`update jobs set payload = payload - 'text' where kind = 'safety_recheck' and payload ? 'text' and created_at < now() - interval '1 day'`;
  return { flags: flags.length, notices: notices.length, pauses: pauses.length };
}
