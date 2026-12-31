// Shared by the routes that change an exam's questions: locks the exam row, checks the lecturer is looking at the
// same list of questions, and saves the new list.
import { z } from "zod";
import { db } from "@/lib/db";
import { badRequest, HttpError } from "@/lib/http";
import type { Question } from "@/lib/study/schemas";

export const EDIT_AFTER_ATTEMPTS_WARNING = "Saved. Students who already answered keep the marks they got.";
export const STALE_MESSAGE = "The questions changed since you opened this page. Reload it and try again.";

/** The question's position from the URL (0-based). */
export function indexFrom(raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 500) throw badRequest("Pick a question from this exam.");
  return n;
}

/** How many questions the lecturer's page showed: a delete moves positions, so a stale page is refused. */
export const countSchema = z.coerce.number().int().min(0).max(500);

/**
 * Runs `change` on the exam's current questions inside a transaction that locks the exam, and saves the result.
 * Refuses (409) when the exam isn't ready or the count the page saw differs from the stored one.
 */
export async function changeQuestions<T>(
  examId: string,
  seenCount: number,
  change: (questions: Question[], exam: { published: boolean }) => { questions: Question[]; result: T },
): Promise<T> {
  return db().begin(async (tx) => {
    const [row] = await tx<{ status: string; questions: Question[] | null; published: boolean }[]>`
      select status, questions, published from exams where id = ${examId} for update`;
    if (!row) throw new HttpError(404, "Exam not found.", "not_found");
    if (row.status !== "ready") throw new HttpError(409, "This exam is still being prepared. Try again when the questions are ready.", "not_ready");
    const current = row.questions ?? [];
    if (current.length !== seenCount) throw new HttpError(409, STALE_MESSAGE, "stale");
    const { questions, result } = change(current, { published: row.published });
    await tx`update exams set questions = ${tx.json(questions as never)} where id = ${examId}`;
    return result;
  }) as Promise<T>;
}
