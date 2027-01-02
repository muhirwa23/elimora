import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { HttpError, notFound, readJson, route } from "@/lib/http";
import { hideMockResults, redactQuestion, withoutReviewTick } from "@/lib/study/grading";
import { mockFeedbackState, type AttemptTimes } from "@/lib/study/exam";
import { revealMockMistakes, safely } from "@/lib/memory";
import type { Question } from "@/lib/study/schemas";
import { deadlineOf, GRACE_MS, resolveHelpLevel, TIME_UP_MESSAGE, timePhase } from "@/lib/integrity";
import { ensureOfflineSafetySchema } from "@/lib/schema-0023";
import { resolveIntegrity } from "@/lib/exam-integrity";

async function load(userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  await ensureOfflineSafetySchema();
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
      settings: { timeLimitMinutes: number | null; helpLevel?: unknown; mock?: boolean; integrity?: unknown };
      questions: Question[];
      spaceId: string;
      createdBy: string | null;
      spaceKind: "class" | "personal";
      spaceSettings: { helpLevel?: unknown } | null;
      dbNow: string;
      saveDevice: string | null;
      saveSeq: string | null;
      savedAt: string | null;
    }[]
  >`select a.id, a.exam_id, a.started_at, a.submitted_at, a.answers, a.results, a.score, a.max_score, e.title, e.settings, e.questions, a.space_id,
      a.save_device, a.save_seq::text as save_seq, a.saved_at,
      e.created_by, s.kind as space_kind, s.settings as space_settings, now() as db_now
    from attempts a join exams e on e.id = a.exam_id join spaces s on s.id = a.space_id where a.id = ${id} and a.user_id = ${userId}`;
  if (!a) throw notFound("Attempt not found.");
  return a;
}

export const GET = route(async (_req, ctx: RouteContext<"/api/attempts/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { createdBy, spaceKind, spaceSettings, dbNow, saveDevice, saveSeq, savedAt, ...a } = await load(user.id, id);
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
      // What the exam notes while it is taken (leaving the page, pasting), so the student is told and the page knows.
      integrity: resolveIntegrity({ exam: a.settings.integrity, personalSpace: spaceKind === "personal", learnerOwn: createdBy === user.id }),
      // The last autosave (which browser, its save number, when), so answers kept on a device that are older than
      // it don't replace it.
      lastSave: { device: saveDevice, seq: saveSeq === null ? null : Number(saveSeq), savedAt },
    },
  });
});

const patchBody = z.object({
  answers: z.record(z.string(), z.unknown()),
  /** This browser's id for saves, and its save number (bigger for each newer save). Both or neither. */
  device: z.string().min(8).max(80).optional(),
  seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
});

/** Saves answers while the student works, so a dropped connection loses nothing. Refused once the time (plus 30 s) is up. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/attempts/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const a = await load(user.id, id);
  // Submitted on another tab or device: not an error for an autosave; the page reloads to show the result.
  if (a.submittedAt) return Response.json({ ok: false, submitted: true });
  const { answers, device, seq } = patchBody.parse(await readJson(req));
  const end = deadlineOf(a.startedAt, a.settings.timeLimitMinutes);
  if (timePhase(end, new Date(a.dbNow).getTime()) === "late") throw new HttpError(409, TIME_UP_MESSAGE, "time_up");
  // The time check is repeated inside the update, so a save racing the deadline can't slip through.
  const lastSave = end === null ? null : new Date(end + GRACE_MS);
  // A save from the same browser with a number no bigger than the last one is older than what's kept: it is skipped,
  // so an earlier save that arrives late can't put back older answers. Pages that send no number always save.
  const numbered = device !== undefined && seq !== undefined;
  const sql = db();
  const saved = await sql`update attempts set answers = ${sql.json(answers as never)},
      save_device = ${numbered ? device : null}, save_seq = ${numbered ? seq : null}, saved_at = now()
    where id = ${id} and submitted_at is null and (${lastSave}::timestamptz is null or now() <= ${lastSave}::timestamptz)
      and (${numbered}::boolean = false or save_device is distinct from ${numbered ? device : null} or save_seq is null or save_seq < ${numbered ? seq : 0})
    returning id`;
  if (!saved.length) {
    const [row] = await sql<{ submittedAt: string | null; saveDevice: string | null; saveSeq: string | null }[]>`
      select submitted_at, save_device, save_seq::text as save_seq from attempts where id = ${id}`;
    if (row?.submittedAt) return Response.json({ ok: false, submitted: true });
    if (numbered && row?.saveDevice === device && row.saveSeq !== null && Number(row.saveSeq) >= seq) return Response.json({ ok: true, stale: true });
    throw new HttpError(409, TIME_UP_MESSAGE, "time_up");
  }
  return Response.json({ ok: true });
});

