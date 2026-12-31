import { z } from "zod";
import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { consoleModel, listRuns, setSummaries, startRun } from "@/lib/evals/console";

export const maxDuration = 120;

/** The Algojua team only (others get 404): the test sets, the model a run would use, and recent runs. */
export const GET = route(async () => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  const sets = setSummaries();
  return Response.json({ sets, totalCases: sets.reduce((n, s) => n + s.cases, 0), model: await consoleModel(), runs: await listRuns() });
});

const body = z.object({ sets: z.array(z.string().max(80)).max(20).optional() });

/** Starts a run. It only records the run and readies the hidden course; each question is then asked on its own. */
export const POST = route(async (req) => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  const input = body.parse(await readJson(req));
  await rateLimit(`eval-start:${user.id}`, 10, 10 * 60_000);
  return Response.json(await startRun(user.id, input.sets));
});
