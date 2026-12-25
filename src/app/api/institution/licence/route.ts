import { db } from "@/lib/db";
import { can, requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { licenceSummary } from "@/lib/licensing";
import { APP_TIME_ZONE } from "@/lib/timezone";

/** The institution's licence, places, how codes use them, joins per month, and requests for more places. */
export const GET = route(async () => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  requirePermission(user, m.institutionId, { licence: ["view"] });
  const sql = db();
  const inst = m.institutionId;
  const summary = await licenceSummary(inst);
  const codes = await sql`
    select c.id, c.label, c.code, c.purpose, c.uses, c.max_uses, c.expires_at, c.revoked_at, sp.name as course_name,
      (select count(*)::int from memberships mb where mb.code_id = c.id and mb.role = 'student' and mb.status = 'active') as active_students
    from enrollment_codes c left join spaces sp on sp.id = c.course_id
    where c.institution_id = ${inst} and c.revoked_at is null and (c.expires_at is null or c.expires_at > now())
    order by c.created_at desc limit 50`;
  const joins = await sql`
    select to_char(date_trunc('month', mb.created_at at time zone ${APP_TIME_ZONE}), 'YYYY-MM') as month,
      count(*)::int as joined,
      count(*) filter (where mb.access_source in ('org_code','sponsored_code'))::int as by_code,
      count(*) filter (where mb.access_source = 'invitation')::int as by_invitation
    from memberships mb where mb.institution_id = ${inst} and mb.role = 'student' and mb.created_at > now() - interval '6 months'
    group by 1 order by 1`;
  const requests = await sql`
    select r.id, r.seats, r.message, r.status, r.response, r.created_at, r.handled_at, u.name as requested_by
    from licence_requests r left join users u on u.id = r.requested_by
    where r.institution_id = ${inst} order by r.created_at desc limit 20`;
  return Response.json({ ...summary, codes, joins, requests, canRequest: can(m, { licence: ["request"] }) });
});
