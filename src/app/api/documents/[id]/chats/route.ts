import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { documentAccess } from "@/lib/access";
import { route } from "@/lib/http";

export const GET = route(async (_req, ctx: RouteContext<"/api/documents/[id]/chats">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await documentAccess(user, id);
  const chats = await db()`select id, title, created_at, updated_at from chats where document_id = ${id} and user_id = ${user.id} order by updated_at desc limit 30`;
  return Response.json({ chats });
});
