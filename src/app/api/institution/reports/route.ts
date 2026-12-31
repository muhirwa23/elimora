import { db } from "@/lib/db";
import { requireStaffInstitution, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { forbidden, route } from "@/lib/http";
import { courseScope, reportScope, studentScope } from "@/lib/reports";
import { departmentOf } from "@/lib/department-scope";
import { csvCell } from "@/lib/csv";
import { APP_TIME_ZONE } from "@/lib/timezone";

/**
 * Monitoring: how students joined (by week and by code) and how each course is going (completion, scores, activity).
 * Admins and coordinators see the whole institution, a head of department their department's courses and students,
 * teachers their own courses and their students.
 * Completion = the share of published material meant for a student that the student has opened.
 * ?format=csv returns the course table as a spreadsheet.
 */
export const GET = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  if (m.role === "contributor") throw forbidden("Material contributors don't have reports.");
  const inst = m.institutionId;
  const sql = db();
  const scope = await studentScope(user, m);
  const courses = await courseScope(user, m);

  const byCourse = await sql`
    with st as (
      select s.space_id, s.user_id from space_members s join memberships mb on mb.user_id = s.user_id and mb.institution_id = ${inst} and mb.status = 'active'
      where s.role = 'student' and s.space_id = any(${courses}::uuid[])
    ), vis as (
      select st.space_id, st.user_id, d.id as doc from st join documents d on d.space_id = st.space_id and d.visibility = 'published'
      where not exists (select 1 from document_audiences a where a.document_id = d.id)
         or exists (select 1 from document_audiences a join course_group_members gm on gm.group_id = a.group_id where a.document_id = d.id and gm.user_id = st.user_id)
    ), per as (
      select vis.space_id, vis.user_id, count(*) as total, count(v.document_id) as opened
      from vis left join document_views v on v.document_id = vis.doc and v.user_id = vis.user_id group by 1, 2
    )
    select sp.id, sp.name, sp.course_code, sp.department, sp.status,
      (select count(*)::int from st where st.space_id = sp.id) as students,
      (select count(*)::int from documents d where d.space_id = sp.id and d.visibility = 'published') as published,
      (select avg(per.opened::float / per.total) from per where per.space_id = sp.id) as completion,
      (select count(*)::int from per where per.space_id = sp.id and per.opened = per.total) as completed,
      (select count(distinct a.user_id)::int from institution_activity a join st on st.user_id = a.user_id and st.space_id = sp.id
         where a.institution_id = ${inst} and a.day > current_date - 7) as active7,
      (select count(*)::int from st where st.space_id = sp.id and not exists (
         select 1 from institution_activity a where a.institution_id = ${inst} and a.user_id = st.user_id and a.day > current_date - 14)) as inactive14,
      (select avg(t.score / nullif(t.max_score, 0)) from attempts t join st on st.user_id = t.user_id and st.space_id = sp.id
         where t.space_id = sp.id and t.submitted_at is not null) as avg_score,
      (select count(*)::int from attempts t where t.space_id = sp.id and t.submitted_at is not null) as exams_taken
    from spaces sp where sp.id = any(${courses}::uuid[]) order by sp.status, lower(sp.name)`;

  if (new URL(req.url).searchParams.get("format") === "csv") {
    const head = ["course", "code", "department", "status", "students", "published_materials", "completion_pct", "completed_all", "active_7_days", "inactive_14_days", "avg_exam_pct", "exams_taken"];
    const pctOf = (v: unknown) => (v == null ? "" : Math.round(Number(v) * 100));
    const lines = byCourse.map((c) => [c.name, c.courseCode, c.department, c.status, c.students, c.published, pctOf(c.completion), c.completed, c.active7, c.inactive14, pctOf(c.avgScore), c.examsTaken].map(csvCell).join(","));
    await audit(user, "report.export_courses", { rows: byCourse.length }, inst);
    return new Response([head.join(","), ...lines].join("\n") + "\n", {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="courses-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" },
    });
  }

  const weekly = await sql`
    select to_char(w.week, 'YYYY-MM-DD') as week,
      count(mb.id)::int as joined,
      count(mb.id) filter (where mb.access_source in ('org_code','sponsored_code'))::int as by_code,
      count(mb.id) filter (where mb.access_source = 'invitation')::int as by_invitation
    from generate_series(date_trunc('week', now() at time zone ${APP_TIME_ZONE}) - interval '11 weeks', date_trunc('week', now() at time zone ${APP_TIME_ZONE}), interval '1 week') as w(week)
    left join memberships mb on mb.institution_id = ${inst} and mb.role = 'student' and mb.user_id = any(${scope.ids}::uuid[])
      and date_trunc('week', mb.created_at at time zone ${APP_TIME_ZONE}) = w.week
    group by w.week order by w.week`;
  const codes = !scope.all ? [] : await sql`
    select c.id, c.label, c.code, c.purpose, c.created_at, c.revoked_at, c.expires_at, sp.name as course_name,
      (select count(*)::int from memberships mb where mb.code_id = c.id and mb.role = 'student') as joined,
      (select count(*)::int from memberships mb where mb.code_id = c.id and mb.role = 'student' and mb.created_at > now() - interval '30 days') as joined30,
      (select count(*)::int from memberships mb where mb.code_id = c.id and mb.role = 'student' and mb.status = 'active'
         and exists (select 1 from institution_activity a where a.institution_id = ${inst} and a.user_id = mb.user_id and a.day > current_date - 14)) as active14
    from enrollment_codes c left join spaces sp on sp.id = c.course_id
    where c.institution_id = ${inst} order by joined desc, c.created_at desc limit 50`;
  const [status] = await sql<{ active: number; suspended: number; deactivated: number }[]>`
    select count(*) filter (where status = 'active')::int as active, count(*) filter (where status = 'suspended')::int as suspended,
      count(*) filter (where status = 'deactivated')::int as deactivated
    from memberships where institution_id = ${inst} and role = 'student' and user_id = any(${scope.ids}::uuid[])`;
  return Response.json({ scope: await reportScope(m), department: await departmentOf(m), courses: byCourse, weekly, codes, status });
});
