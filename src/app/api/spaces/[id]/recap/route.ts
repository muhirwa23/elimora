import { requireUser } from "@/lib/auth";
import { spaceAccess } from "@/lib/access";
import { route } from "@/lib/http";
import { recap } from "@/lib/memory";

/** The signed-in student's own "since last time" note for this class: what's due and their latest mistake. */
export const GET = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/recap">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await spaceAccess(user, id);
  return Response.json(await recap(user.id, id));
});
