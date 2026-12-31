import { requireUser } from "@/lib/auth";
import { requireManage } from "@/lib/access";
import { route } from "@/lib/http";
import { classMemory } from "@/lib/memory";
import { logStudentView } from "@/lib/privacy/access-log";

/**
 * For the class's own lecturer only: which ideas students struggle with, their most common mistakes, and
 * whether personal reteaching is cutting repeated mistakes. Counts only students of this class.
 */
export const GET = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/memory">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space } = await requireManage(user, id);
  // Counts only, but the mistakes are in students' own words, so the look is recorded.
  await logStudentView(user, { spaceId: id, institutionId: space.institutionId, what: "class mistakes" });
  return Response.json(await classMemory(id));
});
