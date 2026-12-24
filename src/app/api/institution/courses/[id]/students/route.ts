import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, readJson, route } from "@/lib/http";
import { requireCourseManage } from "@/lib/courses";

const body = z.object({ userIds: z.array(z.string().uuid()).min(1).max(500) });

/** Enrols existing students of the institution in the course (no licence place is used: they already have one). */
export const POST = route(async (req, ctx: RouteContext<"/api/institution/courses/[id]/students">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  const { course } = await requireCourseManage(user, id);
  const { userIds } = body.parse(await readJson(req));
  const ids = [...new Set(userIds)];
  const ok = await db()<{ userId: string }[]>`select user_id from memberships where institution_id = ${course.institutionId}
    and user_id = any(${ids}::uuid[]) and role = 'student' and status = 'active'`;
  if (ok.length !== ids.length) throw badRequest("Pick active students of your institution.");
  await db().begin(async (tx) => {
    for (const u of ids) await tx`insert into space_members (space_id, user_id, role, added_by) values (${id}, ${u}, 'student', ${user.id}) on conflict do nothing`;
  });
  await audit(user, "course.enrol", { courseId: id, count: ids.length }, course.institutionId);
  return Response.json({ ok: true, enrolled: ids.length });
});
