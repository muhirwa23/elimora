import { db } from "@/lib/db";
import { requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { notFound, route } from "@/lib/http";
import { codeInReach, revokeCode } from "@/lib/tenancy";

export const DELETE = route(async (_req, ctx: RouteContext<"/api/institution/codes/[id]">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  await revokeCode(user, m.institutionId, id);
  return Response.json({ ok: true });
});

/** Who joined with this code. */
export const GET = route(async (_req, ctx: RouteContext<"/api/institution/codes/[id]">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  requirePermission(user, m.institutionId, { code: ["create"] });
  if (!/^[0-9a-f-]{36}$/i.test(id) || !(await codeInReach(m, user.id, id))) throw notFound("Code not found.");
  const rows = await db()`
    select r.redeemed_at, u.id as user_id, u.name, u.email, mb.status
    from code_redemptions r join users u on u.id = r.user_id
    left join memberships mb on mb.user_id = r.user_id and mb.institution_id = r.institution_id
    where r.code_id = ${id} and r.institution_id = ${m.institutionId} order by r.redeemed_at desc`;
  return Response.json({ redemptions: rows });
});
