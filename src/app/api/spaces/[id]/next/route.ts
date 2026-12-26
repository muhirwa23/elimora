import { requireUser } from "@/lib/auth";
import { spaceAccess, visibleDocumentIds } from "@/lib/access";
import { route } from "@/lib/http";
import { nextStep, publicStep } from "@/lib/adaptive";
import { memoryState } from "@/lib/memory";

/** The signed-in student's next step in this class, with a plain reason and two alternatives. */
export const GET = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/next">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { access } = await spaceAccess(user, id);
  const { allowed, profile } = await memoryState(user.id);
  const next = await nextStep(user.id, id, await visibleDocumentIds(user, id, access), { useMemory: allowed });
  return Response.json({ id: next.id, chosen: publicStep(next.chosen), alternatives: next.alternatives.map(publicStep), paused: profile.paused, memory: allowed });
});
