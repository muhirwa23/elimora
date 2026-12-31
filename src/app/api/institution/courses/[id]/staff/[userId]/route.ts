import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { route } from "@/lib/http";
import { requireInstitutionCourseAdmin as requireCourseAdmin } from "@/app/api/institution/courses/[id]/course-access";

export const DELETE = route(async (_req, ctx: RouteContext<"/api/institution/courses/[id]/staff/[userId]">) => {
  const { id, userId } = await ctx.params;
  const user = await requireUser();
  const { course } = await requireCourseAdmin(user, id);
  await db()`delete from space_members where space_id = ${id} and user_id = ${userId} and role in ('lecturer','contributor')`;
  await audit(user, "course.staff_remove", { courseId: id, userId }, course.institutionId);
  return Response.json({ ok: true });
});
