import { after } from "next/server";
import { runJobs } from "./jobs";

/**
 * Kick the job runner after the response is sent. On the Docker setup a separate worker
 * also polls the queue, so this just makes small jobs start sooner.
 *
 * The run never sleeps waiting for a job whose retry time (run_after) is still in the future, and one run
 * happens at a time per instance: kicks that arrive while a run is going are folded into it (one more pass
 * afterwards if work was queued meanwhile) instead of starting more concurrent runners.
 */
const flight = globalThis as unknown as { algojuaKickJobs?: { running: boolean; again: boolean } };

async function drain(state: { running: boolean; again: boolean }): Promise<void> {
  for (;;) {
    state.again = false;
    try {
      await runJobs(Number(process.env.ELIMORA_INLINE_JOB_BUDGET_MS || 280_000), { waitForFuture: false });
    } catch (err) {
      console.error("inline job runner failed", err);
    }
    if (state.again) continue;
    state.running = false;
    // A kick that landed between the check above and clearing `running` saw a busy runner and only set `again`.
    if (state.again && !state.running) {
      state.running = true;
      continue;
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
