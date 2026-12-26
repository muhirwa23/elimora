import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { notFound, readJson, route } from "@/lib/http";
import { markTaken } from "@/lib/adaptive";

/** The student started a recommended step: 0 for the main one, 1 or 2 for an alternative. */
export const POST = route(async (req, ctx: RouteContext<"/api/recommendations/[id]/taken">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const { choice } = z.object({ choice: z.number().int().min(0).max(2).default(0) }).parse(await readJson(req));
  if (!(await markTaken(user.id, id, choice))) throw notFound();
  return Response.json({ ok: true });
});
