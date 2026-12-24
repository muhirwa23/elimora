import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit, documentAccess, recordActivity } from "@/lib/access";
import { z } from "zod";
import { badRequest, forbidden, readJson, route } from "@/lib/http";

export const GET = route(async (_req, ctx: RouteContext<"/api/documents/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space, access } = await documentAccess(user, id);
  const sql = db();
  const [doc] = await sql`select id, space_id, title, kind, purpose, status, error, page_count, source_url, created_at from documents where id = ${id}`;
  const sets = await sql`
    select id, kind, title, status, error, approved_at, created_at, updated_at, options, (content->>'offline')::boolean as offline
    from study_sets where document_id = ${id} order by created_at desc`;
  await recordActivity(user.id, space.id);
  if (access === "learn") {
    await sql`insert into document_views (document_id, user_id) values (${id}, ${user.id})
      on conflict (document_id, user_id) do update set views = document_views.views + 1, last_viewed_at = now()`;
  }
  return Response.json({ document: doc, space: { id: space.id, name: space.name, kind: space.kind }, access, studySets: sets });
});

export const DELETE = route(async (_req, ctx: RouteContext<"/api/documents/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { access } = await documentAccess(user, id);
  if (access !== "manage") throw forbidden();
  await db()`delete from documents where id = ${id}`;
  return Response.json({ ok: true });
});

const patchBody = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  visibility: z.enum(["draft", "published"]).optional(),
  /** Groups that see the material; an empty list means the whole course. */
  audienceGroupIds: z.array(z.string().uuid()).max(50).optional(),
});

/** Rename, publish or take down a document, and choose which groups see it. Course managers only. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/documents/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space, access } = await documentAccess(user, id);
  if (access !== "manage") throw forbidden("Only the course's teachers and administrators can publish material.");
  const input = patchBody.parse(await readJson(req));
  const sql = db();
  if (input.audienceGroupIds?.length) {
    const groups = await sql`select id from course_groups where space_id = ${space.id} and id = any(${input.audienceGroupIds}::uuid[])`;
    if (groups.length !== new Set(input.audienceGroupIds).size) throw badRequest("Pick groups from this course.");
  }
  await sql.begin(async (tx) => {
    if (input.title) await tx`update documents set title = ${input.title} where id = ${id}`;
    if (input.visibility === "published") {
      await tx`update documents set visibility = 'published', published_at = coalesce(published_at, now()), published_by = ${user.id} where id = ${id}`;
    } else if (input.visibility === "draft") {
      await tx`update documents set visibility = 'draft', published_at = null where id = ${id}`;
    }
    if (input.audienceGroupIds) {
      await tx`delete from document_audiences where document_id = ${id}`;
      for (const g of new Set(input.audienceGroupIds)) await tx`insert into document_audiences (document_id, group_id) values (${id}, ${g})`;
    }
  });
  await audit(user, "document.update", { documentId: id, visibility: input.visibility, groups: input.audienceGroupIds?.length }, space.institutionId);
  return Response.json({ ok: true });
});
