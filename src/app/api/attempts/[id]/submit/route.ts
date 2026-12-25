import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { recordActivity } from "@/lib/access";
import { badRequest, notFound, readJson, route } from "@/lib/http";
import { gradeAttempt } from "@/lib/study/grading";
import type { Question } from "@/lib/study/schemas";
import { recordAttempt, safely } from "@/lib/memory";

export const maxDuration = 120;

export const POST = route(async (req, ctx: RouteContext<"/api/attempts/[id]/submit">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { answers } = z.object({ answers: z.record(z.string(), z.unknown()) }).parse(await readJson(req));
  const sql = db();
  const [a] = await sql<{ spaceId: string; submittedAt: string | null; questions: Question[]; institutionId: string | null }[]>`
    select a.space_id, a.submitted_at, e.questions, sp.institution_id from attempts a join exams e on e.id = a.exam_id join spaces sp on sp.id = a.space_id where a.id = ${id} and a.user_id = ${user.id}`;
  if (!a) throw notFound();
  if (a.submittedAt) throw badRequest("Already submitted.");
  // Claim the attempt first so a double click can't grade it twice.
  const claimed = await sql`update attempts set submitted_at = now(), answers = ${sql.json(answers as never)} where id = ${id} and submitted_at is null returning id`;
  if (!claimed.length) throw badRequest("Already submitted.");
  const graded = await gradeAttempt(a.questions, answers as never, { institutionId: a.institutionId, userId: user.id, spaceId: a.spaceId });
  await sql`update attempts set results = ${sql.json(graded as never)}, score = ${graded.score}, max_score = ${graded.maxScore} where id = ${id}`;
  await safely("exam", () => recordAttempt(user.id, a.spaceId, "exam", a.questions, answers, graded.results, { type: "attempt", id }));
  await recordActivity(user.id, a.spaceId);
  return Response.json({ ok: true });
});
