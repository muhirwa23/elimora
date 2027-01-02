import { timingSafeEqual } from "node:crypto";
import { runJobs, type JobKind } from "@/lib/jobs";
import { runDailyUpkeep } from "@/lib/background";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const JOB_BUDGET_MS = 50_000;
/** Vercel stops this route at maxDuration; nothing is started that can't finish before then. */
const STOP_AFTER_MS = 55_000;
/** Reading a document can take minutes, longer than this route lives, so it is left to the longer runs. */
const CRON_JOB_KINDS: JobKind[] = ["study_set", "exam", "safety_recheck"];

function isAuthorized(authHeader: string | null, secret: string): boolean {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice("Bearer ".length);
  const expected = Buffer.from(secret, "utf8");
  const actual = Buffer.from(token, "utf8");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

/**
 * Vercel Cron endpoint for draining queued/stalled background jobs when inline `after()` work is cut off.
 * Protected by `CRON_SECRET` sent as `Authorization: Bearer <CRON_SECRET>`.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return Response.json(
      { ok: false, error: "CRON_SECRET is not configured" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  if (!isAuthorized(req.headers.get("authorization"), secret)) {
    return Response.json(
      { ok: false, error: "Unauthorized" },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  }

  const started = Date.now();
  try {
    const processed = await runJobs(JOB_BUDGET_MS, { kinds: CRON_JOB_KINDS, stopAt: started + STOP_AFTER_MS });
    await runDailyUpkeep();
    return Response.json(
      { ok: true, processed, durationMs: Date.now() - started },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    console.error("[cron/jobs] runJobs failed", err);
    return Response.json(
      { ok: false, error: "Job runner failed" },
      { status: 500, headers: { "cache-control": "no-store" } },
    );
  }
}
