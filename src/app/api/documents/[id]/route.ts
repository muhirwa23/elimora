import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { documentAccess, recordActivity } from "@/lib/access";
import { forbidden, route } from "@/lib/http";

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
