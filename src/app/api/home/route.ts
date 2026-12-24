import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { listSpaces, recentDocuments } from "@/lib/views";

export const GET = route(async () => {
  const user = await requireUser();
  const [due] = await db()`select count(*)::int as n from card_reviews where user_id = ${user.id} and due_at <= now()`;
  return Response.json({ spaces: await listSpaces(user), recent: await recentDocuments(user), dueCards: due.n });
});
