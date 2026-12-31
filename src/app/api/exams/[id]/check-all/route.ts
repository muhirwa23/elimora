import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { readJson, route } from "@/lib/http";
import type { Question } from "@/lib/study/schemas";
import { loadExam, requireExamManager } from "../../exam-access";
import { changeQuestions, countSchema } from "../../question-edit";

/** "Mark all as checked": ticks every question (the page asks the lecturer to confirm first). Course lecturers only. */
export const POST = route(async (req, ctx: RouteContext<"/api/exams/[id]/check-all">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const exam = await loadExam(id);
  const { space } = await requireExamManager(user, exam);
  const { count } = z.object({ count: countSchema }).parse(await readJson(req));
  const ticked = await changeQuestions(id, count, (qs) => {
    const n = qs.filter((q) => q.reviewed === false).length;
    return { questions: qs.map((q) => ({ ...q, reviewed: true }) as Question), result: n };
  });
  await audit(user, "exam.check_all", { examId: id, ticked }, space.institutionId);
  return Response.json({ ok: true, ticked });
});
