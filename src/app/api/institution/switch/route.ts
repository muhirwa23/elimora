import { z } from "zod";
import { db } from "@/lib/db";
import { activeMemberships, isStaff, requireUser } from "@/lib/auth";
import { notFound, readJson, route } from "@/lib/http";

const body = z.object({ institutionId: z.string().uuid() });

/** Chooses which institution the institution portal shows. Only active staff memberships qualify. */
export const POST = route(async (req) => {
  const user = await requireUser();
  const { institutionId } = body.parse(await readJson(req));
  const m = activeMemberships(user).find((x) => x.institutionId === institutionId && isStaff(x));
  if (!m) throw notFound("Institution not found.");
  await db()`update auth_sessions set active_organization_id = ${institutionId}, updated_at = now() where id = ${user.sessionId} and user_id = ${user.id}`;
  return Response.json({ ok: true });
});
