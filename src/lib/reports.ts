import { db } from "./db";
import { can, type Membership, type Viewer } from "./auth";
import { departmentOf, departmentStudentIds, wideCourseIds } from "./department-scope";

/** "institution": every course; "department": a head's department; "my_courses": the courses they teach. */
export type ReportScope = "institution" | "department" | "my_courses";

/**
 * Which students a staff member may see in reports: everyone in the institution for roles with report:view_all,
 * the students enrolled in their department's courses for a head of department, otherwise only students enrolled
 * in courses they are assigned to (a head also sees the students of courses they teach outside it). `all` is true
 * only for the whole institution.
 */
export async function studentScope(user: Viewer, m: Membership): Promise<{ all: boolean; ids: string[] }> {
  const sql = db();
  const dept = can(m, { report: ["view_all"] }) ? await departmentStudentIds(m) : null;
  if (can(m, { report: ["view_all"] }) && !dept) {
    const rows = await sql<{ userId: string }[]>`select user_id from memberships where institution_id = ${m.institutionId} and role = 'student'`;
    return { all: true, ids: rows.map((r) => r.userId) };
  }
  const rows = await sql<{ userId: string }[]>`
    select distinct s.user_id from space_members t
    join spaces sp on sp.id = t.space_id and sp.institution_id = ${m.institutionId}
    join space_members s on s.space_id = t.space_id and s.role = 'student'
    where t.user_id = ${user.id} and t.role = 'lecturer'`;
  return { all: false, ids: [...new Set([...(dept ?? []), ...rows.map((r) => r.userId)])] };
}

/**
 * Courses a staff member reports on: all institution courses (a head: their department's), plus, for everyone,
 * the ones they are assigned to teach.
 */
export async function courseScope(user: Viewer, m: Membership): Promise<string[]> {
  const sql = db();
  const wide = await wideCourseIds(m, "report");
  const taught = await sql<{ id: string }[]>`select sp.id from spaces sp join space_members t on t.space_id = sp.id and t.user_id = ${user.id} and t.role = 'lecturer'
    where sp.institution_id = ${m.institutionId}`;
  return [...new Set([...(wide ?? []), ...taught.map((r) => r.id)])];
}

/** The scope word the portal shows for this membership. */
export async function reportScope(m: Membership): Promise<ReportScope> {
  if (!can(m, { report: ["view_all"] })) return "my_courses";
  return (await departmentOf(m)) ? "department" : "institution";
}

export async function institutionDashboard(user: Viewer, m: Membership) {
  const sql = db();
  const inst = m.institutionId;
  const scope = await studentScope(user, m);
  const ids = scope.ids;
  const courses = await courseScope(user, m);

  const [students] = await sql<{ total: number; active: number; suspended: number; deactivated: number; active7: number; active30: number; inactive14: number; consentPending: number }[]>`
    select count(*)::int as total,
      count(*) filter (where mb.status = 'active')::int as active,
      count(*) filter (where mb.status = 'suspended')::int as suspended,
      count(*) filter (where mb.status = 'deactivated')::int as deactivated,
      count(*) filter (where mb.status = 'active' and exists (select 1 from institution_activity a where a.institution_id = ${inst} and a.user_id = mb.user_id and a.day > current_date - 7))::int as active7,
      count(*) filter (where mb.status = 'active' and exists (select 1 from institution_activity a where a.institution_id = ${inst} and a.user_id = mb.user_id and a.day > current_date - 30))::int as active30,
      count(*) filter (where mb.status = 'active' and not exists (select 1 from institution_activity a where a.institution_id = ${inst} and a.user_id = mb.user_id and a.day > current_date - 14))::int as inactive14,
      count(*) filter (where mb.status = 'active' and u.needs_guardian_consent and u.guardian_consent_at is null)::int as consent_pending
    from memberships mb join users u on u.id = mb.user_id
    where mb.institution_id = ${inst} and mb.role = 'student' and mb.user_id = any(${ids}::uuid[])`;

  const weekly = await sql<{ week: string; joins: number; activeLearners: number }[]>`
    with weeks as (select generate_series(date_trunc('week', current_date) - interval '7 weeks', date_trunc('week', current_date), interval '1 week')::date as week)
    select w.week::text as week,
      (select count(*)::int from memberships mb where mb.institution_id = ${inst} and mb.role = 'student' and mb.user_id = any(${ids}::uuid[])
        and mb.created_at >= w.week and mb.created_at < w.week + 7) as joins,
      (select count(distinct a.user_id)::int from institution_activity a where a.institution_id = ${inst} and a.user_id = any(${ids}::uuid[])
        and a.day >= w.week and a.day < w.week + 7) as active_learners
    from weeks w order by w.week`;

  const [perf] = await sql<{ avgScore: number | null; attempts: number; avgMastery: number | null; viaCodes30: number }[]>`
    select
      (select avg(score / nullif(max_score, 0)) from attempts t where t.user_id = any(${ids}::uuid[]) and t.space_id = any(${courses}::uuid[])
        and t.submitted_at > now() - interval '30 days') as avg_score,
      (select count(*)::int from attempts t where t.user_id = any(${ids}::uuid[]) and t.space_id = any(${courses}::uuid[])
        and t.submitted_at > now() - interval '30 days') as attempts,
      (select avg(score) from mastery x where x.user_id = any(${ids}::uuid[]) and x.space_id = any(${courses}::uuid[])) as avg_mastery,
      (select count(*)::int from code_redemptions r where r.institution_id = ${inst} and r.user_id = any(${ids}::uuid[])
        and r.redeemed_at > now() - interval '30 days') as via_codes30`;

  const courseRows = await sql`
    select sp.id, sp.name, sp.subject, sp.level,
      (select count(*)::int from space_members s where s.space_id = sp.id and s.role = 'student') as students,
      (select count(*)::int from documents d where d.space_id = sp.id and d.purpose = 'material') as documents,
      (select count(distinct a.user_id)::int from institution_activity a join space_members s on s.user_id = a.user_id and s.space_id = sp.id and s.role = 'student'
        where a.institution_id = ${inst} and a.day > current_date - 7) as active7,
      (select avg(t.score / nullif(t.max_score, 0)) from attempts t where t.space_id = sp.id and t.submitted_at is not null) as avg_score
    from spaces sp where sp.id = any(${courses}::uuid[]) order by students desc, sp.name limit 8`;

  const recentStudents = await sql`
    select u.id as user_id, u.name, u.email, mb.created_at as joined_at, mb.access_source, c.code, c.label as code_label
    from memberships mb join users u on u.id = mb.user_id left join enrollment_codes c on c.id = mb.code_id
    where mb.institution_id = ${inst} and mb.role = 'student' and mb.user_id = any(${ids}::uuid[])
    order by mb.created_at desc limit 8`;

  const needAttention = await sql`
    select u.id as user_id, u.name, u.email,
      (select max(day) from institution_activity a where a.institution_id = ${inst} and a.user_id = u.id) as last_active
    from memberships mb join users u on u.id = mb.user_id
    where mb.institution_id = ${inst} and mb.role = 'student' and mb.status = 'active' and mb.user_id = any(${ids}::uuid[])
      and not exists (select 1 from institution_activity a where a.institution_id = ${inst} and a.user_id = mb.user_id and a.day > current_date - 14)
    order by last_active asc nulls first, u.name limit 6`;

  const staff = scope.all
    ? await sql<{ role: string; n: number }[]>`select role, count(*)::int as n from memberships
        where institution_id = ${inst} and role <> 'student' and status = 'active' group by role`
    : null;

  const recentActivity = can(m, { institution: ["audit"] })
    ? await sql`select l.action, l.detail, l.created_at, u.name as actor from audit_log l left join users u on u.id = l.user_id
        where l.institution_id = ${inst} and l.action <> 'student.view' order by l.created_at desc limit 8`
    : null;

  return {
    scope: await reportScope(m),
    department: await departmentOf(m),
    students,
    staff: staff ? { total: staff.reduce((a, r) => a + r.n, 0), byRole: Object.fromEntries(staff.map((r) => [r.role, r.n])) } : null,
    courses: { total: courses.length },
    weekly,
    performance: perf,
    courseRows,
    recentStudents,
    needAttention,
    recentActivity,
  };
}
