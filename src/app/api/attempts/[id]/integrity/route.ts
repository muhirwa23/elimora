import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { notFound, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { cleanEvents, recordIntegrityEvents, resolveIntegrity } from "@/lib/exam-integrity";

const body = z.object({ events: z.array(z.unknown()).max(50) });

/**
 * What the exam page noticed while the student took the test (left the page, pasted text, was blocked from copying,
 * left full screen), sent in small batches. Only for the student's own attempt, while it is open or just handed in,
 * and only when the exam records (see lib/exam-integrity.ts). Nothing the student typed or pasted is sent.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/attempts/[id]/integrity">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  await rateLimit(`integrity:${user.id}`, 120, 60_000);
  const input = body.parse(await readJson(req));
  const [a] = await db()<{ settings: { integrity?: unknown }; createdBy: string | null; spaceKind: string }[]>`
    select e.settings, e.created_by, s.kind as space_kind
    from attempts a join exams e on e.id = a.exam_id join spaces s on s.id = a.space_id
    where a.id = ${id} and a.user_id = ${user.id}`;
  if (!a) throw notFound("Attempt not found.");
  const mode = resolveIntegrity({ exam: a.settings?.integrity, personalSpace: a.spaceKind === "personal", learnerOwn: a.createdBy === user.id });
  const kept = await recordIntegrityEvents(user.id, id, mode, cleanEvents(input.events));
  return Response.json({ ok: true, kept });
});
