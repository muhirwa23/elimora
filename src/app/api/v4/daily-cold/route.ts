import { requireUser } from "@/lib/auth";
import { forbidden, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { hasOpenProctoredQuiz } from "@/lib/v4/access";
import { isDailyColdEnabled } from "@/lib/v4/flags";
import { buildDailyColdSession, getColdSolveProgress } from "@/lib/v4/daily-cold";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

/**
 * GET /api/v4/daily-cold
 *   -> { enabled: false } when V51_DAILY_COLD is off
 *   -> { enabled: true, progress, session } otherwise: cold-solve progress (this week vs last week,
 *      same method family and difficulty band) and a bounded 3–5 problem daily cold session.
 * GET /api/v4/daily-cold?view=progress -> progress only (home card), still reports the flag.
 * Answers are submitted with flow = 'daily_cold' to POST /api/v4/grade.
 */
export const GET = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`v4-daily-cold:${user.id}`, 120, 60_000);
  if (!isDailyColdEnabled()) return Response.json({ enabled: false }, NO_STORE);
  if (await hasOpenProctoredQuiz(user.id)) {
    throw forbidden("Daily cold sessions are disabled while a proctored quiz is open.");
  }
  const view = new URL(req.url).searchParams.get("view");
  const progress = await getColdSolveProgress(user.id);
  if (view === "progress") return Response.json({ enabled: true, progress }, NO_STORE);
  const session = await buildDailyColdSession(user.id);
  return Response.json({ enabled: true, progress, session }, NO_STORE);
});
