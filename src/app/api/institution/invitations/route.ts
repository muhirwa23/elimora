import { db } from "@/lib/db";
import { can, requireStaffInstitution, requireUser } from "@/lib/auth";
import { forbidden, route } from "@/lib/http";
import { departmentOf, inReachSql } from "@/lib/department-scope";
import { ensureDepartmentHeadsSchema } from "@/lib/schema-0021";

export const GET = route(async () => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  if (!can(m, { invitation: ["create"] })) throw forbidden("Your role doesn't allow this.");
  await ensureDepartmentHeadsSchema();
  // A head of department sees the invitations they sent and those to their department's courses.
  const department = await departmentOf(m);
  const reach = department ? db()`and (v.inviter_id = ${user.id} or (s.id is not null and ${inReachSql({ institutionId: m.institutionId, department }, "s")}))` : db()``;
  const rows = await db()`
    select v.id, v.email, v.role, v.status, v.expires_at, v.created_at, u.name as invited_by, s.name as course_name, v.department,
      case when v.status = 'pending' and v.expires_at < now() then 'expired' else v.status end as state
    from invitations v left join users u on u.id = v.inviter_id left join spaces s on s.id = v.course_id
    where v.institution_id = ${m.institutionId} ${reach} order by v.created_at desc limit 500`;
  return Response.json({ invitations: rows });
});
