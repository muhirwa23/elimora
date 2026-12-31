import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { learnerCanSee, requireManage, spaceAccess } from "@/lib/access";
import { readJson, route } from "@/lib/http";
import { courseCode } from "@/lib/tenancy";
import { HELP_LEVELS } from "@/lib/integrity";

export const GET = route(async (_req, ctx: RouteContext<"/api/spaces/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space, access } = await spaceAccess(user, id);
  const sql = db();
  const documents = await sql`
    select d.id, d.title, d.kind, d.purpose, d.status, d.error, d.page_count, d.source_url, d.created_at, d.visibility, d.published_at,
      (select coalesce(json_agg(g.name order by g.name), '[]'::json) from document_audiences a join course_groups g on g.id = a.group_id where a.document_id = d.id) as audience
    from documents d
    where d.space_id = ${id} and (${access !== "learn"} or ${learnerCanSee(user.id)}) order by d.created_at desc`;
  const exams = await sql`
    select e.id, e.title, e.status, e.published, e.created_at, e.settings, e.created_by,
      jsonb_array_length(coalesce(e.questions, '[]'::jsonb)) as question_count,
      (select max(a.score / nullif(a.max_score, 0)) from attempts a where a.exam_id = e.id and a.user_id = ${user.id} and a.submitted_at is not null) as best
    from exams e where e.space_id = ${id} and (${access === "manage"} or e.published or e.created_by = ${user.id})
    order by e.created_at desc`;
  const [counts] = await sql`select count(*) filter (where role = 'student')::int as students, count(*) filter (where role = 'lecturer')::int as lecturers
    from space_members where space_id = ${id}`;
  return Response.json({
    space: { ...space, joinCode: access === "manage" && space.kind === "class" ? await courseCode(space.id) : null },
    access,
    documents,
    exams,
    counts,
  });
});

const patch = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  subject: z.string().trim().max(80).nullable().optional(),
  level: z.string().trim().max(80).nullable().optional(),
  allowOutsideKnowledge: z.boolean().optional(),
  helpLevel: z.enum(HELP_LEVELS).optional(),
});

export const PATCH = route(async (req, ctx: RouteContext<"/api/spaces/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space } = await requireManage(user, id);
  const input = patch.parse(await readJson(req));
  const settings = { ...space.settings, ...(input.allowOutsideKnowledge !== undefined ? { allowOutsideKnowledge: input.allowOutsideKnowledge } : {}), ...(input.helpLevel && space.kind === "class" ? { helpLevel: input.helpLevel } : {}) };
  await db()`update spaces set name = ${input.name ?? space.name}, subject = ${input.subject === undefined ? space.subject : input.subject},
    level = ${input.level === undefined ? space.level : input.level}, settings = ${db().json(settings as never)} where id = ${id}`;
  return Response.json({ ok: true });
});

export const DELETE = route(async (_req, ctx: RouteContext<"/api/spaces/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space } = await requireManage(user, id);
  if (space.kind === "personal" && space.name === "My library") {
    const [{ n }] = await db()`select count(*)::int as n from spaces where owner_id = ${user.id} and kind = 'personal'`;
    if (n <= 1) return Response.json({ error: "Keep at least one personal space." }, { status: 400 });
  }
  await db()`delete from spaces where id = ${id}`;
  return Response.json({ ok: true });
});
