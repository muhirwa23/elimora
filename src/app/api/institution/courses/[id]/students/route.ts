import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, readJson, route } from "@/lib/http";
import { requireInstitutionCourseManage as requireCourseManage } from "@/app/api/institution/courses/[id]/course-access";
import { departmentStudentIds } from "@/lib/department-scope";

const body = z.object({ userIds: z.array(z.string().uuid()).min(1).max(500) });

/**
 * Enrols existing students of the institution in the course (no licence place is used: they already have one). A
 * head of department enrols only students already in their department's courses: anyone else comes in through an
 * invitation or a code for one of those courses.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/institution/courses/[id]/students">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  const { course, membership } = await requireCourseManage(user, id);
  const { userIds } = body.parse(await readJson(req));
  const ids = [...new Set(userIds)];
  const ok = await db()<{ userId: string }[]>`select user_id from memberships where institution_id = ${course.institutionId}
    and user_id = any(${ids}::uuid[]) and role = 'student' and status = 'active'`;
  if (ok.length !== ids.length) throw badRequest("Pick active students of your institution.");
  const dept = await departmentStudentIds(membership);
  if (dept && ids.some((u) => !dept.includes(u))) {
    throw badRequest("Pick students already in your department's courses. Invite anyone else with a course code or an invitation.");
  }
  await db().begin(async (tx) => {
    for (const u of ids) await tx`insert into space_members (space_id, user_id, role, added_by) values (${id}, ${u}, 'student', ${user.id}) on conflict do nothing`;
  });
  await audit(user, "course.enrol", { courseId: id, count: ids.length }, course.institutionId);
  return Response.json({ ok: true, enrolled: ids.length });
});
