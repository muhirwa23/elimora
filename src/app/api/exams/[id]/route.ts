import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { spaceAccess } from "@/lib/access";
import { forbidden, notFound, readJson, route } from "@/lib/http";
import { redactQuestion } from "@/lib/study/grading";
import { kickJobs } from "@/lib/background";
import { HELP_LEVELS, resolveHelpLevel } from "@/lib/integrity";
import { logStudentView } from "@/lib/privacy/access-log";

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

/** The level in force for this exam for this viewer, and the course default (for the lecturer's picker). */
// A lecturer sees the level their students get; a student sees the level for them (their own practice exam is open).
function helpOf(exam: { settings: Record<string, unknown>; createdBy: string }, space: { kind: string; settings: Record<string, unknown> }, viewerId: string, manage: boolean) {
  return {
    helpLevel: resolveHelpLevel({ exam: exam.settings.helpLevel, course: space.settings?.helpLevel, personalSpace: space.kind === "personal", learnerOwn: !manage && exam.createdBy === viewerId }),
    courseHelpLevel: resolveHelpLevel({ course: space.settings?.helpLevel }),
    helpLevelSet: HELP_LEVELS.includes(exam.settings.helpLevel as never),
  };
}

export const GET = route(async (_req, ctx: RouteContext<"/api/exams/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const exam = await load(id);
  const { space, access } = await spaceAccess(user, exam.spaceId);
  if (!exam.published && access !== "manage" && exam.createdBy !== user.id) throw notFound("Exam not found.");
  if (exam.status === "queued" || exam.status === "running") kickJobs();
  const sql = db();
  const attempts = await sql`select id, started_at, submitted_at, score, max_score,
      coalesce((results->>'late')::boolean, false) as late, coalesce((results->>'pendingCount')::int, 0) as pending_count
    from attempts where exam_id = ${id} and user_id = ${user.id} order by started_at desc limit 10`;
  const canSeeAnswers = access === "manage";
  // The lecturer's list of the class's attempts: who, when, the mark, handed in late, answers still to mark.
  const showClass = access === "manage" && space.kind === "class";
  // Named students' marks: the school's activity log records who looked.
  if (showClass) await logStudentView(user, { spaceId: space.id, institutionId: space.institutionId, what: "test results" });
  const classAttempts =
    showClass
      ? await sql`select a.id, a.user_id, u.name, a.started_at, a.submitted_at, a.score, a.max_score,
            coalesce((a.results->>'late')::boolean, false) as late, coalesce((a.results->>'pendingCount')::int, 0) as pending_count,
            a.results->>'helpLevel' as help_level
          from attempts a join users u on u.id = a.user_id
          where a.exam_id = ${id} and a.user_id <> ${user.id} order by a.started_at desc limit 300`
      : undefined;
  return Response.json({
    exam: { ...exam, questions: exam.questions ? (canSeeAnswers ? exam.questions : exam.questions.map(redactQuestion)) : null, ...helpOf(exam, space, user.id, access === "manage") },
    access,
    attempts,
    ...(classAttempts ? { classAttempts } : {}),
  });
});

export const PATCH = route(async (req, ctx: RouteContext<"/api/exams/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const exam = await load(id);
  const { access } = await spaceAccess(user, exam.spaceId);
  if (access !== "manage") throw forbidden();
  const input = z
    .object({
      published: z.boolean().optional(),
      title: z.string().trim().min(2).max(160).optional(),
      // null = follow the course default again. Takes effect at once, also for students already in the test.
      helpLevel: z.enum(HELP_LEVELS).nullable().optional(),
    })
    .parse(await readJson(req));
  const settings = { ...exam.settings };
  if (input.helpLevel === null) delete settings.helpLevel;
  else if (input.helpLevel) settings.helpLevel = input.helpLevel;
  await db()`update exams set published = ${input.published ?? exam.published}, title = ${input.title ?? exam.title},
    settings = ${db().json(settings as never)} where id = ${id}`;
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
