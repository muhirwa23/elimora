import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { studySetAccess } from "@/lib/access";
import { forbidden, notFound, readJson, route } from "@/lib/http";
import { schemaFor, type StudyKind } from "@/lib/study/schemas";
import { after } from "next/server";
import { runJobs } from "@/lib/jobs";
import { expireIfStuck, remakeState } from "@/lib/study/failures";

// Polling this route can run due jobs for this set after the response, so give that work room.
export const maxDuration = 300;

const INLINE_BUDGET_MS = 60_000;
const nudge = globalThis as unknown as { algojuaStudySetNudge?: boolean };

/**
 * Polls arrive every few seconds while a set is being made. Only start the inline runner when this set has a
 * job that can run now (queued and due, or left running by a worker that died), run only what is due without
 * sleeping for later retries, and let one such run happen at a time per instance.
 */
async function nudgeIfDue(setId: string): Promise<void> {
  if (process.env.ELIMORA_INLINE_JOBS === "off" || nudge.algojuaStudySetNudge) return;
  const [row] = await db()<{ due: boolean }[]>`
    select exists (
      select 1 from jobs
      where kind = 'study_set' and payload->>'setId' = ${setId}
        and ((status = 'queued' and run_after <= now())
          or (status = 'running' and locked_at < now() - interval '6 minutes'))
    ) as due`;
  if (!row?.due || nudge.algojuaStudySetNudge) return;
  nudge.algojuaStudySetNudge = true;
  after(async () => {
    try {
      // Study sets and exams only: reading a document can outlast this short run (kickJobs runs those).
      await runJobs(Math.min(INLINE_BUDGET_MS, Number(process.env.ELIMORA_INLINE_JOB_BUDGET_MS) || INLINE_BUDGET_MS), { waitForFuture: false, kinds: ["study_set", "exam"] });
    } catch (err) {
      console.error("inline job runner failed", err);
    } finally {
      nudge.algojuaStudySetNudge = false;
    }
  });
}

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
  const { access } = await studySetAccess(user, set, id);
  if (set.status === "queued" || set.status === "running") {
    if (await expireIfStuck(id)) set = await load(user.id, id);
    else await nudgeIfDue(id);
  }
  const remake = set.status === "ready" ? await remakeState(id) : null;
  if (remake?.status === "making") await nudgeIfDue(id);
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
  const { access } = await studySetAccess(user, set, id);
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
        // Each old card maps to one new card: two old cards with the same front don't both land on the first match.
        const used = new Set<number>();
        const map = before.map((front, i) => {
          const j = after.findIndex((f, k) => f === front && !used.has(k));
          if (j >= 0) used.add(j);
          return [i, j] as const;
        });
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
  const { access } = await studySetAccess(user, set, id);
  if (access !== "manage" && set.createdBy !== user.id) throw forbidden();
  await db()`delete from study_sets where id = ${id}`;
  return Response.json({ ok: true });
});
