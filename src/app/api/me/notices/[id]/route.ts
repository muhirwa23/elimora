import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { notFound, route } from "@/lib/http";
import { ensureSafetySchema } from "@/lib/schema-0025";

/** Marks one of the person's notices as read. */
export const PATCH = route(async (_req, ctx: RouteContext<"/api/me/notices/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  await ensureSafetySchema();
  const rows = await db()`update notices set read_at = coalesce(read_at, now()) where id = ${id} and to_user_id = ${user.id} returning id`;
  if (!rows.length) throw notFound();
  return Response.json({ ok: true });
});
