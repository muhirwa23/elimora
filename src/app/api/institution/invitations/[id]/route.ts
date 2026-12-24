import { requireStaffInstitution, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { cancelInvitation } from "@/lib/tenancy";

export const DELETE = route(async (_req, ctx: RouteContext<"/api/institution/invitations/[id]">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  await cancelInvitation(user, m.institutionId, id);
  return Response.json({ ok: true });
});
