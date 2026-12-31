import { db } from "@/lib/db";
import { requireStaffInstitution, requireUser } from "@/lib/auth";
import { notFound, route } from "@/lib/http";
import { courseScope, studentScope } from "@/lib/reports";
import { departmentOf } from "@/lib/department-scope";
import { logStudentView } from "@/lib/privacy/access-log";

/** One student's record at the active institution: membership, courses, activity and results. Scoped like reports. */
export const GET = route(async (_req, ctx: RouteContext<"/api/institution/students/[userId]">) => {
  const { userId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw notFound("Student not found.");
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  const scope = await studentScope(user, m);
  if (!scope.ids.includes(userId)) throw notFound("Student not found.");
  const sql = db();
  const inst = m.institutionId;
  const [profile] = await sql`
    select u.id as user_id, u.name, u.email, u.birth_year, u.needs_guardian_consent, u.guardian_consent_at,
      mb.id as membership_id, mb.status, mb.access_source, mb.created_at as joined_at, mb.status_changed_at, c.code, c.label as code_label,
      (select max(day) from institution_activity a where a.institution_id = ${inst} and a.user_id = u.id) as last_active,
      (select count(*)::int from institution_activity a where a.institution_id = ${inst} and a.user_id = u.id and a.day > current_date - 30) as active_days30
    from memberships mb join users u on u.id = mb.user_id left join enrollment_codes c on c.id = mb.code_id
    where mb.institution_id = ${inst} and mb.user_id = ${userId}`;
  if (!profile) throw notFound("Student not found.");
  await logStudentView(user, { studentId: userId, institutionId: inst, what: "student profile" });
  // A head of department sees this student's results in their department's courses (and courses they teach) only.
  const courseIds = (await departmentOf(m)) !== null ? await courseScope(user, m) : null;
  const courses = await sql`
    select sp.id, sp.name, s.joined_at,
      (select avg(score) from mastery x where x.user_id = ${userId} and x.space_id = sp.id) as mastery,
      (select avg(t.score / nullif(t.max_score, 0)) from attempts t where t.user_id = ${userId} and t.space_id = sp.id and t.submitted_at is not null) as avg_score,
      (select count(*)::int from attempts t where t.user_id = ${userId} and t.space_id = sp.id and t.submitted_at is not null) as attempts,
      (select count(*)::int from messages msg join chats ch on ch.id = msg.chat_id where ch.user_id = ${userId} and ch.space_id = sp.id and msg.role = 'user') as questions
    from space_members s join spaces sp on sp.id = s.space_id
    where s.user_id = ${userId} and s.role = 'student' and sp.institution_id = ${inst}
      and (${courseIds}::uuid[] is null or sp.id = any(${courseIds}::uuid[])) order by sp.name`;
  const weeks = await sql`
    select date_trunc('week', day)::date::text as week, sum(events)::int as events from institution_activity
    where institution_id = ${inst} and user_id = ${userId} and day > current_date - 56 group by 1 order by 1`;
  return Response.json({ profile, courses, weeks });
});
