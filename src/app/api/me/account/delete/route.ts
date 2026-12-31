import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { badRequest, HttpError, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { clearedSessionCookies, confirmMatches, deleteAccount, deletionBlocker, sessionCreatedAt, sessionIsRecent } from "@/lib/privacy/rights";

export const dynamic = "force-dynamic";

const Body = z.object({ confirm: z.string().max(320) });

/** Deletes the signed-in person's account for good. They type their email, from a sign-in less than 30 minutes old. */
export const POST = route(async (req: Request) => {
  const user = await requireUser();
  await rateLimit(`privacy-delete:${user.id}`, 10, 60 * 60 * 1000);
  const { confirm } = Body.parse(await readJson(req));
  if (!confirmMatches(confirm, user.email)) throw badRequest("That isn't the email of this account. Type it exactly as it appears in your settings.");
  if (!sessionIsRecent(await sessionCreatedAt(user.sessionId))) {
    throw new HttpError(403, "For your safety, sign in again, then delete your account within 30 minutes.", "reauth_required");
  }
  const blocker = await deletionBlocker(user);
  if (blocker) throw new HttpError(403, blocker, user.platformRole === "platform_admin" ? "platform_admin" : "sole_owner");
  await deleteAccount(user);
  const secure = new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  for (const c of clearedSessionCookies(secure)) headers.append("set-cookie", c);
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
});
