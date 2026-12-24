import { z } from "zod";
import { requireStaffInstitution, requireUser } from "@/lib/auth";
import { readJson, route } from "@/lib/http";
import { INSTITUTION_ROLES } from "@/lib/identity/permissions";
import { changeRole, setMemberStatus } from "@/lib/tenancy";

const body = z.object({
  status: z.enum(["active", "suspended", "deactivated"]).optional(),
  role: z.enum(INSTITUTION_ROLES as [string, ...string[]]).optional(),
});

export const PATCH = route(async (req, ctx: RouteContext<"/api/institution/members/[id]">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  const input = body.parse(await readJson(req));
  if (input.role) await changeRole(user, m.institutionId, id, input.role as never);
  if (input.status) await setMemberStatus(user, m.institutionId, id, input.status);
  return Response.json({ ok: true });
});
