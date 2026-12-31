import { db } from "@/lib/db";
import { LICENCE_GRACE_DAYS, requirePlatformAdmin, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";

/** Platform admins only: every institution with its licence, place use and open requests. Others get 404. */
export const GET = route(async () => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  const rows = await db()`
    select i.id, i.name, i.kind, i.status, i.created_at,
      (select count(*)::int from memberships m where m.institution_id = i.id and m.role = 'student' and m.status = 'active') as active_students,
      (select count(*)::int from memberships m where m.institution_id = i.id and m.role <> 'student' and m.status = 'active') as active_staff,
      (select coalesce(sum(seats),0)::int from licences l where l.institution_id = i.id and l.status = 'active' and current_date between l.starts_on and l.ends_on) as seats,
      (select max(ends_on)::text from licences l where l.institution_id = i.id and l.status = 'active') as licence_ends,
      case when exists (select 1 from licences l where l.institution_id = i.id and l.status = 'active' and current_date between l.starts_on and l.ends_on) then 'active'
           when exists (select 1 from licences l where l.institution_id = i.id and l.status = 'active' and current_date between l.starts_on and l.ends_on + ${LICENCE_GRACE_DAYS}::int) then 'grace'
           when exists (select 1 from licences l where l.institution_id = i.id) then 'ended' else 'none' end as licence_state,
      (select count(*)::int from licence_requests r where r.institution_id = i.id and r.status = 'open') as open_requests,
      (select count(distinct a.user_id)::int from institution_activity a where a.institution_id = i.id and a.day > current_date - 7) as active7
    from institutions i where coalesce(i.settings->>'internal', '') <> 'answer-check' order by open_requests desc, i.created_at desc`;
  return Response.json({ institutions: rows });
});
