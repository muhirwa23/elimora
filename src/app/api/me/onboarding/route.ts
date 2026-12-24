import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { route } from "@/lib/http";

export const POST = route(async () => {
  const user = await requireUser();
  await db()`update users set onboarded_at = coalesce(onboarded_at, now()) where id = ${user.id}`;
  return Response.json({ ok: true });
});
