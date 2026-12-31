import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { HttpError, readJson, route } from "@/lib/http";
import { applyQuestionEdit } from "@/lib/study/exam";
import type { Question } from "@/lib/study/schemas";
import { hasAttempts, loadExam, requireExamManager, whoStarted } from "../../../exam-access";
import { changeQuestions, countSchema, EDIT_AFTER_ATTEMPTS_WARNING, indexFrom } from "../../../question-edit";

const patchBody = z.object({
  count: countSchema,
  /** The whole edited question, of the same type. An edited question counts as checked. */
  question: z.unknown().optional(),
  /** The lecturer's "Checked" tick. */
  reviewed: z.boolean().optional(),
});

/** Edit one question, or tick or untick it as checked. Course lecturers only. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/exams/[id]/questions/[index]">) => {
  const user = await requireUser();
  const { id, index: raw } = await ctx.params;
  const exam = await loadExam(id);
  const { space } = await requireExamManager(user, exam);
  const index = indexFrom(raw);
  const input = patchBody.parse(await readJson(req));
  if (input.question === undefined && input.reviewed === undefined) throw new HttpError(400, "Nothing to change.", "bad_request");
  const started = input.question !== undefined && (await hasAttempts(id, user.id));
  const question = await changeQuestions(id, input.count, (qs, ex) => {
    if (!qs[index]) throw new HttpError(409, "That question isn't in this exam any more. Reload the page.", "stale");
    let next = input.question !== undefined ? applyQuestionEdit(qs, index, input.question) : [...qs];
    if (input.reviewed !== undefined) {
      if (!input.reviewed && ex.published && space.kind === "class") {
        throw new HttpError(409, "Students can see this exam. Hide it from them before you uncheck a question.", "shared");
      }
      next = next.map((q, i) => (i === index ? ({ ...q, reviewed: input.reviewed } as Question) : q));
    }
    return { questions: next, result: next[index] };
  });
  if (input.question !== undefined) await audit(user, "exam.question_edit", { examId: id, index }, space.institutionId);
  return Response.json({ ok: true, question, ...(started ? { warning: EDIT_AFTER_ATTEMPTS_WARNING } : {}) });
});

/** Delete one question, before anyone (the lecturer included) has started the exam. Course lecturers only. `?count=` is how many the page showed. */
export const DELETE = route(async (req, ctx: RouteContext<"/api/exams/[id]/questions/[index]">) => {
  const user = await requireUser();
  const { id, index: raw } = await ctx.params;
  const exam = await loadExam(id);
  const { space } = await requireExamManager(user, exam);
  const index = indexFrom(raw);
  const count = countSchema.parse(new URL(req.url).searchParams.get("count") ?? "");
  const started = await whoStarted(id, user.id);
  if (started === "others") {
    throw new HttpError(
      409,
      "Students have already started this exam, so questions can't be deleted: their answers are kept by question number. Edit the question instead, or make a new exam.",
      "has_attempts",
    );
  }
  if (started === "own") {
    throw new HttpError(
      409,
      "You have already taken this exam, so questions can't be deleted: your answers are kept by question number. Edit the question instead, or make a new exam.",
      "has_attempts",
    );
  }
  const left = await changeQuestions(id, count, (qs) => {
    if (!qs[index]) throw new HttpError(409, "That question isn't in this exam any more. Reload the page.", "stale");
    if (qs.length <= 1) throw new HttpError(409, "An exam needs at least one question. Replace this one instead.", "last_question");
    const next = qs.filter((_, i) => i !== index);
    return { questions: next, result: next.length };
  });
  await audit(user, "exam.question_delete", { examId: id, index }, space.institutionId);
  return Response.json({ ok: true, count: left });
});
