import { db } from "@/lib/db";
import { requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";

/** The institution's activity log (who did what). Owners and admins only. */
export const GET = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  requirePermission(user, m.institutionId, { institution: ["audit"] });
  const before = Number(new URL(req.url).searchParams.get("before")) || null;
  const rows = await db()`
    select l.id, l.action, l.detail, l.created_at, u.name as actor, u.email as actor_email
    from audit_log l left join users u on u.id = l.user_id
    where l.institution_id = ${m.institutionId} and (${before}::bigint is null or l.id < ${before})
    order by l.id desc limit 100`;
  return Response.json({ entries: rows });
});
