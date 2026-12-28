import { z } from "zod";
import { db } from "@/lib/db";
import { aiAllowed, requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/ratelimit";
import { documentAccess, recordActivity } from "@/lib/access";
import { forbidden, readJson, route, badRequest } from "@/lib/http";
import { enqueue } from "@/lib/jobs";
import { kickJobs } from "@/lib/background";

// Queued AI work runs after the response (kickJobs), so give it room.
export const maxDuration = 300;
import { KIND_LABEL, STUDY_KINDS } from "@/lib/study/schemas";

const body = z.object({
  kind: z.enum(STUDY_KINDS),
  options: z
    .object({
      count: z.number().int().min(3).max(60).optional(),
      difficulty: z.enum(["easy", "medium", "hard", "mixed"]).optional(),
      focus: z.string().max(200).optional(),
      language: z.enum(["en", "fr", "rw", "sw"]).optional(),
      length: z.enum(["short", "detailed"]).optional(),
      days: z.number().int().min(1).max(60).optional(),
      examDate: z.string().max(20).optional(),
      types: z.array(z.enum(["mcq", "multi", "tf", "fill", "free"])).max(5).optional(),
    })
    .default({}),
  fresh: z.boolean().default(false),
});

/**
 * Study sets are made once per document and shared with everyone in the class.
 * Asking again returns the existing set unless "fresh" is set by someone who manages the space.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/documents/[id]/study-sets">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space, access } = await documentAccess(user, id);
  if (!aiAllowed(user)) throw forbidden("Your school needs a parent or guardian's consent before you can use AI study tools.");
  const input = body.parse(await readJson(req));
  // Flashcards and audio recaps were removed in Algojua v4.
  if (input.kind === "flashcards" || input.kind === "podcast") throw badRequest("This study tool is no longer available.");
  const sql = db();
  const [doc] = await sql<{ status: string; title: string }[]>`select status, title from documents where id = ${id}`;
  if (doc.status !== "ready") throw badRequest("This document is still being read. Try again in a moment.");
  const hasOptions = Object.keys(input.options).length > 0;
  if (!input.fresh && !hasOptions) {
    const [existing] = await sql`select id from study_sets where document_id = ${id} and kind = ${input.kind} and status <> 'failed' order by created_at desc limit 1`;
    if (existing) return Response.json({ id: existing.id, existing: true });
  }
  await rateLimit(`ai-study-set:${user.id}`, 10, 10 * 60_000);
  if ((input.fresh || hasOptions) && space.kind === "class" && access !== "manage") {
    const [n] = await sql`select count(*)::int as n from study_sets where document_id = ${id} and created_by = ${user.id} and created_at > now() - interval '1 day'`;
    if (n.n >= 12) throw forbidden("You've made a lot of study sets today. Use the ones already made, or try again tomorrow.");
  }
  const title = `${KIND_LABEL[input.kind]}${input.options.focus ? `: ${input.options.focus}` : ""}`;
  const [set] = await sql`
    insert into study_sets (space_id, document_id, kind, title, options, created_by, approved_at, approved_by)
    values (${space.id}, ${id}, ${input.kind}, ${title}, ${sql.json(input.options as never)}, ${user.id},
            ${space.kind === "personal" || access === "manage" ? new Date() : null}, ${space.kind === "personal" || access === "manage" ? user.id : null})
    returning id`;
  await enqueue("study_set", { setId: set.id });
  kickJobs();
  await recordActivity(user.id, space.id);
  return Response.json({ id: set.id, existing: false });
});
