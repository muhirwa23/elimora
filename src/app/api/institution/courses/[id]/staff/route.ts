import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, readJson, route } from "@/lib/http";
import { requireInstitutionCourseAdmin as requireCourseAdmin } from "@/app/api/institution/courses/[id]/course-access";

const body = z.object({ userId: z.string().uuid(), role: z.enum(["lecturer", "contributor"]) });

/** Assigns a staff member to the course as teacher (lecturer) or contributor. Course administrators only. */
export const POST = route(async (req, ctx: RouteContext<"/api/institution/courses/[id]/staff">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  const { course } = await requireCourseAdmin(user, id);
  const input = body.parse(await readJson(req));
  const [m] = await db()<{ role: string; status: string }[]>`select role, status from memberships where institution_id = ${course.institutionId} and user_id = ${input.userId}`;
  if (!m || m.status !== "active" || m.role === "student") throw badRequest("Pick an active staff member of your institution.");
  if (input.role === "lecturer" && m.role === "contributor") throw badRequest("Material contributors can only be added as contributors.");
  await db()`insert into space_members (space_id, user_id, role, added_by) values (${id}, ${input.userId}, ${input.role}, ${user.id})
    on conflict (space_id, user_id) do update set role = excluded.role`;
  await audit(user, "course.staff_add", { courseId: id, userId: input.userId, role: input.role }, course.institutionId);
  return Response.json({ ok: true });
});
