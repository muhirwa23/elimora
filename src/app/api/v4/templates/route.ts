import { requireUser } from "@/lib/auth";
import { badRequest, route } from "@/lib/http";
import { ensureAlgojuaIpTemplatesSeeded } from "@/lib/v4/sympy";
import { isValidTrackSlug, listVisibleTemplates } from "@/lib/v4/access";

/**
 * GET /api/v4/templates?track=<slug>
 * Tier-A Algojua IP templates, public NESA templates, private uploads of the viewer's own
 * institution(s), and the viewer's own personal uploads. Another institution's private uploads and
 * another learner's personal uploads are never returned.
 * Optional ?track= filters by track_tags (and unverified_track_tags for regional tracks).
 */
export const GET = route(async (req) => {
  const user = await requireUser();
  const track = new URL(req.url).searchParams.get("track");
  if (track !== null && track !== "" && !isValidTrackSlug(track)) throw badRequest("Invalid track.");
  await ensureAlgojuaIpTemplatesSeeded();
  const templates = await listVisibleTemplates(user, { track });
  return Response.json({ templates, track: track || null }, { headers: { "Cache-Control": "no-store" } });
});
