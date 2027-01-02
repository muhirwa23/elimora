import { after } from "next/server";
import { runJobs } from "./jobs";
import { claimDailyRun, purgePersonalData } from "./privacy/retention";

/**
 * Kick the job runner after the response is sent. On the Docker setup a separate worker
 * also polls the queue, so this just makes small jobs start sooner.
 *
 * The run never sleeps waiting for a job whose retry time (run_after) is still in the future, and one run
 * happens at a time per instance: kicks that arrive while a run is going are folded into it (one more pass
 * afterwards if work was queued meanwhile) instead of starting more concurrent runners.
 */
const flight = globalThis as unknown as { algojuaKickJobs?: { running: boolean; again: boolean } };

/**
 * Once-a-day upkeep: clears personal data the app no longer keeps (see privacy/retention.ts) and reads documents
 * that waited for a guardian's consent. Runs at most once a day across all instances (a shared claim), from the
 * daily cron and from any kick of the job runner. Never throws.
 */
export async function runDailyUpkeep(force = false): Promise<boolean> {
  try {
    if (!force && !(await claimDailyRun())) return false;
    const counts = await purgePersonalData();
    const { embedAfterConsent } = await import("./ingest");
    const embedded = await embedAfterConsent();
    const { purgeOld } = await import("./memory");
    await purgeOld(true);
    const { purgeSafety, sendSafetyDigests } = await import("./safety/upkeep");
    const safety = await purgeSafety().catch((err) => (console.error("[upkeep] safety clean-up failed", err), null));
    const digests = await sendSafetyDigests().catch((err) => (console.error("[upkeep] safety digest failed", err), 0));
    const { purgeDebates } = await import("./debate/store");
    const debates = await purgeDebates().catch((err) => (console.error("[upkeep] debate clean-up failed", err), null));
    console.info("[upkeep] daily clean-up done", { ...counts, embeddedAfterConsent: embedded, safety, safetyDigests: digests, debates });
    return true;
  } catch (err) {
    console.error("[upkeep] daily clean-up failed", err instanceof Error ? err.message : err);
    return false;
  }
}

/** How long one run keeps finishing embeddings after its jobs, inside the function's time (Vercel allows 300 s). */
const LEFTOVER_RUN_MS = Number(process.env.ELIMORA_LEFTOVER_RUN_MS) > 0 ? Number(process.env.ELIMORA_LEFTOVER_RUN_MS) : 240_000;

async function drain(state: { running: boolean; again: boolean }): Promise<void> {
  const started = Date.now();
  await runDailyUpkeep();
  // Whether this run embedded anything, or ran out of time before it could try: either is a reason to ask for the
  // next run when passages are left. A run that had time and made no progress stops the chain.
  let progressed = false;
  let outOfTime = false;
  for (;;) {
    state.again = false;
    try {
      await runJobs(Number(process.env.ELIMORA_INLINE_JOB_BUDGET_MS || 280_000), { waitForFuture: false });
    } catch (err) {
      console.error("inline job runner failed", err);
    }
    // Documents read but not yet fully searchable by meaning (the embeddings model's per-minute limit) are finished
    // here, while this run has time left. Any new job (an upload) stops this at once and is run first.
    try {
      const { embedLeftovers } = await import("./ingest");
      const until = started + LEFTOVER_RUN_MS;
      // Less than a minute of the provider's pace left: not a fair try.
      if (until - Date.now() < 65_000) outOfTime = true;
      while (!state.again && Date.now() < until) {
        const left = until - Date.now();
        const n = await embedLeftovers(2, { stopWhen: () => state.again || Date.now() >= until, waitBudgetMs: Math.max(0, left) });
        if (n === 0) break;
        progressed = true;
      }
      if (Date.now() >= until) outOfTime = true;
    } catch (err) {
      console.error("embed leftovers failed", err instanceof Error ? err.message : err);
    }
    if (state.again) continue;
    state.running = false;
    // A kick that landed between the check above and clearing `running` saw a busy runner and only set `again`.
    if (state.again && !state.running) {
      state.running = true;
      continue;
    }
    // Passages still waiting when this run ends (usually its time ran out): ask for the next run now rather than
    // wait for someone to open the document (or the daily cron). Only after a run that made progress or ran out of time, so a failing
    // provider doesn't loop (see above). Asked after this run has let go of the runner, so the next run starts fresh, in its own
    // function, even when the host sends the request back to this same instance.
    if (progressed || outOfTime) {
      try {
        const { hasEmbedLeftovers } = await import("./ingest");
        if (await hasEmbedLeftovers()) {
          const { requestContinuation } = await import("./continue-run");
          await requestContinuation();
        }
      } catch (err) {
        console.error("continue run failed", err instanceof Error ? err.message : err);
      }
    }
    return;
  }
}

export function kickJobs(): void {
  if (process.env.ELIMORA_INLINE_JOBS === "off") return;
  const state = (flight.algojuaKickJobs ??= { running: false, again: false });
  if (state.running) {
    state.again = true;
    return;
  }
  state.running = true;
  try {
    after(() => drain(state));
  } catch (err) {
    state.running = false;
    throw err;
  }
}
