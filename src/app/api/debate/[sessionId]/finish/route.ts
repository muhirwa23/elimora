import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { badRequest, HttpError, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { friendlyAiError, providerFor } from "@/lib/ai/provider";
import { assertDebateAllowed, checkDebateText, ownSession, publicSession, type SessionRow } from "@/lib/debate/store";
import { debateFeedback } from "@/lib/debate/ai";
import { finishInput } from "@/lib/debate/schemas";
import { cutWords, roundsDone, WORD_LIMIT, type Turn } from "@/lib/debate/text";

export const maxDuration = 60;

/**
 * The closing (after the last round, or early once at least one round counted), then the feedback. If the feedback
 * call fails the closing is kept, and calling again with no text asks for the feedback only.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/debate/[sessionId]/finish">) => {
  const user = await requireUser();
  const { sessionId } = await ctx.params;
  const { session, space } = await ownSession(user, sessionId);
  if (session.status !== "open") throw new HttpError(409, "This debate has finished.", "finished");
  if (roundsDone(session.turns) < 1) throw badRequest("Make at least one argument before you finish.");
  const input = finishInput.parse(await readJson(req));
  const hasClosing = session.turns.some((t) => t.by === "student" && t.kind === "closing");
  await assertDebateAllowed(user, space);
  await rateLimit(`debate-finish:${user.id}`, 20, 60 * 60_000);
  const provider = await providerFor(space.institutionId);
  const sql = db();
  let turns = session.turns;
  let cut = false;
  if (!hasClosing) {
    const closing = cutWords(input.text ?? "", WORD_LIMIT.closing);
    if (!closing.text) throw badRequest("Write your closing first: sum up your side in a few sentences.");
    cut = closing.cut;
    const safety = await checkDebateText(user, space, closing.text, session.id, provider);
    if (safety.action === "reply" && safety.reply) return Response.json({ safetyReply: safety.reply, session: publicSession(session) });
    const turn: Turn = { by: "student", kind: "closing", text: closing.text, cut, at: new Date().toISOString() };
    const [saved] = await sql<SessionRow[]>`
      update debate_sessions set turns = turns || ${sql.json([turn] as never)}::jsonb, updated_at = now()
      where id = ${session.id} and status = 'open' and jsonb_array_length(turns) = ${session.turns.length} returning *`;
    if (!saved) throw new HttpError(409, "This debate changed in another tab. Reload it to carry on.", "changed");
    turns = saved.turns;
  }
  if (!provider) throw new HttpError(503, "Feedback isn't available right now. Your closing is saved: ask for feedback again in a minute.", "ai_unavailable");
  const feedback = await debateFeedback(provider, { institutionId: space.institutionId, userId: user.id }, { motion: session.motionText, side: session.side, turns }).catch((err) => {
    console.error("[debate] feedback failed", err);
    throw new HttpError(502, `Feedback isn't available right now. Your closing is saved: ask again. (${friendlyAiError(err)})`, "ai_failed");
  });
  const [done] = await sql<SessionRow[]>`
    update debate_sessions set feedback = ${sql.json(feedback as never)}, status = 'finished', updated_at = now()
    where id = ${session.id} and status = 'open' returning *`;
  if (!done) throw new HttpError(409, "This debate has finished.", "finished");
  return Response.json({ session: publicSession(done), cut });
});
