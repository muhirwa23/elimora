import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { studySetAccess } from "@/lib/access";
import { forbidden, notFound, readJson, route } from "@/lib/http";
import { schemaFor, type StudyKind } from "@/lib/study/schemas";
import { kickJobs } from "@/lib/background";
import { expireIfStuck, remakeState } from "@/lib/study/failures";

// Polling this route also runs queued jobs after the response (kickJobs), so give that work room.
export const maxDuration = 300;

async function load(userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [set] = await db()<
    { id: string; spaceId: string; documentId: string | null; kind: StudyKind; title: string; status: string; error: string | null; content: unknown; approvedAt: string | null; options: unknown; model: string | null; createdAt: string; updatedAt: string; createdBy: string }[]
  >`select id, space_id, document_id, kind, title, status, error, content, approved_at, options, model, created_at, updated_at, created_by from study_sets where id = ${id}`;
  if (!set) throw notFound("Study set not found.");
  return set;
}

export const GET = route(async (_req, ctx: RouteContext<"/api/study-sets/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  let set = await load(user.id, id);
  const { access } = await studySetAccess(user, set);
  if (set.status === "queued" || set.status === "running") {
    if (await expireIfStuck(id)) set = await load(user.id, id);
    else kickJobs();
  }
  const remake = set.status === "ready" ? await remakeState(id) : null;
  if (remake?.status === "making") kickJobs();
  let progress: readonly unknown[] = [];
  if (set.kind === "flashcards") {
    progress = await db()`select card_no, due_at, reps, lapses from card_reviews where user_id = ${user.id} and set_id = ${id}`;
  }
  return Response.json({ set, access, progress, remake });
});

const patch = z.object({ approved: z.boolean().optional(), content: z.unknown().optional(), title: z.string().trim().min(1).max(160).optional() });

/** Lecturers approve sets (students then see "checked by your lecturer") and can edit their content. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/study-sets/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const set = await load(user.id, id);
  const { access } = await studySetAccess(user, set);
  if (access !== "manage") throw forbidden("Only the lecturer can change shared study sets.");
  const input = patch.parse(await readJson(req));
  const sql = db();
  if (input.content !== undefined) {
    const content = schemaFor[set.kind].parse(input.content);
    await sql.begin(async (tx) => {
      await tx`update study_sets set content = ${tx.json(content as never)}, updated_at = now() where id = ${id}`;
      if (set.kind === "flashcards") {
        // Review history is stored by card position: carry it over to wherever each card now sits.
        const before = ((set.content as { cards?: { front: string }[] } | null)?.cards ?? []).map((c) => c.front.trim());
        const after = (content as { cards: { front: string }[] }).cards.map((c) => c.front.trim());
        const map = before.map((front, i) => [i, after.indexOf(front)] as const);
        await tx`update card_reviews set card_no = -1 - card_no where set_id = ${id}`;
        for (const [oldNo, newNo] of map) {
          if (newNo >= 0) await tx`update card_reviews set card_no = ${newNo} where set_id = ${id} and card_no = ${-1 - oldNo}`;
        }
        await tx`delete from card_reviews where set_id = ${id} and card_no < 0`;
      }
    });
  }
  if (input.title) await sql`update study_sets set title = ${input.title} where id = ${id}`;
  if (input.approved !== undefined) {
    await sql`update study_sets set approved_at = ${input.approved ? new Date() : null}, approved_by = ${input.approved ? user.id : null} where id = ${id}`;
  }
  return Response.json({ ok: true });
});

export const DELETE = route(async (_req, ctx: RouteContext<"/api/study-sets/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const set = await load(user.id, id);
  const { access } = await studySetAccess(user, set);
  if (access !== "manage" && set.createdBy !== user.id) throw forbidden();
  await db()`delete from study_sets where id = ${id}`;
  return Response.json({ ok: true });
});
