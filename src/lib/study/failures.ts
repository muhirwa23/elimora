import { db } from "../db";
import { ensureSetupSchema } from "../schema-0019";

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
  await ensureSetupSchema(); // jobs.finished_at (migration 0019)
  await sql`update jobs set status = 'failed', finished_at = now(), last_error = 'expired: took too long'
    where kind = 'study_set' and payload->>'setId' = ${setId} and status in ('queued', 'running')`;
  return true;
}

export interface RemakeState {
  status: "making" | "failed";
  error: string | null;
  /** The job's id, so the page can tell one failed remake from the next. */
  jobId: number;
}

/**
 * Where the latest "Remake" of a ready set stands, from its job: making, failed (with the message), or
 * nothing to show. A remake still making after STUCK_AFTER_MINUTES is marked failed, like a stuck set.
 */
export async function remakeState(setId: string): Promise<RemakeState | null> {
  const sql = db();
  const [job] = await sql<{ id: number; status: string; lastError: string | null; stale: boolean }[]>`
    select id, status, last_error, (coalesce(locked_at, created_at) < now() - (${STUCK_AFTER_MINUTES} || ' minutes')::interval) as stale
    from jobs where kind = 'study_set' and payload->>'setId' = ${setId} and payload->>'remake' = 'true'
    order by id desc limit 1`;
  if (!job || job.status === "done") return null;
  if (job.status === "failed") return { status: "failed", error: job.lastError, jobId: Number(job.id) };
  if (job.stale) {
    const msg = "Making the new version took too long. Please try again.";
    await ensureSetupSchema(); // jobs.finished_at (migration 0019)
    await sql`update jobs set status = 'failed', finished_at = now(), last_error = ${msg} where id = ${job.id} and status in ('queued', 'running')`;
    return { status: "failed", error: msg, jobId: Number(job.id) };
  }
  return { status: "making", error: null, jobId: Number(job.id) };
}
