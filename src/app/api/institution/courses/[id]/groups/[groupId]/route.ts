import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { notFound, readJson, route } from "@/lib/http";
import { requireInstitutionCourseManage as requireCourseManage } from "@/app/api/institution/courses/[id]/course-access";

async function group(courseId: string, groupId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(groupId)) throw notFound("Group not found.");
  const [g] = await db()`select id from course_groups where id = ${groupId} and space_id = ${courseId}`;
  if (!g) throw notFound("Group not found.");
}

const body = z.object({ name: z.string().trim().min(1).max(60).optional(), memberIds: z.array(z.string().uuid()).max(2000).optional() });

/** Renames a group and/or replaces its members (students of the course only; the database checks too). */
export const PATCH = route(async (req, ctx: RouteContext<"/api/institution/courses/[id]/groups/[groupId]">) => {
  const { id, groupId } = await ctx.params;
  const user = await requireUser();
  await requireCourseManage(user, id);
  await group(id, groupId);
  const input = body.parse(await readJson(req));
  await db().begin(async (tx) => {
    if (input.name) await tx`update course_groups set name = ${input.name} where id = ${groupId}`;
    if (input.memberIds) {
      await tx`delete from course_group_members where group_id = ${groupId}`;
      for (const u of new Set(input.memberIds)) await tx`insert into course_group_members (group_id, user_id) values (${groupId}, ${u})`;
    }
  });
  return Response.json({ ok: true });
});

export const DELETE = route(async (_req, ctx: RouteContext<"/api/institution/courses/[id]/groups/[groupId]">) => {
  const { id, groupId } = await ctx.params;
  const user = await requireUser();
  await requireCourseManage(user, id);
  await group(id, groupId);
  // Material shown only to this group must not fall back to "whole course" when the group goes: it returns to draft.
  const drafted = await db().begin(async (tx) => {
    const rows = await tx`update documents d set visibility = 'draft', published_at = null
      where exists (select 1 from document_audiences a where a.document_id = d.id and a.group_id = ${groupId})
        and not exists (select 1 from document_audiences a where a.document_id = d.id and a.group_id <> ${groupId})
      returning d.id`;
    await tx`delete from course_groups where id = ${groupId}`;
    return rows.length;
  });
  return Response.json({ ok: true, movedToDraft: drafted });
});
