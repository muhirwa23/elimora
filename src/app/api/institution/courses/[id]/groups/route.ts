import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { readJson, route } from "@/lib/http";
import { requireInstitutionCourseManage as requireCourseManage } from "@/app/api/institution/courses/[id]/course-access";

const body = z.object({ name: z.string().trim().min(1).max(60) });

export const POST = route(async (req, ctx: RouteContext<"/api/institution/courses/[id]/groups">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  await requireCourseManage(user, id);
  const { name } = body.parse(await readJson(req));
  const [g] = await db()`insert into course_groups (space_id, name) values (${id}, ${name}) returning id`;
  return Response.json({ id: g.id });
});
