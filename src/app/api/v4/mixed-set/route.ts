import { requireUser } from "@/lib/auth";
import { badRequest, forbidden, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { hasOpenProctoredQuiz } from "@/lib/v4/access";
import { isMixedSetEnabled } from "@/lib/v4/flags";
import {
  MixedSetLockedError,
  generateMixedSetItem,
  getMixedClusterStatus,
  isMixedCluster,
} from "@/lib/v4/mixed-set";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

/**
 * GET /api/v4/mixed-set
 *   -> { enabled, clusters: [{ cluster, label, unlocked, qualifiedFamiliesCount, requiredFamiliesCount, totalFamiliesCount }] }
 * GET /api/v4/mixed-set?cluster=<slug>
 *   -> one unlabeled item { itemToken, cluster, prompt, answerFormat, methodOptions, fadeMethodPrompt, escapeHatch }
 *      (403 with the locked progress payload when the cluster has < 3 qualified cold-solo families).
 */
export const GET = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`v4-mixed-set:${user.id}`, 120, 60_000);
  if (!isMixedSetEnabled()) return Response.json({ enabled: false, clusters: [] }, NO_STORE);

  const cluster = (new URL(req.url).searchParams.get("cluster") ?? "").trim();
  if (!cluster) {
    const clusters = await getMixedClusterStatus(user.id);
    return Response.json({ enabled: true, clusters }, NO_STORE);
  }
  if (!isMixedCluster(cluster)) throw badRequest("Unknown mixed-set cluster.");
  if (await hasOpenProctoredQuiz(user.id)) {
    throw forbidden("Mixed sets are disabled while a proctored quiz is open.");
  }
  try {
    const item = await generateMixedSetItem(user.id, cluster);
    return Response.json({ enabled: true, locked: false, item }, NO_STORE);
  } catch (err) {
    if (err instanceof MixedSetLockedError) {
      return Response.json(
        { enabled: true, locked: true, error: err.message, code: "mixed_set_locked", status: err.status_ },
        { status: 403, ...NO_STORE },
      );
    }
    throw err;
  }
});
