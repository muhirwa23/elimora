import { z } from "zod";
import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { runOneCase } from "@/lib/evals/console";

// One question per request keeps each call well inside serverless time limits; the page asks them in turn.
export const maxDuration = 60;

const body = z.object({ caseId: z.string().regex(/^[a-z0-9-]{1,80}$/) });

/** The Algojua team only: asks one question of the live model and records its score. */
export const POST = route(async (req, ctx: RouteContext<"/api/platform/evals/[id]/case">) => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  const { id } = await ctx.params;
  const input = body.parse(await readJson(req));
  await rateLimit(`eval-case:${user.id}`, 300, 10 * 60_000);
  return Response.json(await runOneCase(id, user.id, input.caseId));
});
