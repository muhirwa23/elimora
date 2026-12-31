import { z } from "zod";
import { aiAllowed, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { forbidden, HttpError, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { writeReplacement } from "@/lib/study/exam";
import { loadExam, requireExamManager, whoStarted } from "../../../../exam-access";
import { changeQuestions, countSchema, indexFrom, STALE_MESSAGE } from "../../../../question-edit";

export const maxDuration = 120;

/**
 * Replace one question with a new one from the same material: same type, concept and marks, written by the AI (or
 * Algojua's offline writer when the course has no model). The new question is unchecked. Course lecturers only, and
 * only while students can't see the exam and nobody (the lecturer included) has started it.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/exams/[id]/questions/[index]/replace">) => {
  const user = await requireUser();
  const { id, index: raw } = await ctx.params;
  const exam = await loadExam(id);
  const { space } = await requireExamManager(user, exam);
  if (!aiAllowed(user)) throw forbidden("Your school needs a parent or guardian's consent first.");
  const index = indexFrom(raw);
  const { count } = z.object({ count: countSchema }).parse(await readJson(req));
  if (exam.status !== "ready" || !exam.questions) throw new HttpError(409, "This exam is still being prepared. Try again when the questions are ready.", "not_ready");
  if (exam.questions.length !== count) throw new HttpError(409, STALE_MESSAGE, "stale");
  if (exam.published && space.kind === "class") {
    throw new HttpError(409, "Students can see this exam. Hide it from them before you replace a question, so they only see checked questions.", "shared");
  }
  const started = await whoStarted(id, user.id);
  if (started === "others") {
    throw new HttpError(409, "Students have already started this exam, so questions can't be replaced. Edit the question instead, or make a new exam.", "has_attempts");
  }
  if (started === "own") {
    throw new HttpError(409, "You have already taken this exam, so questions can't be replaced: your answers are kept by question number. Edit the question instead, or make a new exam.", "has_attempts");
  }
  const old = exam.questions[index];
  if (!old) throw new HttpError(409, "That question isn't in this exam any more. Reload the page.", "stale");
  await rateLimit(`ai-exam-replace:${user.id}`, 30, 10 * 60_000);
  const fresh = await writeReplacement({ ...exam, questions: exam.questions }, index, user.id, { classExam: space.kind === "class" });
  const question = await changeQuestions(id, count, (qs, ex) => {
    // Someone changed this question, or shared the exam, while the new one was being written.
    if (qs[index]?.prompt !== old.prompt) throw new HttpError(409, STALE_MESSAGE, "stale");
    if (ex.published && space.kind === "class") throw new HttpError(409, "Students can see this exam now. Hide it before you replace a question.", "shared");
    const next = qs.map((q, i) => (i === index ? fresh : q));
    return { questions: next, result: fresh };
  });
  await audit(user, "exam.question_replace", { examId: id, index }, space.institutionId);
  return Response.json({ ok: true, question });
});
