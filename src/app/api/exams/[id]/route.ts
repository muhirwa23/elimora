import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { forbidden, HttpError, readJson, route } from "@/lib/http";
import { redactQuestion, topicAverages } from "@/lib/study/grading";
import { shareProblem, uncheckedCount } from "@/lib/study/exam";
import { kickJobs } from "@/lib/background";
import { HELP_LEVELS, resolveHelpLevel } from "@/lib/integrity";
import { INTEGRITY_MODES, integrityFor, isIntegrityMode, resolveIntegrity } from "@/lib/exam-integrity";
import { logStudentView } from "@/lib/privacy/access-log";
import { examAccess, loadExam } from "../exam-access";

// Queued AI work runs after the response (kickJobs), so give it room.
export const maxDuration = 300;

/** The level in force for this exam for this viewer, and the course default (for the lecturer's picker). */
// A lecturer sees the level their students get; a student sees the level for them (their own practice exam is open).
function helpOf(exam: { settings: Record<string, unknown>; createdBy: string | null }, space: { kind: string; settings: Record<string, unknown> }, viewerId: string, manage: boolean) {
  return {
    helpLevel: resolveHelpLevel({ exam: exam.settings.helpLevel, course: space.settings?.helpLevel, personalSpace: space.kind === "personal", learnerOwn: !manage && exam.createdBy === viewerId }),
    courseHelpLevel: resolveHelpLevel({ course: space.settings?.helpLevel }),
    helpLevelSet: HELP_LEVELS.includes(exam.settings.helpLevel as never),
    integrity: resolveIntegrity({ exam: exam.settings.integrity, personalSpace: space.kind === "personal", learnerOwn: !manage && exam.createdBy === viewerId }),
    integritySet: isIntegrityMode(exam.settings.integrity),
  };
}

type ResultsJson = { results?: { score: number; max: number; pending?: boolean }[] } | null;

export const GET = route(async (_req, ctx: RouteContext<"/api/exams/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const exam = await loadExam(id);
  const { space, access } = await examAccess(user, exam);
  if (exam.status === "queued" || exam.status === "running") kickJobs();
  const sql = db();
  const attempts = await sql`select id, started_at, submitted_at, score, max_score,
      coalesce((results->>'late')::boolean, false) as late, coalesce((results->>'pendingCount')::int, 0) as pending_count
    from attempts where exam_id = ${id} and user_id = ${user.id} order by started_at desc limit 10`;
  const manage = access === "manage";
  // The lecturer's list of the class's attempts: who, when, the mark, handed in late, answers still to mark.
  const showClass = manage && space.kind === "class";
  // Named students' marks: the school's activity log records who looked.
  if (showClass) await logStudentView(user, { spaceId: space.id, institutionId: space.institutionId, what: "test results" });
  const classRows = showClass
    ? await sql<({ results: ResultsJson } & Record<string, unknown>)[]>`
        select a.id, a.user_id, u.name, a.started_at, a.submitted_at, a.score, a.max_score,
            coalesce((a.results->>'late')::boolean, false) as late, coalesce((a.results->>'pendingCount')::int, 0) as pending_count,
            a.results->>'helpLevel' as help_level, a.results
          from attempts a join users u on u.id = a.user_id
          where a.exam_id = ${id} and a.user_id <> ${user.id} order by a.started_at desc limit 300`
    : undefined;
  // What the integrity watch noted for each attempt (left the page, copied, pasted, left full screen).
  const integrity = classRows ? await integrityFor(classRows.map((r) => String(r.id))) : undefined;
  const classAttempts = classRows?.map((row) => {
    const { results: _r, ...rest } = row;
    void _r;
    return { ...rest, integrity: integrity?.get(String(row.id)) ?? null };
  });
  const questions = exam.questions ?? [];
  // The class's average per topic tag (handed-in attempts only), when the questions have topics.
  const topicResults = classRows && questions.some((q) => q.topic) ? topicAverages(questions, classRows.filter((r) => r.results)) : undefined;
  const { approvedBy, approvedAt, ...shown } = exam;
  return Response.json({
    exam: {
      ...shown,
      questions: exam.questions ? (manage ? exam.questions : exam.questions.map(redactQuestion)) : null,
      ...helpOf(exam, space, user.id, manage),
      mock: exam.settings.mock === true,
      ...(manage ? { approvedAt, approvedBy, review: { needed: exam.settings.review === true, unchecked: uncheckedCount(exam.questions), total: questions.length, started: (classRows?.length ?? 0) > 0 } } : {}),
    },
    access,
    attempts,
    ...(classAttempts ? { classAttempts, ...(topicResults ? { topicResults } : {}) } : {}),
  });
});

export const PATCH = route(async (req, ctx: RouteContext<"/api/exams/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const exam = await loadExam(id);
  const { space, access } = await examAccess(user, exam);
  if (access !== "manage") throw forbidden();
  const input = z
    .object({
      published: z.boolean().optional(),
      title: z.string().trim().min(2).max(160).optional(),
      // null = follow the course default again. Takes effect at once, also for students already in the test.
      helpLevel: z.enum(HELP_LEVELS).nullable().optional(),
      // What the exam notes while students take it; null = the default (record for a class exam).
      integrity: z.enum(INTEGRITY_MODES).nullable().optional(),
    })
    .parse(await readJson(req));
  const settings = { ...exam.settings };
  if (input.helpLevel !== undefined && settings.mock === true && input.helpLevel !== "off") {
    throw new HttpError(400, "A mock exam keeps the tutor off.", "mock_tutor_off");
  }
  if (input.helpLevel === null) delete settings.helpLevel;
  else if (input.helpLevel) settings.helpLevel = input.helpLevel;
  if (input.integrity === null) delete settings.integrity;
  else if (input.integrity) settings.integrity = input.integrity;
  const sharing = input.published === true && !exam.published;
  const classExam = space.kind === "class";
  if (sharing) {
    // Students see a class exam only once it is ready and the lecturer has checked every question.
    const problem = classExam ? shareProblem(exam) : exam.status === "ready" ? null : shareProblem(exam);
    if (problem) throw new HttpError(409, problem, "not_checked");
  }
  const sql = db();
  // The checks are repeated inside the update, so a question unticked or replaced at the same moment can't slip through.
  const updated = await sql<{ id: string }[]>`update exams set published = ${input.published ?? exam.published}, title = ${input.title ?? exam.title},
    settings = ${sql.json(settings as never)},
    approved_at = case when ${sharing} then now() else approved_at end,
    approved_by = case when ${sharing} then ${user.id}::uuid else approved_by end
    where id = ${id} and (not ${sharing} or (status = 'ready' and jsonb_array_length(coalesce(questions, '[]'::jsonb)) > 0
      and (not ${classExam} or not jsonb_path_exists(coalesce(questions, '[]'::jsonb), '$[*] ? (@.reviewed == false)'))))
    returning id`;
  if (!updated.length) throw new HttpError(409, "The questions changed while you were sharing. Reload the page and try again.", "not_checked");
  return Response.json({ ok: true });
});

export const DELETE = route(async (_req, ctx: RouteContext<"/api/exams/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const exam = await loadExam(id);
  const { access } = await examAccess(user, exam);
  if (access !== "manage" && exam.createdBy !== user.id) throw forbidden();
  await db()`delete from exams where id = ${id}`;
  return Response.json({ ok: true });
});
