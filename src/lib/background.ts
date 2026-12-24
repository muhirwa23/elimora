import { after } from "next/server";
import { runJobs } from "./jobs";

/**
 * Kick the job runner after the response is sent. On the Docker setup a separate worker
 * also polls the queue, so this just makes small jobs start sooner.
 */
export function kickJobs(): void {
  if (process.env.ELIMORA_INLINE_JOBS === "off") return;
  after(async () => {
    try {
      await runJobs(Number(process.env.ELIMORA_INLINE_JOB_BUDGET_MS || 280_000));
    } catch (err) {
      console.error("inline job runner failed", err);
    }
  });
}
