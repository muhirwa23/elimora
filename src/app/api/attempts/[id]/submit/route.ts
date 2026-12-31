import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { recordActivity } from "@/lib/access";
import { badRequest, notFound, readJson, route } from "@/lib/http";
import { gradeAttempt } from "@/lib/study/grading";
import type { Question } from "@/lib/study/schemas";
import { recordAttempt, safely } from "@/lib/memory";
import { deadlineOf, resolveHelpLevel, timePhase } from "@/lib/integrity";
import { withoutHeld } from "@/lib/study/exam";

export const maxDuration = 120;

/**
 * Hands in an exam attempt. Within the time (or the 30 s after it) the answers sent now are marked. After that the
 * attempt is handed in by itself with the answers saved before the end, and marked late in its results.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/attempts/[id]/submit">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { answers } = z.object({ answers: z.record(z.string(), z.unknown()) }).parse(await readJson(req));
  const sql = db();
  const [a] = await sql<
    {
      spaceId: string;
      submittedAt: string | null;
      startedAt: string;
      savedAnswers: Record<string, unknown>;
      questions: Question[];
      settings: { timeLimitMinutes?: number | null; helpLevel?: unknown; mock?: boolean };
      createdBy: string | null;
      spaceKind: "class" | "personal";
      spaceSettings: { helpLevel?: unknown } | null;
      institutionId: string | null;
      dbNow: string;
    }[]
  >`
    select a.space_id, a.submitted_at, a.started_at, a.answers as saved_answers, e.questions, e.settings, e.created_by,
      sp.kind as space_kind, sp.settings as space_settings, sp.institution_id, now() as db_now
    from attempts a join exams e on e.id = a.exam_id join spaces sp on sp.id = a.space_id where a.id = ${id} and a.user_id = ${user.id}`;
  if (!a) throw notFound();
  if (a.submittedAt) throw badRequest("Already submitted.");
  const late = timePhase(deadlineOf(a.startedAt, a.settings.timeLimitMinutes), new Date(a.dbNow).getTime()) === "late";
  const final = late ? (a.savedAnswers ?? {}) : answers;
  // Claim the attempt first so a double click can't grade it twice.
  const claimed = await sql`update attempts set submitted_at = now(), answers = ${sql.json(final as never)} where id = ${id} and submitted_at is null returning id`;
  if (!claimed.length) throw badRequest("Already submitted.");
  const graded = await gradeAttempt(a.questions, final as never, { institutionId: a.institutionId, userId: user.id, spaceId: a.spaceId });
  const pendingCount = graded.results.filter((r) => r.pending).length;
  const helpLevel = resolveHelpLevel({ exam: a.settings.helpLevel, course: a.spaceSettings?.helpLevel, personalSpace: a.spaceKind === "personal", learnerOwn: a.createdBy === user.id });
  const results = { ...graded, late, pendingCount, helpLevel };
  await sql`update attempts set results = ${sql.json(results as never)}, score = ${graded.score}, max_score = ${graded.maxScore} where id = ${id}`;
  // Answers held for the teacher are not mistakes: leave them out of the student's memory until they are marked.
  const kept = withoutHeld(a.questions, final, graded.results);
  // A mock's mistakes are kept without the answers until its feedback opens (memory fills them in then), so a student
  // who hands in early can't read the answers off their memory or the tutor's recap.
  const mock = a.settings.mock === true;
  await safely("exam", () =>
    recordAttempt(user.id, a.spaceId, "exam", kept.questions, kept.answers, kept.results, { type: "attempt", id }, { hideMistakes: mock }),
  );
  await recordActivity(user.id, a.spaceId);
  return Response.json({ ok: true, late, pendingCount });
});
