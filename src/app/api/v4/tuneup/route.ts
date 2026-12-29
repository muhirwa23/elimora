import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { badRequest, notFound, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { ensureAlgojuaIpTemplatesSeeded } from "@/lib/v4/sympy";
import { loadVisibleTemplate } from "@/lib/v4/access";
import { isPrereqTuneupEnabled } from "@/lib/v4/flags";
import { evaluateTuneup, prepareReturn, recordTuneupSkip } from "@/lib/v4/prereq-tuneup";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

/**
 * GET /api/v4/tuneup?templateId=<B>&misconceptionTag=<optional>
 * Returns an optional 1-hop prerequisite tune-up offer for B when the learner failed B twice in the last
 * 7 days and every hard limit allows it. Delivering an offer records it (max 1 per day per B).
 */
export const GET = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`v4-tuneup:${user.id}`, 120, 60_000);
  if (!isPrereqTuneupEnabled()) return Response.json({ eligible: false, reason: "disabled" }, NO_STORE);
  const params = new URL(req.url).searchParams;
  const templateId = (params.get("templateId") ?? "").trim();
  if (!templateId || templateId.length > 200) throw badRequest("templateId is required.");
  const misconceptionTag = (params.get("misconceptionTag") ?? "").trim().slice(0, 80) || null;
  await ensureAlgojuaIpTemplatesSeeded();
  const template = await loadVisibleTemplate(user, templateId);
  if (!template) throw notFound("Template not found.");
  const flow = params.get("flow") === "micro_repair" ? "micro_repair" : "practice";
  const r = await evaluateTuneup({ userId: user.id, targetTemplateId: template.id, misconceptionTag, flow, record: true });
  return Response.json(
    {
      eligible: r.eligible,
      ...(r.offer ? { offer: r.offer } : {}),
      ...(r.fallback ? { fallback: r.fallback } : {}),
      reason: r.reason,
    },
    NO_STORE,
  );
});

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("skip"), templateId: z.string().min(1).max(200) }),
  z.object({
    action: z.literal("complete_return"),
    tuneupToken: z.string().min(3).max(2000),
    returnSeed: z.number().int().min(0).max(2_147_483_647).optional(),
  }),
]);

/**
 * POST /api/v4/tuneup
 * { action: "skip", templateId: B } -> 7-day cooldown for (user, B).
 * { action: "complete_return", tuneupToken, returnSeed? } -> fresh seed of B + variantToken + interventionToken.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`v4-tuneup:${user.id}`, 120, 60_000);
  const body = Body.parse(await readJson(req));
  if (!isPrereqTuneupEnabled()) return Response.json({ ok: false, reason: "disabled" }, NO_STORE);
  await ensureAlgojuaIpTemplatesSeeded();
  if (body.action === "skip") {
    const template = await loadVisibleTemplate(user, body.templateId);
    if (!template) throw notFound("Template not found.");
    const r = await recordTuneupSkip(user.id, template.id);
    return Response.json({ ok: r.recorded, action: "skip", cooldownDays: 7 }, NO_STORE);
  }
  const ret = await prepareReturn(user.id, body.tuneupToken, body.returnSeed ?? null);
  if (!ret) throw badRequest("This tune-up link is invalid or has expired.");
  return Response.json({ ok: true, action: "complete_return", ...ret }, NO_STORE);
});
