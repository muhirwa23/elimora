import { z } from "zod";
import { badRequest, notFound, readJson, route, HttpError } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { SympyEngineError } from "@/lib/v4/sympy";
import { isValidShareSlug, loadReadinessCard, submitHintedRetry } from "@/lib/v4/readiness";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function engineFailure(err: unknown): never {
  if (err instanceof SympyEngineError) {
    throw new HttpError(503, "The grading engine is unavailable right now. Please try again shortly.", err.code);
  }
  throw err;
}

/**
 * GET /api/v4/readiness/[slug]
 * Public Readiness Card data: cold vs hinted score, track, date, "Self-tested, not proctored",
 * percentile only when the track has >= 200 checks in the last 90 days, and the WhatsApp share link.
 */
export const GET = route(async (_req, ctx: RouteContext<"/api/v4/readiness/[slug]">) => {
  const { slug } = await ctx.params;
  if (!isValidShareSlug(slug)) throw notFound("Readiness card not found.");
  const card = await loadReadinessCard(slug);
  if (!card) throw notFound("Readiness card not found.");
  return Response.json({ card }, { headers: NO_STORE });
});

const HintedBody = z.object({
  resultToken: z.string().min(1).max(4000),
  answers: z.record(z.string(), z.string().max(300).nullable()).optional(),
  mode: z.literal("hinted").optional(),
  shareSlug: z.string().max(40).optional(),
});

async function hinted(req: Request, slug: string): Promise<Response> {
  if (!isValidShareSlug(slug)) throw notFound("Readiness card not found.");
  await rateLimit(`v4-readiness-hinted:${clientIp(req)}`, 30, 10 * 60_000);
  const body = HintedBody.parse(await readJson(req));
  if (body.shareSlug !== undefined && body.shareSlug !== slug) throw badRequest("shareSlug does not match this card.");
  try {
    const result = await submitHintedRetry({ slug, resultToken: body.resultToken, answers: body.answers ?? {} });
    return Response.json(result, { headers: NO_STORE });
  } catch (err) {
    engineFailure(err);
  }
}

/** PATCH /api/v4/readiness/[slug]  { resultToken, answers: { "<index>": latex } } — optional hinted retry. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/v4/readiness/[slug]">) => {
  const { slug } = await ctx.params;
  return hinted(req, slug);
});

/** POST /api/v4/readiness/[slug]  { shareSlug, mode: "hinted", resultToken, answers } — same as PATCH. */
export const POST = route(async (req, ctx: RouteContext<"/api/v4/readiness/[slug]">) => {
  const { slug } = await ctx.params;
  return hinted(req, slug);
});
