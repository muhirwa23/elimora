import { z } from "zod";
import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { notFound, readJson, route } from "@/lib/http";
import { ownerInviteStatus, resendOwnerInvite } from "@/lib/onboarding/organisations";

/** The Algojua team only: who administers the organisation, or the state of their invitation. */
export const GET = route(async (_req, ctx: RouteContext<"/api/platform/institutions/[id]/owner">) => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  return Response.json(await ownerInviteStatus(id));
});

/** The Algojua team only: send the administrator's invitation again, optionally to a corrected address. */
export const POST = route(async (req, ctx: RouteContext<"/api/platform/institutions/[id]/owner">) => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const input = z.object({ adminEmail: z.string().trim().toLowerCase().email().max(160).optional() }).parse(await readJson(req));
  return Response.json(await resendOwnerInvite(user, id, input.adminEmail));
});
