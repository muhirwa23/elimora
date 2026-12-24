import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { route } from "@/lib/http";

export const DELETE = route(async (_req, ctx: RouteContext<"/api/highlights/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await db()`delete from highlights where id = ${id} and user_id = ${user.id}`;
  return Response.json({ ok: true });
});
