import { requireUser } from "@/lib/auth";
import { requireManage } from "@/lib/access";
import { route } from "@/lib/http";
import { classMemory } from "@/lib/memory";

/**
 * For the class's own lecturer only: which ideas students struggle with, their most common mistakes, and
 * whether personal reteaching is cutting repeated mistakes. Counts only students of this class.
 */
export const GET = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/memory">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await requireManage(user, id);
  return Response.json(await classMemory(id));
});
