import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { HttpError, notFound, readJson, route } from "@/lib/http";
import { hideMockResults, redactQuestion, withoutReviewTick } from "@/lib/study/grading";
import { mockFeedbackState, type AttemptTimes } from "@/lib/study/exam";
import { revealMockMistakes, safely } from "@/lib/memory";
import type { Question } from "@/lib/study/schemas";
import { deadlineOf, GRACE_MS, resolveHelpLevel, TIME_UP_MESSAGE, timePhase } from "@/lib/integrity";

async function load(userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [a] = await db()<
    {
      id: string;
      examId: string;
      startedAt: string;
      submittedAt: string | null;
      answers: Record<string, unknown>;
      results: unknown;
      score: number | null;
      maxScore: number | null;
      title: string;
      settings: { timeLimitMinutes: number | null; helpLevel?: unknown; mock?: boolean };
      questions: Question[];
      spaceId: string;
      createdBy: string | null;
      spaceKind: "class" | "personal";
      spaceSettings: { helpLevel?: unknown } | null;
      dbNow: string;
    }[]
  >`select a.id, a.exam_id, a.started_at, a.submitted_at, a.answers, a.results, a.score, a.max_score, e.title, e.settings, e.questions, a.space_id,
      e.created_by, s.kind as space_kind, s.settings as space_settings, now() as db_now
    from attempts a join exams e on e.id = a.exam_id join spaces s on s.id = a.space_id where a.id = ${id} and a.user_id = ${userId}`;
  if (!a) throw notFound("Attempt not found.");
  return a;
}

export const GET = route(async (_req, ctx: RouteContext<"/api/attempts/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { createdBy, spaceKind, spaceSettings, dbNow, ...a } = await load(user.id, id);
  const done = !!a.submittedAt;
  const end = deadlineOf(a.startedAt, a.settings.timeLimitMinutes);
  const helpLevel = resolveHelpLevel({ exam: a.settings.helpLevel, course: spaceSettings?.helpLevel, personalSpace: spaceKind === "personal", learnerOwn: createdBy === user.id });
  // A mock exam keeps its answers and feedback hidden until the attempt's own time is over, even after an early hand-in,
  // and while the student is taking another attempt on it.
  let feedback = { hidden: false, at: null as string | null };
  if (done && a.settings.mock === true) {
    const mine = await db()<AttemptTimes[]>`select id, started_at, submitted_at from attempts where exam_id = ${a.examId} and user_id = ${user.id}`;
    feedback = mockFeedbackState(a.settings, a, mine, new Date(dbNow).getTime());
    // Open now: the student's memory gets this attempt's real mistakes (kept vague since hand-in).
    if (!feedback.hidden) await safely("exam", () => revealMockMistakes(user.id, a.id));
  }
  const hidden = feedback.hidden;
  return Response.json({
    attempt: {
      ...a,
      questions: done && !hidden ? a.questions.map(withoutReviewTick) : a.questions.map(redactQuestion),
      results: hidden ? hideMockResults(a.results as never, feedback.at) : a.results,
      deadline: end === null ? null : new Date(end).toISOString(),
      // The server's clock, so the page's timer can follow the server even when the phone's clock is wrong.
      serverNow: new Date(dbNow).toISOString(),
      timeUp: !done && timePhase(end, new Date(dbNow).getTime()) === "late",
      helpLevel,
    },
  });
});

/** Saves answers while the student works, so a dropped connection loses nothing. Refused once the time (plus 30 s) is up. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/attempts/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const a = await load(user.id, id);
  // Submitted on another tab or device: not an error for an autosave; the page reloads to show the result.
  if (a.submittedAt) return Response.json({ ok: false, submitted: true });
  const { answers } = z.object({ answers: z.record(z.string(), z.unknown()) }).parse(await readJson(req));
  const end = deadlineOf(a.startedAt, a.settings.timeLimitMinutes);
  if (timePhase(end, new Date(a.dbNow).getTime()) === "late") throw new HttpError(409, TIME_UP_MESSAGE, "time_up");
  // The time check is repeated inside the update, so a save racing the deadline can't slip through.
  const lastSave = end === null ? null : new Date(end + GRACE_MS);
  const saved = await db()`update attempts set answers = ${db().json(answers as never)}
    where id = ${id} and submitted_at is null and (${lastSave}::timestamptz is null or now() <= ${lastSave}::timestamptz)
    returning id`;
  if (!saved.length) {
    const [row] = await db()<{ submittedAt: string | null }[]>`select submitted_at from attempts where id = ${id}`;
    if (row?.submittedAt) return Response.json({ ok: false, submitted: true });
    throw new HttpError(409, TIME_UP_MESSAGE, "time_up");
  }
  return Response.json({ ok: true });
});
