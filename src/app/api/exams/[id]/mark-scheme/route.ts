import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { HttpError, route } from "@/lib/http";
import { markScheme } from "@/lib/study/grading";
import { mockAttemptOpen, mockFeedbackState, type AttemptTimes } from "@/lib/study/exam";
import { examAccess, loadExam } from "../../exam-access";

/**
 * The exam's mark scheme: each question's answer, accepted answers, key points and marks, and the total.
 * A lecturer sees it at any time. A student sees it only after handing in, and for a mock exam only once that
 * attempt's time is up and while no other attempt on it is still being taken.
 */
export const GET = route(async (_req, ctx: RouteContext<"/api/exams/[id]/mark-scheme">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const exam = await loadExam(id);
  const { access } = await examAccess(user, exam);
  if (exam.status !== "ready" || !exam.questions) throw new HttpError(409, "This exam is still being prepared.", "not_ready");
  if (access !== "manage") {
    const mine = await db()<(AttemptTimes & { dbNow: string })[]>`
      select id, started_at, submitted_at, now() as db_now from attempts where exam_id = ${id} and user_id = ${user.id}`;
    const done = mine.filter((a) => a.submittedAt);
    if (!done.length) throw new HttpError(403, "The mark scheme opens after you hand in the exam.", "not_handed_in");
    const now = new Date(done[0].dbNow).getTime();
    if (mockAttemptOpen(exam.settings, mine, now)) {
      throw new HttpError(403, "You have a mock attempt still going: the mark scheme opens when its time is up.", "mock_feedback_later");
    }
    if (done.every((a) => mockFeedbackState(exam.settings, a, mine, now).hidden)) {
      throw new HttpError(403, "This is a mock exam: the mark scheme opens when your time is up.", "mock_feedback_later");
    }
  }
  const { rows, total } = markScheme(exam.questions);
  return Response.json({ title: exam.title, rows, total, manage: access === "manage" });
});
