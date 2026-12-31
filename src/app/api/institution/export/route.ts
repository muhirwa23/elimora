import { db } from "@/lib/db";
import { requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { route } from "@/lib/http";
import { csvCell } from "@/lib/csv";
import { departmentOf } from "@/lib/department-scope";
import { courseScope, studentScope } from "@/lib/reports";

/**
 * CSV of the institution's students for spreadsheets. Needs report:export. A head of department gets the students of
 * their department's courses, with only those courses and results in it.
 */
export const GET = route(async () => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  requirePermission(user, m.institutionId, { report: ["export"] });
  const inst = m.institutionId;
  const limited = (await departmentOf(m)) !== null;
  const students = limited ? (await studentScope(user, m)).ids : null;
  const courses = limited ? await courseScope(user, m) : null;
  const rows = await db()`
    select u.name, u.email, mb.status, mb.access_source, c.code, mb.created_at as joined_at,
      (select max(day) from institution_activity a where a.institution_id = ${inst} and a.user_id = u.id) as last_active,
      (select count(*)::int from institution_activity a where a.institution_id = ${inst} and a.user_id = u.id and a.day > current_date - 30) as active_days_30,
      (select string_agg(sp.name, '; ' order by sp.name) from space_members s join spaces sp on sp.id = s.space_id
        where s.user_id = u.id and s.role = 'student' and sp.institution_id = ${inst}
          and (${courses}::uuid[] is null or sp.id = any(${courses}::uuid[]))) as courses,
      (select round(avg(t.score / nullif(t.max_score, 0))::numeric * 100) from attempts t join spaces sp on sp.id = t.space_id
        where t.user_id = u.id and sp.institution_id = ${inst} and t.submitted_at is not null
          and (${courses}::uuid[] is null or sp.id = any(${courses}::uuid[]))) as avg_score_pct
    from memberships mb join users u on u.id = mb.user_id left join enrollment_codes c on c.id = mb.code_id
    where mb.institution_id = ${inst} and mb.role = 'student'
      and (${students}::uuid[] is null or mb.user_id = any(${students}::uuid[]))
    order by lower(u.name)`;
  const head = ["name", "email", "status", "joined_via", "code", "joined_at", "last_active", "active_days_30", "courses", "avg_score_pct"];
  const body = rows.map((r) => [r.name, r.email, r.status, r.accessSource, r.code, r.joinedAt, r.lastActive, r.activeDays_30 ?? r.activeDays30, r.courses, r.avgScorePct].map(csvCell).join(","));
  await audit(user, "report.export", { rows: rows.length, ...(limited ? { department: await departmentOf(m) } : {}) }, inst);
  return new Response([head.join(","), ...body].join("\n") + "\n", {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="students-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" },
  });
});
