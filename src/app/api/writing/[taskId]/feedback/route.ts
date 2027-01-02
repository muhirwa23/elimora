import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { badRequest, forbidden, HttpError, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { friendlyAiError, providerFor } from "@/lib/ai/provider";
import { maybeKeepVersion, taskAccess, workFor } from "@/lib/writing/store";
import { feedbackRound } from "@/lib/writing/coach";
import { assertCoachAllowed, checkWriting, taskPassages } from "@/lib/writing/guard";
import { FEEDBACK_ROUNDS, paragraphs, wordCount } from "@/lib/writing/text";

export const maxDuration = 120;

/** One feedback round on the saved draft, within the task's limit. Comments are checked in code before they're shown. */
export const POST = route(async (_req, ctx: RouteContext<"/api/writing/[taskId]/feedback">) => {
  const user = await requireUser();
  const { taskId } = await ctx.params;
  const { task, space, access } = await taskAccess(user, taskId);
  if (access !== "learn") throw forbidden("Only students ask for feedback.");
  const limit = FEEDBACK_ROUNDS[task.coachLevel];
  if (!limit) throw badRequest("The coach is off for this task.");
  if (task.closed) throw new HttpError(409, "Your lecturer has closed this task.", "closed");
  await assertCoachAllowed(user, space);
  const work = (await workFor(taskId, user.id, true))!;
  if (work.submittedAt) throw badRequest("You've submitted this work.");
  if (work.feedbackRounds >= limit) throw badRequest(`You've used all ${limit} feedback rounds for this task.`);
  if (wordCount(work.body) < 40 || paragraphs(work.body).length < 1) throw badRequest("Write at least 40 words of your draft first.");
  await rateLimit(`writing-feedback:${user.id}`, 10, 60 * 60_000);
  const provider = await providerFor(space.institutionId);
  const safety = await checkWriting(user, space, work.body, work.id, provider);
  const sql = db();
  if (safety.action === "reply" && safety.reply) {
    const [m] = await sql`insert into writing_messages (work_id, role, stage, content, extras) values (${work.id}, 'coach', 'feedback', ${safety.reply}, ${sql.json({ safety: safety.severity } as never)}) returning id, role, stage, content, extras, created_at`;
    return Response.json({ message: m, feedback: null, roundsLeft: limit - work.feedbackRounds });
  }
  if (!provider) throw new HttpError(503, "Feedback isn't available right now. Your work is saved; try again later.", "ai_unavailable");
  const passages = await taskPassages(user, space, access, task, work.body.slice(0, 1500), provider, 4);
  const fb = await feedbackRound(provider, { institutionId: space.institutionId, userId: user.id }, { task, work, passages }).catch((err) => {
    console.error("[writing] feedback failed", err);
    throw new HttpError(502, friendlyAiError(err), "ai_failed");
  });
  if (!fb.comments.length && !fb.nextSteps.length) {
    throw new HttpError(502, "Feedback couldn't be made just now. This round wasn't counted; try again in a moment.", "ai_failed");
  }
  // The round counts only when it was delivered; the draft it was given on is kept as a version.
  const [row] = await sql<{ feedbackRounds: number }[]>`update writing_work set feedback_rounds = feedback_rounds + 1, stage = case when stage in ('understand','plan','draft') then 'feedback' else stage end
    where id = ${work.id} and feedback_rounds < ${limit} returning feedback_rounds`;
  if (!row) throw badRequest(`You've used all ${limit} feedback rounds for this task.`);
  await maybeKeepVersion(work.id, work.body, true);
  await sql`insert into writing_events (work_id, kind, detail) values (${work.id}, 'feedback', ${sql.json({ round: row.feedbackRounds, comments: fb.comments.length, dropped: fb.dropped } as never)})`;
  const summary = [fb.strengths.length ? `Strengths: ${fb.strengths.join(" ")}` : "", fb.nextSteps.length ? `Next steps: ${fb.nextSteps.join(" ")}` : ""].filter(Boolean).join("\n");
  const [m] = await sql`insert into writing_messages (work_id, role, stage, content, extras)
    values (${work.id}, 'coach', 'feedback', ${summary || "Here is your feedback."}, ${sql.json({ feedback: { ...fb, round: row.feedbackRounds, bodyWords: wordCount(work.body) } } as never)})
    returning id, role, stage, content, extras, created_at`;
  return Response.json({ message: m, feedback: fb, roundsLeft: limit - row.feedbackRounds });
});
