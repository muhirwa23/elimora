import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { recordActivity, studySetAccess } from "@/lib/access";
import { badRequest, notFound, readJson, route } from "@/lib/http";
import { gradeAttempt } from "@/lib/study/grading";
import type { Question } from "@/lib/study/schemas";
import { recordAttempt, safely } from "@/lib/memory";
import { withoutHeld } from "@/lib/study/exam";

const body = z.object({ answers: z.record(z.string(), z.unknown()) });

/** Submit a quiz: answers are marked, mastery is updated and the attempt is kept for the dashboard. */
export const POST = route(async (req, ctx: RouteContext<"/api/study-sets/[id]/attempt">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { answers } = body.parse(await readJson(req));
  const [set] = await db()<{ spaceId: string; documentId: string | null; kind: string; content: { questions?: Question[] } | null }[]>`
    select space_id, document_id, kind, content from study_sets where id = ${id}`;
  if (!set) throw notFound();
  const { space } = await studySetAccess(user, set, id);
  if (set.kind !== "quiz" || !set.content?.questions) throw badRequest("This study set isn't a quiz.");
  const graded = await gradeAttempt(set.content.questions, answers as never, { institutionId: space.institutionId, userId: user.id, spaceId: set.spaceId });
  const sql = db();
  const [attempt] = await sql<{ id: string }[]>`insert into attempts (user_id, space_id, set_id, submitted_at, answers, results, score, max_score)
    values (${user.id}, ${set.spaceId}, ${id}, now(), ${sql.json(answers as never)}, ${sql.json(graded.results as never)}, ${graded.score}, ${graded.maxScore})
    returning id`;
  // Written answers held for the teacher (no AI marking without a guardian's consent) are not mistakes: keep them out of memory.
  const questions = set.content.questions;
  const refs = questions.map((_, i) => `${id}:${i}`).filter((_, i) => !graded.results[i]?.pending);
  const kept = withoutHeld(questions, answers, graded.results);
  await safely("quiz", () => recordAttempt(user.id, set.spaceId, "quiz", kept.questions, kept.answers, kept.results, { type: "attempt", id: attempt.id }, { refs }));
  await recordActivity(user.id, set.spaceId);
  return Response.json(graded);
});
