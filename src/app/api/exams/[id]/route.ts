import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { spaceAccess } from "@/lib/access";
import { forbidden, notFound, readJson, route } from "@/lib/http";
import { redactQuestion } from "@/lib/study/grading";
import { kickJobs } from "@/lib/background";

// Queued AI work runs after the response (kickJobs), so give it room.
export const maxDuration = 300;
import type { Question } from "@/lib/study/schemas";

async function load(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [exam] = await db()<
    { id: string; spaceId: string; title: string; settings: Record<string, unknown>; status: string; error: string | null; questions: Question[] | null; published: boolean; createdBy: string; createdAt: string; sourceDocumentIds: string[]; referenceDocumentIds: string[] }[]
  >`select id, space_id, title, settings, status, error, questions, published, created_by, created_at, source_document_ids, reference_document_ids from exams where id = ${id}`;
  if (!exam) throw notFound("Exam not found.");
  return exam;
}

export const GET = route(async (_req, ctx: RouteContext<"/api/exams/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const exam = await load(id);
  const { access } = await spaceAccess(user, exam.spaceId);
  if (!exam.published && access !== "manage" && exam.createdBy !== user.id) throw notFound("Exam not found.");
  if (exam.status === "queued" || exam.status === "running") kickJobs();
  const attempts = await db()`select id, started_at, submitted_at, score, max_score from attempts where exam_id = ${id} and user_id = ${user.id} order by started_at desc limit 10`;
  const canSeeAnswers = access === "manage";
  return Response.json({
    exam: { ...exam, questions: exam.questions ? (canSeeAnswers ? exam.questions : exam.questions.map(redactQuestion)) : null },
    access,
    attempts,
  });
});

export const PATCH = route(async (req, ctx: RouteContext<"/api/exams/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const exam = await load(id);
  const { access } = await spaceAccess(user, exam.spaceId);
  if (access !== "manage") throw forbidden();
  const input = z.object({ published: z.boolean().optional(), title: z.string().trim().min(2).max(160).optional() }).parse(await readJson(req));
  await db()`update exams set published = ${input.published ?? exam.published}, title = ${input.title ?? exam.title} where id = ${id}`;
  return Response.json({ ok: true });
});

export const DELETE = route(async (_req, ctx: RouteContext<"/api/exams/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const exam = await load(id);
  const { access } = await spaceAccess(user, exam.spaceId);
  if (access !== "manage" && exam.createdBy !== user.id) throw forbidden();
  await db()`delete from exams where id = ${id}`;
  return Response.json({ ok: true });
});
