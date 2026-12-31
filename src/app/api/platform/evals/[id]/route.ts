import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { getRun } from "@/lib/evals/console";

/** The Algojua team only: one run with its results so far. */
export const GET = route(async (_req, ctx: RouteContext<"/api/platform/evals/[id]">) => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  const { id } = await ctx.params;
  return Response.json(await getRun(id));
});
