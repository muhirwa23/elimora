import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { notFound, readJson, route } from "@/lib/http";

async function own(userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [chat] = await db()`select id, space_id, document_id, title from chats where id = ${id} and user_id = ${userId}`;
  if (!chat) throw notFound("Chat not found.");
  return chat;
}

export const GET = route(async (_req, ctx: RouteContext<"/api/chats/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const chat = await own(user.id, id);
  const messages = await db()`select id, role, content, citations, extras, model, created_at from messages where chat_id = ${id} order by created_at`;
  return Response.json({ chat, messages });
});

export const PATCH = route(async (req, ctx: RouteContext<"/api/chats/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await own(user.id, id);
  const { title } = z.object({ title: z.string().trim().min(1).max(120) }).parse(await readJson(req));
  await db()`update chats set title = ${title} where id = ${id}`;
  return Response.json({ ok: true });
});

export const DELETE = route(async (_req, ctx: RouteContext<"/api/chats/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await own(user.id, id);
  await db()`delete from chats where id = ${id}`;
  return Response.json({ ok: true });
});
