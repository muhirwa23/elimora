import { z } from "zod";
import { db } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { verifyPassword } from "@/lib/crypto";
import { HttpError, readJson, route } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/ratelimit";

const body = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });

export const POST = route(async (req) => {
  const { email, password } = body.parse(await readJson(req));
  rateLimit(`login:ip:${clientIp(req)}`, 30, 10 * 60_000);
  rateLimit(`login:email:${email}`, 8, 10 * 60_000);
  const [user] = await db()<{ id: string; passwordHash: string }[]>`select id, password_hash from users where lower(email) = ${email}`;
  if (!user || !verifyPassword(password, user.passwordHash)) {
    throw new HttpError(401, "That email and password don't match an account.");
  }
  await createSession(user.id);
  return Response.json({ ok: true });
});
