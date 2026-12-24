import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { documentAccess, spaceAccess } from "@/lib/access";
import { badRequest, readJson, route } from "@/lib/http";

const body = z.object({ spaceId: z.string().uuid(), documentId: z.string().uuid().nullish(), title: z.string().max(120).optional() });

export const POST = route(async (req) => {
  const user = await requireUser();
  const input = body.parse(await readJson(req));
  await spaceAccess(user, input.spaceId);
  if (input.documentId) {
    const { space } = await documentAccess(user, input.documentId);
    if (space.id !== input.spaceId) throw badRequest("That document is in another space.");
  }
  const [chat] = await db()`insert into chats (space_id, document_id, user_id, title) values (${input.spaceId}, ${input.documentId ?? null}, ${user.id}, ${input.title ?? "New chat"})
    returning id, title, created_at, updated_at`;
  return Response.json({ chat });
});
