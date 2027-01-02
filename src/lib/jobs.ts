import { friendlyAiError } from "./ai/provider";
import { db } from "./db";
import { ensureSetupSchema } from "./schema-0019";

export type JobKind = "ingest" | "study_set" | "exam" | "safety_recheck";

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
export const ALL_JOB_KINDS: JobKind[] = ["ingest", "study_set", "exam", "safety_recheck"];
/**
 * Reading a photo, a video or a scan with the AI can take minutes (VISION_DEADLINE_MS, plus saving and embedding),
 * so such a job is only claimed when the run has at least this long left before its host stops it.
 */
export const INGEST_MIN_MS = 240_000;
/**
 * Documents that read in seconds without the AI looking at pictures, claimed in a shorter run too. A PDF is among
 * them until it turns out to be a scan: then it is handed back (IngestDeferred) and waits for a long run.
 */
export const QUICK_DOCUMENT_KINDS = ["pdf", "docx", "pptx", "text", "web"];
/** Pages of a scan read so far are kept on its job under this key, so a retry doesn't pay to read them again. */
const SCAN_PAGES_KEY = "scanPages";
/** Set on an ingest job handed back for lack of time: only a long run claims it again. */
const NEEDS_LONG_RUN_KEY = "needsLongRun";

/** What a run may claim now: the kinds it was given, and whether there is time for any document (a long run). */
export function claimRule(kinds: JobKind[], stopAt: number, nowMs: number): { kinds: JobKind[]; longRun: boolean } {
  return { kinds, longRun: stopAt - nowMs >= INGEST_MIN_MS };
}

async function claim(rule: { kinds: JobKind[]; longRun: boolean }): Promise<JobRow | null> {
  if (!rule.kinds.length) return null;
  const [job] = await db()<JobRow[]>`
    update jobs set status = 'running', locked_at = now(), attempts = attempts + 1
    where id = (
      select j.id from jobs j
      where ((j.status = 'queued' and j.run_after <= now())
         or (j.status = 'running' and j.locked_at < now() - interval '6 minutes' and j.attempts < ${MAX_ATTEMPTS}))
        and j.kind = any(${rule.kinds}::text[])
        and (j.kind <> 'ingest' or ${rule.longRun}::boolean or (
          not (j.payload ? ${NEEDS_LONG_RUN_KEY}::text)
          and exists (select 1 from documents d where d.id::text = j.payload->>'documentId' and d.kind = any(${QUICK_DOCUMENT_KINDS}::text[]))))
      order by j.id
      for update skip locked
      limit 1
    )
    returning id, kind, payload, attempts`;
  return job ?? null;
}

/** Merges a scan's newly read pages into its job, so parts finishing at the same time don't overwrite each other. */
export async function keepScanPages(jobId: number, pages: Record<string, string>): Promise<void> {
  await db()`
    update jobs set payload = jsonb_set(payload, ${"{" + SCAN_PAGES_KEY + "}"}::text[], coalesce(payload->${SCAN_PAGES_KEY}, '{}'::jsonb) || ${db().json(pages)}::jsonb)
    where id = ${jobId} and status = 'running'`;
}

async function handle(job: JobRow, stopAt: number): Promise<void> {
  switch (job.kind) {
    case "ingest": {
      const { runIngest } = await import("./ingest");
      const kept = job.payload[SCAN_PAGES_KEY];
      await runIngest(String(job.payload.documentId), {
        deadline: Number.isFinite(stopAt) ? stopAt : undefined,
        lastTry: job.attempts >= MAX_ATTEMPTS,
        keptScanPages: kept && typeof kept === "object" && !Array.isArray(kept) ? (kept as Record<string, string>) : undefined,
        onScanPages: (pages) => keepScanPages(job.id, pages),
      });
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
    case "safety_recheck": {
      const { runSafetyRecheck } = await import("./safety/check");
      await runSafetyRecheck(job.payload);
      // The student's words aren't kept once they are checked (a flag keeps its own redacted excerpt).
      await db()`update jobs set payload = payload - 'text' where id = ${job.id}`;
      return;
    }
  }
}

async function onFailure(job: JobRow, err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  // Not enough time left in this run to read a scan: back in the queue for a long run, the try not counted.
  if ((err as { deferred?: unknown })?.deferred === true) {
    await db()`update jobs set status = 'queued', attempts = greatest(0, attempts - 1), last_error = null, run_after = now(),
      payload = payload || ${db().json({ [NEEDS_LONG_RUN_KEY]: true })}::jsonb where id = ${job.id}`;
    if (job.kind === "ingest") await db()`update documents set status = 'queued', error = null where id = ${String(job.payload.documentId)}`;
    return;
  }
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
    // A finished job keeps no copy of a scan's words.
    await db()`update jobs set status = 'failed', last_error = ${msg}, finished_at = now(), payload = payload - ${SCAN_PAGES_KEY}::text where id = ${job.id}`;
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
    update jobs set status = 'failed', last_error = ${STALE_TIMEOUT_ERROR}, finished_at = now(), payload = payload - ${SCAN_PAGES_KEY}::text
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
  /** The kinds of job this run may claim (all by default). A short run leaves out "ingest". */
  kinds?: JobKind[];
  /**
   * When the host stops this run (epoch ms), so a job is never started that can't finish in time and a reading
   * stops before then. Serverless after() hooks (waitForFuture false) default to the start plus `budgetMs`; the
   * long-running worker has no limit.
   */
  stopAt?: number;
}

/** Runs queued jobs until none are left or the time budget is used. Safe to call from many places at once. */
export async function runJobs(budgetMs = 240_000, options: RunJobsOptions = {}): Promise<number> {
  const waitForFuture = options.waitForFuture !== false;
  const started = Date.now();
  const stopAt = options.stopAt ?? (waitForFuture ? Infinity : started + budgetMs);
  const kinds = options.kinds ?? ALL_JOB_KINDS;
  let count = 0;
  // Jobs record when they finish (finished_at, migration 0019), so how long work takes can be measured.
  await ensureSetupSchema();
  await failExhaustedStaleJobs();
  while (Date.now() - started < budgetMs) {
    const job = await claim(claimRule(kinds, stopAt, Date.now()));
    if (!job) {
      if (!waitForFuture) break;
      // A job waiting to be tried again soon is run here, on its own, rather than when someone next uses the app.
      // Null when nothing is queued (greatest() would turn that into 0 and spin until the budget ran out).
      const [next] = await db()<{ ms: number | null }[]>`
        select (extract(epoch from (min(run_after) - now())) * 1000)::int as ms from jobs
        where status = 'queued' and kind = any(${kinds}::text[]) and (kind <> 'ingest' or ${claimRule(kinds, stopAt, Date.now()).longRun}::boolean)`;
      const waitMs = next?.ms == null ? null : Math.max(0, next.ms);
      if (waitMs == null || Date.now() - started + waitMs + 5_000 > budgetMs) break;
      await new Promise((r) => setTimeout(r, waitMs + 250));
      continue;
    }
    try {
      await handle(job, stopAt);
      await db()`update jobs set status = 'done', last_error = null, finished_at = now(), payload = payload - ${SCAN_PAGES_KEY}::text where id = ${job.id}`;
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
