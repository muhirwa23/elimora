import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { badRequest, HttpError, notFound, readJson, route } from "@/lib/http";
import { providerFor } from "@/lib/ai/provider";
import { rateLimit } from "@/lib/ratelimit";
import { assertDebateAllowed, checkDebateText, debateSpace, publicSession, type SessionRow } from "@/lib/debate/store";
import { checkMotion } from "@/lib/debate/ai";
import { startInput } from "@/lib/debate/schemas";
import { SESSIONS_PER_DAY } from "@/lib/debate/text";

export const maxDuration = 30;

/**
 * Start a debate: a lecturer's motion, or the student's own where the course allows it (checked first, by code and
 * then by the AI model, and refused with the reason). At most 5 a day, held under a lock so two taps can't pass it.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/spaces/[id]/debate">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space } = await debateSpace(user, id);
  const input = startInput.parse(await readJson(req));
  await assertDebateAllowed(user, space);
  const sql = db();
  let motionText: string;
  let sources: string[] = [];
  let motionId: string | null = null;
  if (input.motionId) {
    const [m] = await sql<{ id: string; text: string; sourceDocumentIds: string[]; warning: string | null }[]>`
      select id, text, source_document_ids, warning from debate_motions where id = ${input.motionId} and space_id = ${id}`;
    if (!m || m.warning) throw notFound("That motion isn't available.");
    motionText = m.text;
    sources = m.sourceDocumentIds;
    motionId = m.id;
  } else {
    const [s] = await sql<{ allowStudentMotions: boolean }[]>`select allow_student_motions from debate_settings where space_id = ${id}`;
    if (!s?.allowStudentMotions) throw badRequest("Your lecturer hasn't turned on your own motions for this course. Pick one of theirs.");
    motionText = input.motionText!;
    await rateLimit(`debate-own-motion:${user.id}`, 20, 60 * 60_000);
    const provider = await providerFor(space.institutionId);
    // The motion is the student's own words too: the safety check sees it first (guide 01).
    const safety = await checkDebateText(user, space, motionText, null, provider);
    if (safety.action === "reply" && safety.reply) return Response.json({ safetyReply: safety.reply });
    const check = await checkMotion(provider, { institutionId: space.institutionId, userId: user.id }, motionText);
    if (!check.ok) throw new HttpError(422, check.reason, "motion_refused");
  }
  const session = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`debate-start:${user.id}`}))`;
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from debate_sessions where user_id = ${user.id} and created_at > now() - interval '24 hours'`;
    if (n >= SESSIONS_PER_DAY) return null;
    const [row] = await tx<SessionRow[]>`insert into debate_sessions (user_id, space_id, motion_id, motion_text, own_motion, source_document_ids, side, rounds)
      values (${user.id}, ${id}, ${motionId}, ${motionText}, ${!motionId}, ${tx.json(sources as never)}, ${input.side}, ${input.rounds}) returning *`;
    return row;
  });
  if (!session) throw new HttpError(429, `You've started ${SESSIONS_PER_DAY} debates today. You can practise again tomorrow.`, "debate_limit");
  return Response.json({ session: publicSession(session) });
});
