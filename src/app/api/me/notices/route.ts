import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { ensureSafetySchema } from "@/lib/schema-0025";

/** The signed-in person's newest notices, with how many are unread. */
export const GET = route(async () => {
  const user = await requireUser();
  await ensureSafetySchema();
  const notices = await db()`select id, kind, title, body, link, read_at, created_at from notices where to_user_id = ${user.id} order by created_at desc limit 30`;
  const [u] = await db()<{ n: number }[]>`select count(*)::int as n from notices where to_user_id = ${user.id} and read_at is null`;
  return Response.json({ notices, unread: u?.n ?? 0 });
});
