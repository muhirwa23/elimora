import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { notFound, readJson, route } from "@/lib/http";
import { redactQuestion } from "@/lib/study/grading";
import type { Question } from "@/lib/study/schemas";

async function load(userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [a] = await db()<
    { id: string; examId: string; startedAt: string; submittedAt: string | null; answers: Record<string, unknown>; results: unknown; score: number | null; maxScore: number | null; title: string; settings: { timeLimitMinutes: number | null }; questions: Question[]; spaceId: string }[]
  >`select a.id, a.exam_id, a.started_at, a.submitted_at, a.answers, a.results, a.score, a.max_score, e.title, e.settings, e.questions, a.space_id
    from attempts a join exams e on e.id = a.exam_id where a.id = ${id} and a.user_id = ${userId}`;
  if (!a) throw notFound("Attempt not found.");
  return a;
}

export const GET = route(async (_req, ctx: RouteContext<"/api/attempts/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const a = await load(user.id, id);
  const done = !!a.submittedAt;
  const deadline = a.settings.timeLimitMinutes ? new Date(new Date(a.startedAt).getTime() + a.settings.timeLimitMinutes * 60000).toISOString() : null;
  return Response.json({
    attempt: { ...a, questions: done ? a.questions : a.questions.map(redactQuestion), deadline },
  });
});

/** Saves answers while the student works, so a dropped connection loses nothing. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/attempts/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const a = await load(user.id, id);
  // Submitted on another tab or device: not an error for an autosave; the page reloads to show the result.
  if (a.submittedAt) return Response.json({ ok: false, submitted: true });
  const { answers } = z.object({ answers: z.record(z.string(), z.unknown()) }).parse(await readJson(req));
  await db()`update attempts set answers = ${db().json(answers as never)} where id = ${id}`;
  return Response.json({ ok: true });
});
