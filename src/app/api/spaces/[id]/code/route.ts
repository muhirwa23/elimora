import { requireUser } from "@/lib/auth";
import { requireManage } from "@/lib/access";
import { badRequest, route } from "@/lib/http";
import { rotateCourseCode } from "@/lib/tenancy";

/** A course manager replaces the course's share code (older course codes stop working). */
export const POST = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/code">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space } = await requireManage(user, id);
  if (space.kind !== "class" || !space.institutionId) throw badRequest("Personal spaces have no join code.");
  const code = await rotateCourseCode(user, { id: space.id, name: space.name, institutionId: space.institutionId });
  return Response.json({ joinCode: code });
});
