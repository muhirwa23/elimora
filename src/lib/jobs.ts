import { friendlyAiError } from "./ai/provider";
import { db } from "./db";
import { ensureSetupSchema } from "./schema-0019";

export type JobKind = "ingest" | "study_set" | "exam";

export async function enqueue(kind: JobKind, payload: Record<string, unknown>): Promise<number> {
  const [row] = await db()<{ id: number }[]>`
    insert into jobs (kind, payload) values (${kind}, ${db().json(payload as never)}) returning id`;
  return Number(row.id);
}

interface JobRow {
  id: number;
  kind: JobKind;
  payload: Record<string, unknown>;
  attempts: number;
}

const MAX_ATTEMPTS = 3;
const STALE_TIMEOUT_ERROR = "Job timed out after maximum attempts";

async function claim(): Promise<JobRow | null> {
  const [job] = await db()<JobRow[]>`
    update jobs set status = 'running', locked_at = now(), attempts = attempts + 1
    where id = (
      select id from jobs
      where (status = 'queued' and run_after <= now())
         or (status = 'running' and locked_at < now() - interval '6 minutes' and attempts < ${MAX_ATTEMPTS})
      order by id
      for update skip locked
      limit 1
    )
    returning id, kind, payload, attempts`;
  return job ?? null;
}

async function handle(job: JobRow): Promise<void> {
  switch (job.kind) {
    case "ingest": {
      const { runIngest } = await import("./ingest");
      await runIngest(String(job.payload.documentId));
      return;
    }
    case "study_set": {
      const { runStudySet } = await import("./study/run");
      await runStudySet(String(job.payload.setId), { remake: job.payload.remake === true });
      return;
    }
    case "exam": {
      const { runExamGeneration } = await import("./study/exam");
      await runExamGeneration(String(job.payload.examId));
      return;
    }
  }
}

async function onFailure(job: JobRow, err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`job ${job.id} (${job.kind}) failed:`, err);
  // A busy or failing AI model is already retried (and a backup model tried) inside the call. Retrying the whole
  // job again would keep the student waiting for minutes, so AI failures end the job and show Try again.
  // Some failures say themselves that trying again soon won't help (a used-up daily quota, a private video).
  const giveUp = (err as { final?: unknown })?.final === true;
  const final = giveUp || job.attempts >= MAX_ATTEMPTS || (job.kind !== "ingest" && (isAiError(err) || /^The AI model/.test(msg)));
  if (final) {
    // Learners see this message, so AI failures are put in plain words (and never carry a key). Reading a
    // document writes its own messages for students, so those are shown as they are.
    const shown = isAiError(err)
      ? friendlyAiError(err)
      : giveUp || job.kind === "ingest" || !/^The AI model/.test(msg)
        ? msg
        : "The AI model returned something we couldn't use. Please try again.";
    if (job.payload.remake === true) {
      // A failed remake leaves the set's current version alone; the job keeps the message to show.
      await db()`update jobs set status = 'failed', last_error = ${shown.slice(0, 500)}, finished_at = now() where id = ${job.id}`;
      return;
    }
    await db()`update jobs set status = 'failed', last_error = ${msg}, finished_at = now() where id = ${job.id}`;
    const { markFailed } = await import("./study/failures");
    await markFailed(job.kind, job.payload, shown);
  } else {
    const wait = job.attempts * 20;
    await db()`update jobs set status = 'queued', last_error = ${msg},
      run_after = now() + (${wait} || ' seconds')::interval where id = ${job.id}`;
    // The document says what's happening while it waits (the reader shows it under "Reading…").
    if (job.kind === "ingest") await db()`update documents set status = 'queued', error = ${`Trying again in ${wait} seconds (attempt ${job.attempts + 1} of ${MAX_ATTEMPTS}).`} where id = ${String(job.payload.documentId)}`;
  }
}

/**
 * A worker that died mid-job (a serverless timeout, a crash) leaves the job "running". Once it has used all
 * its attempts it is failed here, with the document, study set or exam it was making, instead of being
 * picked up again forever.
 */
export async function failExhaustedStaleJobs(): Promise<number> {
  const rows = await db()<{ id: number; kind: JobKind; payload: Record<string, unknown> }[]>`
    update jobs set status = 'failed', last_error = ${STALE_TIMEOUT_ERROR}, finished_at = now()
    where status = 'running' and locked_at < now() - interval '6 minutes' and attempts >= ${MAX_ATTEMPTS}
    returning id, kind, payload`;
  for (const job of rows) {
    // A failed remake leaves the set's current version alone; the job keeps the message to show.
    if (job.payload.remake === true) continue;
    const { markFailed } = await import("./study/failures");
    await markFailed(job.kind, job.payload, STALE_TIMEOUT_ERROR);
  }
  return rows.length;
}

export interface RunJobsOptions {
  /**
   * When nothing is due, wait for a retry scheduled soon (run_after) if it fits the budget. The worker and cron
   * want this; serverless after() hooks pass false so they run what is due now and exit instead of sleeping.
   */
  waitForFuture?: boolean;
}

/** Runs queued jobs until none are left or the time budget is used. Safe to call from many places at once. */
export async function runJobs(budgetMs = 240_000, options: RunJobsOptions = {}): Promise<number> {
  const waitForFuture = options.waitForFuture !== false;
  const started = Date.now();
  let count = 0;
  // Jobs record when they finish (finished_at, migration 0019), so how long work takes can be measured.
  await ensureSetupSchema();
  await failExhaustedStaleJobs();
  while (Date.now() - started < budgetMs) {
    const job = await claim();
    if (!job) {
      if (!waitForFuture) break;
      // A job waiting to be tried again soon is run here, on its own, rather than when someone next uses the app.
      const [next] = await db()<{ ms: number }[]>`
        select greatest(0, extract(epoch from (min(run_after) - now())) * 1000)::int as ms from jobs where status = 'queued'`;
      const waitMs = next?.ms;
      if (waitMs == null || Date.now() - started + waitMs + 5_000 > budgetMs) break;
      await new Promise((r) => setTimeout(r, waitMs + 250));
      continue;
    }
    try {
      await handle(job);
      await db()`update jobs set status = 'done', last_error = null, finished_at = now() where id = ${job.id}`;
    } catch (err) {
      await onFailure(job, err);
    }
    count++;
  }
  return count;
}

/** An error thrown by the AI client (it carries an HTTP status or a connection failure), not by our own code. */
function isAiError(err: unknown): boolean {
  const e = err as { status?: unknown; constructor?: { name?: string } };
  return typeof e?.status === "number" || /APIError|APIConnection/.test(e?.constructor?.name ?? "");
}
