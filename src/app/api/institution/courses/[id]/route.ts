import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { logStudentView } from "@/lib/privacy/access-log";
import { badRequest, forbidden, readJson, route } from "@/lib/http";
import { canMoveDepartment, departmentKey, departmentOf, departmentStudentIds, normaliseDepartment, sameDepartment } from "@/lib/department-scope";
import { institutionCourse } from "./course-access";
import { courseCode } from "@/lib/tenancy";

/** Everything the portal shows for one course: staff, students, groups, materials and who opened them. */
export const GET = route(async (_req, ctx: RouteContext<"/api/institution/courses/[id]">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  const { course, access, manageAny, membership } = await institutionCourse(user, id);
  const sql = db();
  const manage = access === "manage";
  const staff = await sql`
    select u.id as user_id, u.name, u.email, t.role, mb.role as institution_role from space_members t join users u on u.id = t.user_id
    left join memberships mb on mb.user_id = t.user_id and mb.institution_id = ${course.institutionId}
    where t.space_id = ${id} and t.role in ('lecturer','contributor') order by t.role, lower(u.name)`;
  const groups = await sql`
    select g.id, g.name, (select coalesce(json_agg(gm.user_id), '[]'::json) from course_group_members gm where gm.group_id = g.id) as member_ids
    from course_groups g where g.space_id = ${id} order by lower(g.name)`;
  // Each student's average score and mastery: the activity log records who looked.
  if (manage) await logStudentView(user, { spaceId: id, institutionId: course.institutionId, what: "course results" });
  const students = !manage ? [] : await sql`
    select u.id as user_id, u.name, u.email, s.joined_at, mb.status,
      (select max(day) from institution_activity a where a.institution_id = ${course.institutionId} and a.user_id = u.id) as last_active,
      (select count(*)::int from document_views v join documents d on d.id = v.document_id where d.space_id = ${id} and v.user_id = u.id) as materials_opened,
      (select avg(t.score / nullif(t.max_score, 0)) from attempts t where t.user_id = u.id and t.space_id = ${id} and t.submitted_at is not null) as avg_score,
      (select avg(x.score) from mastery x where x.user_id = u.id and x.space_id = ${id}) as mastery
    from space_members s join users u on u.id = s.user_id
    left join memberships mb on mb.user_id = s.user_id and mb.institution_id = ${course.institutionId}
    where s.space_id = ${id} and s.role = 'student' order by lower(u.name)`;
  const materials = await sql`
    select d.id, d.title, d.kind, d.purpose, d.status, d.visibility, d.published_at, d.created_at, u.name as uploaded_by,
      (select coalesce(json_agg(a.group_id), '[]'::json) from document_audiences a where a.document_id = d.id) as audience_group_ids,
      (select count(*)::int from document_views v join space_members s on s.user_id = v.user_id and s.space_id = ${id} and s.role = 'student'
         where v.document_id = d.id) as viewers
    from documents d left join users u on u.id = d.uploaded_by where d.space_id = ${id} order by d.created_at desc`;
  // Pickers: active students not yet in the course (teachers enrol), active staff (administrators assign). A head of
  // department picks only from students already in their department's courses; new students come in through an
  // invitation or a code for one of those courses.
  const onlyFrom = manage ? await departmentStudentIds(membership) : null;
  const enrollable = !manage ? [] : await sql`select u.id as user_id, u.name, u.email from memberships mb join users u on u.id = mb.user_id
    where mb.institution_id = ${course.institutionId} and mb.role = 'student' and mb.status = 'active'
      and (${onlyFrom}::uuid[] is null or mb.user_id = any(${onlyFrom}::uuid[]))
      and not exists (select 1 from space_members s where s.space_id = ${id} and s.user_id = mb.user_id)
    order by lower(u.name) limit 2000`;
  const assignable = !manageAny ? [] : await sql`select u.id as user_id, u.name, u.email, mb.role from memberships mb join users u on u.id = mb.user_id
    where mb.institution_id = ${course.institutionId} and mb.role <> 'student' and mb.status = 'active'
      and not exists (select 1 from space_members s where s.space_id = ${id} and s.user_id = mb.user_id)
    order by lower(u.name)`;
  return Response.json({
    course: {
      id: course.id, name: course.name, courseCode: course.courseCode, department: course.department, programme: course.programme,
      subject: course.subject, level: course.level, description: course.description, status: course.status,
    },
    access,
    canAdminister: manageAny,
    joinCode: manage ? await courseCode(id) : null,
    staff, groups: manage ? groups : [], students, materials, enrollable, assignable,
  });
});

const text = (max: number) => z.string().trim().max(max).nullable().optional();
const patchBody = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  courseCode: text(30), department: text(80), programme: text(80), subject: text(80), level: text(40), description: text(600),
  status: z.enum(["active", "archived"]).optional(),
});

export const PATCH = route(async (req, ctx: RouteContext<"/api/institution/courses/[id]">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  const { course, access, manageAny, membership } = await institutionCourse(user, id);
  if (access !== "manage") throw forbidden("Only the course's teachers and administrators can change it.");
  const input = patchBody.parse(await readJson(req));
  if (input.status && !manageAny) throw forbidden("Only course administrators can archive or restore a course.");
  // Moving a course to another department moves it into or out of a head's reach. Only owners and admins do that;
  // a head of department may only keep one of their own courses in their department (re-spelling it, say).
  if (input.department !== undefined) {
    input.department = normaliseDepartment(input.department);
    const moves = departmentKey(input.department) !== departmentKey(course.department);
    const head = manageAny ? await departmentOf(membership) : null;
    if (head !== null) {
      if (!sameDepartment(input.department, head)) throw badRequest(`This course must stay in ${head}. Ask an institution admin to move it.`);
    } else if (moves && !canMoveDepartment(membership.role)) {
      throw forbidden("Only an institution admin can move a course to another department.");
    }
  }
  const v = <K extends keyof typeof input>(k: K, cur: unknown) => (input[k] === undefined ? cur : input[k] || null);
  await db()`update spaces set
    name = ${input.name ?? course.name}, course_code = ${v("courseCode", course.courseCode) as string | null},
    department = ${v("department", course.department) as string | null}, programme = ${v("programme", course.programme) as string | null},
    subject = ${v("subject", course.subject) as string | null}, level = ${v("level", course.level) as string | null},
    description = ${v("description", course.description) as string | null}, status = ${input.status ?? course.status}
    where id = ${id}`;
  await audit(user, input.status ? `course.${input.status}` : "course.update", { courseId: id }, course.institutionId);
  return Response.json({ ok: true });
});
