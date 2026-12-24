import { db } from "../db";

export async function markFailed(kind: string, payload: Record<string, unknown>, message: string) {
  const msg = message.slice(0, 500);
  if (kind === "ingest") await db()`update documents set status = 'failed', error = ${msg} where id = ${String(payload.documentId)}`;
  if (kind === "study_set") await db()`update study_sets set status = 'failed', error = ${msg}, updated_at = now() where id = ${String(payload.setId)}`;
  if (kind === "exam") await db()`update exams set status = 'failed', error = ${msg} where id = ${String(payload.examId)}`;
}
