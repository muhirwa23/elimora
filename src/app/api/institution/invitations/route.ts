import { db } from "@/lib/db";
import { can, requireStaffInstitution, requireUser } from "@/lib/auth";
import { forbidden, route } from "@/lib/http";

export const GET = route(async () => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  if (!can(m, { invitation: ["create"] })) throw forbidden("Your role doesn't allow this.");
  const rows = await db()`
    select v.id, v.email, v.role, v.status, v.expires_at, v.created_at, u.name as invited_by, s.name as course_name,
      case when v.status = 'pending' and v.expires_at < now() then 'expired' else v.status end as state
    from invitations v left join users u on u.id = v.inviter_id left join spaces s on s.id = v.course_id
    where v.institution_id = ${m.institutionId} order by v.created_at desc limit 500`;
  return Response.json({ invitations: rows });
});
