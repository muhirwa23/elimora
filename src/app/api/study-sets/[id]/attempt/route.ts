import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { recordActivity, studySetAccess } from "@/lib/access";
import { badRequest, HttpError, notFound, readJson, route } from "@/lib/http";
import { cleanRequestKey, onceForRequest, RequestInProgressError } from "@/lib/schema-0023";
import { gradeAttempt } from "@/lib/study/grading";
import type { Question } from "@/lib/study/schemas";
import { recordAttempt, safely } from "@/lib/memory";
import { withoutHeld } from "@/lib/study/exam";

const body = z.object({
  answers: z.record(z.string(), z.unknown()),
  /** A one-off id from the browser for this hand-in, so one sent again (a retry on a poor connection) is marked once. */
  clientId: z.string().max(80).optional(),
});

/** Submit a quiz: answers are marked, mastery is updated and the attempt is kept for the dashboard. */
export const POST = route(async (req, ctx: RouteContext<"/api/study-sets/[id]/attempt">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { answers, clientId } = body.parse(await readJson(req));
  const [set] = await db()<{ spaceId: string; documentId: string | null; kind: string; content: { questions?: Question[] } | null }[]>`
    select space_id, document_id, kind, content from study_sets where id = ${id}`;
  if (!set) throw notFound();
  const { space } = await studySetAccess(user, set, id);
  if (set.kind !== "quiz" || !set.content?.questions) throw badRequest("This study set isn't a quiz.");
  const questions = set.content.questions;
  const work = () => mark(user.id, set.spaceId, id, space.institutionId, questions, answers);
  const key = cleanRequestKey(clientId);
  if (!key) return Response.json(await work());
  try {
    // Marking can take a while (written answers): a repeat waits for the first one's result.
    const { value } = await onceForRequest(user.id, `quiz:${id}`, key, work, { waitMs: 60_000 });
    return Response.json(value);
  } catch (err) {
    if (err instanceof RequestInProgressError) throw new HttpError(409, "Your quiz is still being marked. Try again in a moment.", "in_progress");
    throw err;
  }
});

/** Marks the answers, keeps the attempt for the dashboard and updates the student's memory. */
async function mark(userId: string, spaceId: string, id: string, institutionId: string | null, questions: Question[], answers: Record<string, unknown>) {
  const graded = await gradeAttempt(questions, answers as never, { institutionId, userId, spaceId });
  const sql = db();
  const [attempt] = await sql<{ id: string }[]>`insert into attempts (user_id, space_id, set_id, submitted_at, answers, results, score, max_score)
    values (${userId}, ${spaceId}, ${id}, now(), ${sql.json(answers as never)}, ${sql.json(graded.results as never)}, ${graded.score}, ${graded.maxScore})
    returning id`;
  // Written answers held for the teacher (no AI marking without a guardian's consent) are not mistakes: keep them out of memory.
  const refs = questions.map((_, i) => `${id}:${i}`).filter((_, i) => !graded.results[i]?.pending);
  const kept = withoutHeld(questions, answers, graded.results);
  await safely("quiz", () => recordAttempt(userId, spaceId, "quiz", kept.questions, kept.answers, kept.results, { type: "attempt", id: attempt.id }, { refs }));
  await recordActivity(userId, spaceId);
  return graded;
}
