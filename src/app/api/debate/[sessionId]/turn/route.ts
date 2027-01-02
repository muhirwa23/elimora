import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { badRequest, HttpError, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { friendlyAiError, providerFor } from "@/lib/ai/provider";
import { assertDebateAllowed, checkDebateText, debatePassages, ownSession, publicSession, type SessionRow } from "@/lib/debate/store";
import { opponentReply } from "@/lib/debate/ai";
import { turnInput } from "@/lib/debate/schemas";
import { cutWords, MIN_CLAIM_WORDS, nextKind, wordCount, WORD_LIMIT, type Turn } from "@/lib/debate/text";

export const maxDuration = 60;

const MAKE_A_CLAIM = "Make a claim about the motion: say what you want me to accept and give one reason for it.";

/**
 * The student's opening or rebuttal, then the opponent's reply. Their words are cut at the word limit (and told so),
 * safety-checked first, and a turn with no claim about the motion doesn't count as a round. Saved only if nothing
 * else changed the debate meanwhile (another tab), so two replies never interleave.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/debate/[sessionId]/turn">) => {
  const user = await requireUser();
  const { sessionId } = await ctx.params;
  const { session, space, access } = await ownSession(user, sessionId);
  if (session.status !== "open") throw new HttpError(409, "This debate has finished.", "finished");
  if (session.turns.some((t) => t.kind === "closing")) throw new HttpError(409, "Your closing is saved: ask for your feedback to finish.", "closed");
  const kind = nextKind(session.turns, session.rounds);
  if (kind === "closing") throw badRequest("That was the last round: write your closing to finish.");
  const input = turnInput.parse(await readJson(req));
  const { text, cut } = cutWords(input.text, WORD_LIMIT[kind]);
  if (!text) throw badRequest("Write your argument first.");
  await assertDebateAllowed(user, space);
  await rateLimit(`debate-turn:${user.id}`, 60, 60 * 60_000);
  const provider = await providerFor(space.institutionId);
  const safety = await checkDebateText(user, space, text, session.id, provider);
  if (safety.action === "reply" && safety.reply) return Response.json({ safetyReply: safety.reply, session: publicSession(session) });
  const at = new Date().toISOString();
  let added: Turn[];
  if (wordCount(text) < MIN_CLAIM_WORDS) {
    added = [{ by: "student", kind, text, counted: false, cut, at }, { by: "opponent", kind: "prompt", text: MAKE_A_CLAIM, at }];
  } else {
    if (!provider) throw new HttpError(503, "Debate practice isn't available right now. Your argument wasn't lost: try again in a minute.", "ai_unavailable");
    const student: Turn = { by: "student", kind, text, counted: true, cut, at };
    const passages = await debatePassages(user, space, access, session, text, provider);
    const reply = await opponentReply(provider, { institutionId: space.institutionId, userId: user.id }, { motion: session.motionText, side: session.side, turns: [...session.turns, student], passages }).catch((err) => {
      console.error("[debate] opponent failed", err);
      throw new HttpError(502, `Your opponent couldn't answer just now. Your argument wasn't lost: try again. (${friendlyAiError(err)})`, "ai_failed");
    });
    added = reply.onMotion
      ? [student, { by: "opponent", kind: "reply", text: reply.text, citations: reply.citations, noSources: reply.noSources, at: new Date().toISOString() }]
      : [{ ...student, counted: false }, { by: "opponent", kind: "prompt", text: reply.text, at: new Date().toISOString() }];
  }
  const sql = db();
  const [saved] = await sql<SessionRow[]>`
    update debate_sessions set turns = turns || ${sql.json(added as never)}::jsonb, updated_at = now()
    where id = ${session.id} and status = 'open' and jsonb_array_length(turns) = ${session.turns.length}
    returning *`;
  if (!saved) throw new HttpError(409, "This debate changed in another tab. Reload it to carry on.", "changed");
  return Response.json({ session: publicSession(saved), cut });
});
