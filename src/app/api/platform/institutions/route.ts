import { db } from "@/lib/db";
import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";

/** Platform admins only: every institution with its licence and seat use. Others get 404. */
export const GET = route(async () => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  const rows = await db()`
    select i.id, i.name, i.kind, i.status, i.created_at,
      (select count(*)::int from memberships m where m.institution_id = i.id and m.role = 'student' and m.status = 'active') as active_students,
      (select count(*)::int from memberships m where m.institution_id = i.id and m.role <> 'student' and m.status = 'active') as active_staff,
      (select coalesce(sum(seats),0)::int from licences l where l.institution_id = i.id and l.status = 'active' and current_date between l.starts_on and l.ends_on) as seats
    from institutions i order by i.created_at desc`;
  return Response.json({ institutions: rows });
});
