import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser, type Viewer } from "@/lib/auth";
import { documentAccess, spaceAccess } from "@/lib/access";
import { notFound, readJson, route } from "@/lib/http";

async function own(userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [chat] = await db()<{ id: string; spaceId: string; documentId: string | null; title: string }[]>`select id, space_id, document_id, title from chats where id = ${id} and user_id = ${userId}`;
  if (!chat) throw notFound("Chat not found.");
  return chat;
}

/**
 * Owning a chat isn't enough: the course (or the document it is about) must still be open to the user.
 * A student removed from a course, a course that was archived, or material that was unpublished or hidden
 * from the student's group closes the chat too.
 */
async function stillAllowed(user: Viewer, chat: { spaceId: string; documentId: string | null }) {
  if (chat.documentId) await documentAccess(user, chat.documentId);
  else await spaceAccess(user, chat.spaceId);
}

export const GET = route(async (_req, ctx: RouteContext<"/api/chats/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const chat = await own(user.id, id);
  await stillAllowed(user, chat);
  const messages = await db()`select id, role, content, citations, extras, model, created_at from messages where chat_id = ${id} order by created_at`;
  return Response.json({ chat, messages });
});

export const PATCH = route(async (req, ctx: RouteContext<"/api/chats/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const chat = await own(user.id, id);
  await stillAllowed(user, chat);
  const { title } = z.object({ title: z.string().trim().min(1).max(120) }).parse(await readJson(req));
  await db()`update chats set title = ${title} where id = ${id}`;
  return Response.json({ ok: true });
});

// Deleting one's own chat stays possible after losing access to the course, so nobody is stuck with it.
export const DELETE = route(async (_req, ctx: RouteContext<"/api/chats/[id]">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await own(user.id, id);
  await db()`delete from chats where id = ${id}`;
  return Response.json({ ok: true });
});
