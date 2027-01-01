/** Background worker for the Docker setup: processes uploads, study sets and exams from the job queue. */
import { runJobs } from "../src/lib/jobs";
import { runDailyUpkeep } from "../src/lib/background";
import { embedLeftovers } from "../src/lib/ingest";

let stopping = false;
process.on("SIGTERM", () => (stopping = true));
process.on("SIGINT", () => (stopping = true));

async function main() {
  console.log("worker: started");
  while (!stopping) {
    try {
      const n = await runJobs(60_000);
      await runDailyUpkeep();
      // When the queue is empty, finish making read documents searchable by meaning, a few seconds at a time so a
      // new upload is picked up quickly (the embeddings model's per-minute limit sets the pace).
      const embedded = n === 0 ? await embedLeftovers(2, { waitBudgetMs: 10_000, stopWhen: () => stopping }) : 0;
      if (n === 0 && embedded === 0) await new Promise((r) => setTimeout(r, 1500));
    } catch (err) {
      console.error("worker: loop error", err);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  console.log("worker: stopped");
  process.exit(0);
}
main();
