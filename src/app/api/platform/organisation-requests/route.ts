import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { listRequests } from "@/lib/onboarding/organisations";

/** The Algojua team only: requests from organisations, open ones first. Others get 404. */
export const GET = route(async (req) => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  const all = new URL(req.url).searchParams.get("status") === "all";
  return Response.json({ requests: await listRequests(all ? "all" : "open") });
});
