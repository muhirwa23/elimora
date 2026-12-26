import { z } from "zod";
import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { notFound, readJson, route } from "@/lib/http";
import { declineRequest } from "@/lib/onboarding/organisations";

/** The Algojua team only: close a request without setting anything up. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/platform/organisation-requests/[id]">) => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  z.object({ status: z.literal("declined") }).parse(await readJson(req));
  await declineRequest(user, id);
  return Response.json({ ok: true });
});
