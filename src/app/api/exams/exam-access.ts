// Shared by the exam routes: loading an exam, and who may see or change it.
import { db } from "@/lib/db";
import type { Viewer } from "@/lib/auth";
import { spaceAccess, type SpaceAccess, type SpaceRow } from "@/lib/access";
import { forbidden, HttpError, notFound } from "@/lib/http";
import type { Question } from "@/lib/study/schemas";
import type { ExamSettings } from "@/lib/study/exam";
import { ensureExamReviewSchema } from "@/lib/schema-0018";

export interface ExamRow {
  id: string;
  spaceId: string;
  title: string;
  settings: ExamSettings & Record<string, unknown>;
  status: string;
  error: string | null;
  questions: Question[] | null;
  published: boolean;
  createdBy: string | null;
  createdAt: string;
  sourceDocumentIds: string[];
  referenceDocumentIds: string[];
  approvedAt: string | null;
  approvedBy: string | null;
}

export async function loadExam(id: string): Promise<ExamRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("Exam not found.");
  await ensureExamReviewSchema();
  const [exam] = await db()<ExamRow[]>`
    select id, space_id, title, settings, status, error, questions, published, created_by, created_at, source_document_ids,
      reference_document_ids, approved_at, approved_by
    from exams where id = ${id}`;
  if (!exam) throw notFound("Exam not found.");
  return exam;
}

/**
 * The viewer's access to the exam's course. Someone outside the course (another course's lecturer, another school)
 * gets 404, so an exam's existence isn't given away. An unshared exam is hidden from learners unless it is their own.
 */
export async function examAccess(user: Viewer, exam: ExamRow): Promise<{ space: SpaceRow; access: SpaceAccess }> {
  let res: { space: SpaceRow; access: SpaceAccess };
  try {
    res = await spaceAccess(user, exam.spaceId);
  } catch (err) {
    if (err instanceof HttpError && err.status === 403) throw notFound("Exam not found.");
    throw err;
  }
  if (!exam.published && res.access !== "manage" && exam.createdBy !== user.id) throw notFound("Exam not found.");
  return res;
}

/** For the routes that change questions: the course's lecturers only. */
export async function requireExamManager(user: Viewer, exam: ExamRow) {
  const res = await examAccess(user, exam);
  if (res.access !== "manage") throw forbidden("Only the course's lecturers can change the questions.");
  return res;
}

/**
 * Whether anyone else has started this exam (answers are stored by question position, so deleting or replacing waits).
 * The lecturer's own try-out attempts don't count.
 */
export async function hasAttempts(examId: string, exceptUserId: string): Promise<boolean> {
  const [row] = await db()<{ any: boolean }[]>`select exists (select 1 from attempts where exam_id = ${examId} and user_id <> ${exceptUserId}) as any`;
  return !!row?.any;
}

/**
 * Who has attempts on this exam, for delete and replace: "others" when anyone else has started it, else "own" when the
 * user has (their practice exam, or a lecturer's try-out), else null. Answers are kept by question number, so either
 * blocks a delete or replace that would move them.
 */
export async function whoStarted(examId: string, userId: string): Promise<"others" | "own" | null> {
  const [row] = await db()<{ others: boolean; own: boolean }[]>`
    select exists (select 1 from attempts where exam_id = ${examId} and user_id <> ${userId}) as others,
      exists (select 1 from attempts where exam_id = ${examId} and user_id = ${userId}) as own`;
  return row?.others ? "others" : row?.own ? "own" : null;
}
