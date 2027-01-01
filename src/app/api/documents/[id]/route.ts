import { db } from "@/lib/db";
import { kickJobs } from "@/lib/background";
import { ensureUserDeletionSchema } from "@/lib/schema-0014";
import { requireUser } from "@/lib/auth";
import { audit, documentAccess, recordActivity } from "@/lib/access";
import { z } from "zod";
import { badRequest, forbidden, readJson, route } from "@/lib/http";

/** Minutes within which repeat GETs of the same document by the same person count as the same view. */
export const VIEW_DEDUPE_MINUTES = 15;

/**
 * Records that this person opened the document. Returns true when it counts as a new view: the first time,
 * or when they last asked for it more than VIEW_DEDUPE_MINUTES ago. Every call moves the "last seen" time,
 * so steady polling never counts again. Learners' views go to document_views; everyone else (the owner,
 * teachers) is tracked in document_activity_seen so reports of opened materials don't change.
 * The row is locked while deciding, so polls arriving together count once.
 */
export async function recordDocumentView(userId: string, documentId: string, learner: boolean): Promise<boolean> {
  if (!learner) await ensureUserDeletionSchema();
  const sql = db();
  return sql.begin(async (tx) => {
    if (learner) {
      const [prev] = await tx<{ recent: boolean }[]>`
        select last_viewed_at > now() - (${VIEW_DEDUPE_MINUTES} || ' minutes')::interval as recent
        from document_views where document_id = ${documentId} and user_id = ${userId} for update`;
      if (!prev) {
        const inserted = await tx`insert into document_views (document_id, user_id) values (${documentId}, ${userId})
          on conflict (document_id, user_id) do nothing returning views`;
        // Lost a race with another first view: that one counted.
        return inserted.length > 0;
      }
      await tx`update document_views set last_viewed_at = now(), views = views + ${prev.recent ? 0 : 1}
        where document_id = ${documentId} and user_id = ${userId}`;
      return !prev.recent;
    }
    const [prev] = await tx<{ recent: boolean }[]>`
      select last_seen_at > now() - (${VIEW_DEDUPE_MINUTES} || ' minutes')::interval as recent
      from document_activity_seen where document_id = ${documentId} and user_id = ${userId} for update`;
    if (!prev) {
      const inserted = await tx`insert into document_activity_seen (document_id, user_id) values (${documentId}, ${userId})
        on conflict (document_id, user_id) do nothing returning user_id`;
      return inserted.length > 0;
    }
    await tx`update document_activity_seen set last_seen_at = now() where document_id = ${documentId} and user_id = ${userId}`;
    return !prev.recent;
  }) as Promise<boolean>;
}

export const GET = route(async (_req, ctx: RouteContext<"/api/documents/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space, access } = await documentAccess(user, id);
  const sql = db();
  const [doc] = await sql`select id, space_id, title, kind, purpose, status, error, page_count, source_url, created_at from documents where id = ${id}`;
  // In a class, a learner sees the sets their lecturer checked plus their own: a classmate's unchecked set stays hidden.
  const learner = access === "learn" && space.kind === "class";
  const sets = await sql`
    select id, kind, title, status, error, approved_at, created_at, updated_at, options, (content->>'offline')::boolean as offline
    from study_sets where document_id = ${id}
      and (${!learner} or approved_at is not null or created_by = ${user.id})
    order by created_at desc`;
  // The reader polls this route every 2.5 s while a document is being read, so a view (and the activity it
  // records) only counts once per 15 minutes per person and document.
  if (await recordDocumentView(user.id, id, access === "learn")) await recordActivity(user.id, space.id);
  // A long scan put back in the queue waits for a run with enough time left: the reader's polling starts one.
  if (doc?.status === "queued") kickJobs();
  // A ready document not yet fully searchable by meaning (the embeddings model's per-minute limit): opening it keeps
  // that work going (one indexed look-up; a run already going just takes note).
  else if (doc?.status === "ready") {
    const [left] = await sql<{ any: boolean }[]>`select exists (select 1 from chunks where document_id = ${id} and embedding is null) as any`;
    if (left?.any) kickJobs();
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
