import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit, requireManage } from "@/lib/access";
import { logStudentView } from "@/lib/privacy/access-log";
import { badRequest, notFound, readJson, route } from "@/lib/http";
import type { Question } from "@/lib/study/schemas";
import { applyTeacherMarks, type MarkedResult } from "@/lib/study/exam";

const body = z.object({
  marks: z
    .array(z.object({ index: z.number().int().min(0), score: z.number().min(0), feedback: z.string().trim().max(1000).optional() }))
    .min(1)
    .max(100),
});

/** A student's written answers on one attempt, for the lecturer to mark: answer, model answer and key points. */
export const GET = route(async (_req, ctx: RouteContext<"/api/attempts/[id]/mark">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const a = await loadForTeacher(id);
  const { space } = await requireManage(user, a.spaceId);
  // A named student's written answers: the school's activity log records who opened them.
  if (a.userId !== user.id) await logStudentView(user, { studentId: a.userId, spaceId: a.spaceId, institutionId: space.institutionId, what: "exam answers" });
  const results = resultList(a.results);
  const free = a.questions
    .map((q, index) => ({ q, index }))
    .filter(({ q }) => q.type === "free")
    .map(({ q, index }) => {
      const f = q as Extract<Question, { type: "free" }>;
      const r = results?.[index];
      return {
        index,
        prompt: f.prompt,
        marks: f.marks,
        modelAnswer: f.modelAnswer,
        keyPoints: f.keyPoints,
        answer: typeof a.answers?.[String(index)] === "string" ? (a.answers[String(index)] as string) : "",
        score: r?.score ?? null,
        feedback: r?.feedback ?? "",
        pending: !!r?.pending,
      };
    });
  return Response.json({ attempt: { id: a.id, name: a.name, submittedAt: a.submittedAt }, answers: free });
});

/** The lecturer marks written answers (those held for them, or any written answer they want to re-mark). */
export const POST = route(async (req, ctx: RouteContext<"/api/attempts/[id]/mark">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const a = await loadForTeacher(id);
  const { space } = await requireManage(user, a.spaceId);
  if (!a.submittedAt || !a.results) throw badRequest("This attempt hasn't been handed in and marked yet.");
  const { marks } = body.parse(await readJson(req));
  const list = resultList(a.results);
  if (!list) throw badRequest("This attempt can't be marked here.");
  const next = applyTeacherMarks(a.questions, list, marks);
  const score = next.reduce((n, r) => n + r.score, 0);
  const maxScore = next.reduce((n, r) => n + r.max, 0);
  const pendingCount = next.filter((r) => r.pending).length;
  const stored = Array.isArray(a.results) ? next : { ...(a.results as Record<string, unknown>), results: next, score, maxScore, pendingCount };
  const sql = db();
  await sql`update attempts set results = ${sql.json(stored as never)}, score = ${score}, max_score = ${maxScore} where id = ${id}`;
  // Ids only: which attempt, whose, which course. Never the marks' feedback text.
  if (space.institutionId) await audit(user, "attempt.mark", { attemptId: id, studentId: a.userId, spaceId: a.spaceId }, space.institutionId);
  return Response.json({ ok: true, score, maxScore, pendingCount });
});

async function loadForTeacher(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [a] = await db()<
    { id: string; spaceId: string; userId: string; submittedAt: string | null; answers: Record<string, unknown>; results: unknown; name: string; questions: Question[] | null }[]
  >`select a.id, a.space_id, a.user_id, a.submitted_at, a.answers, a.results, u.name,
      coalesce(e.questions, s.content->'questions') as questions
    from attempts a join users u on u.id = a.user_id
      left join exams e on e.id = a.exam_id left join study_sets s on s.id = a.set_id
    where a.id = ${id}`;
  if (!a || !a.questions) throw notFound("Attempt not found.");
  return { ...a, questions: a.questions };
}

/** Exam attempts keep { results: [...] }; quiz attempts keep the list itself. */
function resultList(results: unknown): MarkedResult[] | null {
  if (Array.isArray(results)) return results as MarkedResult[];
  const r = (results as { results?: unknown } | null)?.results;
  return Array.isArray(r) ? (r as MarkedResult[]) : null;
}
