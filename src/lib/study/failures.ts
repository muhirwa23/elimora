import { db } from "../db";

export async function markFailed(kind: string, payload: Record<string, unknown>, message: string) {
  const msg = message.slice(0, 500);
  if (kind === "ingest") await db()`update documents set status = 'failed', error = ${msg} where id = ${String(payload.documentId)}`;
  if (kind === "study_set") await db()`update study_sets set status = 'failed', error = ${msg}, updated_at = now() where id = ${String(payload.setId)}`;
  if (kind === "exam") await db()`update exams set status = 'failed', error = ${msg} where id = ${String(payload.examId)}`;
}

/** A set still "making" after this long has lost its worker (a timed-out function, say). AI calls give up well before. */
export const STUCK_AFTER_MINUTES = 4;

/**
 * Stops an endless spinner: a study set queued or running for too long is marked failed (with its job),
 * so the page shows the error and a Try again button. Returns true when it did.
 */
export async function expireIfStuck(setId: string): Promise<boolean> {
  const sql = db();
  const rows = await sql`
    update study_sets set status = 'failed', error = 'Making this took too long. Please try again.', updated_at = now()
    where id = ${setId} and status in ('queued', 'running') and updated_at < now() - (${STUCK_AFTER_MINUTES} || ' minutes')::interval
    returning id`;
  if (!rows.length) return false;
  await sql`update jobs set status = 'failed', last_error = 'expired: took too long'
    where kind = 'study_set' and payload->>'setId' = ${setId} and status in ('queued', 'running')`;
  return true;
}
