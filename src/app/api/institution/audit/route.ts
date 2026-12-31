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
    select l.id, l.action, l.detail, l.created_at, u.name as actor, u.email as actor_email, s.name as student_name, sp.name as space_name
    from audit_log l left join users u on u.id = l.user_id
      left join users s on s.id = case when l.detail->>'studentId' ~* '^[0-9a-f-]{36}$' then (l.detail->>'studentId')::uuid end
        and exists (select 1 from memberships mm where mm.user_id = s.id and mm.institution_id = l.institution_id)
      left join spaces sp on sp.id = case when l.detail->>'spaceId' ~* '^[0-9a-f-]{36}$' then (l.detail->>'spaceId')::uuid end and sp.institution_id = l.institution_id
    where l.institution_id = ${m.institutionId} and (${before}::bigint is null or l.id < ${before})
    order by l.id desc limit 100`;
  return Response.json({ entries: rows });
});
