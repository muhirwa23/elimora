import { z } from "zod";
import { db } from "@/lib/db";
import { can, requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, readJson, route } from "@/lib/http";
import { courseScope } from "@/lib/reports";
import { departmentOf, normaliseDepartment, sameDepartment } from "@/lib/department-scope";
import { rotateCourseCode } from "@/lib/tenancy";

/**
 * Courses of the active institution: all of them for course administrators, a head of department's department for
 * them, the assigned ones for teachers.
 */
export const GET = route(async () => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  // Contributors see the courses they add material to (and nothing about the students in them).
  const contributed = await db()<{ spaceId: string }[]>`select t.space_id from space_members t join spaces sp on sp.id = t.space_id
    where t.user_id = ${user.id} and t.role = 'contributor' and sp.institution_id = ${m.institutionId}`;
  const ids = [...new Set([...(await courseScope(user, m)), ...contributed.map((r) => r.spaceId)])];
  const rows = await db()`
    select sp.id, sp.name, sp.course_code, sp.department, sp.programme, sp.subject, sp.level, sp.status, sp.created_at,
      (select count(*)::int from space_members s where s.space_id = sp.id and s.role = 'student') as students,
      (select count(*)::int from documents d where d.space_id = sp.id and d.visibility = 'published') as published,
      (select count(*)::int from documents d where d.space_id = sp.id and d.visibility = 'draft') as drafts,
      (select coalesce(json_agg(u.name order by u.name), '[]'::json) from space_members t join users u on u.id = t.user_id
         where t.space_id = sp.id and t.role = 'lecturer') as teachers,
      (select count(distinct a.user_id)::int from institution_activity a join space_members s on s.user_id = a.user_id and s.space_id = sp.id and s.role = 'student'
         where a.institution_id = sp.institution_id and a.day > current_date - 7) as active7
    from spaces sp where sp.id = any(${ids}::uuid[]) order by sp.status, lower(sp.name)`;
  const canCreate = can(m, { course: ["create"] });
  const teachers = !canCreate ? [] : await db()`select u.id as user_id, u.name, mb.role from memberships mb join users u on u.id = mb.user_id
    where mb.institution_id = ${m.institutionId} and mb.role in ('owner','admin','coordinator','course_admin','teacher') and mb.status = 'active'
    order by lower(u.name)`;
  return Response.json({ courses: rows, canCreate, teachers, department: await departmentOf(m) });
});

const text = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : null));
const body = z.object({
  name: z.string().trim().min(2).max(120),
  courseCode: text(30),
  department: text(80),
  programme: text(80),
  subject: text(80),
  level: text(40),
  description: text(600),
  teacherIds: z.array(z.string().uuid()).max(20).default([]),
});

export const POST = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  requirePermission(user, m.institutionId, { course: ["create"] });
  const input = body.parse(await readJson(req));
  // A head of department creates courses in their own department.
  const head = await departmentOf(m);
  if (head && input.department && !sameDepartment(input.department, head)) throw badRequest(`Courses you create go in ${head}.`);
  const department = head ?? normaliseDepartment(input.department);
  const sql = db();
  if (input.teacherIds.length) {
    const ok = await sql`select user_id from memberships where institution_id = ${m.institutionId} and user_id = any(${input.teacherIds}::uuid[])
      and role in ('owner','admin','coordinator','course_admin','teacher') and status = 'active'`;
    if (ok.length !== new Set(input.teacherIds).size) throw badRequest("Pick teachers from your institution's active staff.");
  }
  const id = await sql.begin(async (tx) => {
    const [c] = await tx<{ id: string }[]>`
      insert into spaces (institution_id, kind, name, course_code, department, programme, subject, level, description, owner_id)
      values (${m.institutionId}, 'class', ${input.name}, ${input.courseCode}, ${department}, ${input.programme}, ${input.subject},
              ${input.level}, ${input.description}, ${user.id}) returning id`;
    for (const t of new Set(input.teacherIds)) {
      await tx`insert into space_members (space_id, user_id, role, added_by) values (${c.id}, ${t}, 'lecturer', ${user.id})`;
    }
    return c.id;
  });
  await rotateCourseCode(user, { id, name: input.name, institutionId: m.institutionId });
  await audit(user, "course.create", { courseId: id, name: input.name }, m.institutionId);
  return Response.json({ id });
});
