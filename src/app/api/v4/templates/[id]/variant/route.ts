import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { badRequest, forbidden, notFound, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import {
  ensureAlgojuaIpTemplatesSeeded,
  generateVariant,
  gradeWalkthroughCompletion,
  listEngineTemplates,
  publicWalkthrough,
} from "@/lib/v4/sympy";
import { hasOpenProctoredQuiz, loadVisibleTemplate } from "@/lib/v4/access";
import { issueInterventionToken, issueVariantToken } from "@/lib/v4/tokens";
import { recordHelpEvent } from "@/lib/v4/help-events";
import { MAX_SEED, type PublicGrade, type PublicVariant, type TemplateSummary } from "@/lib/v4/types";

function parseSeed(raw: string | null): number {
  if (raw === null || raw === "") return 1;
  if (!/^\d{1,10}$/.test(raw)) throw badRequest("seed must be a whole number between 0 and 2147483647.");
  const seed = Number(raw);
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > MAX_SEED) {
    throw badRequest("seed must be a whole number between 0 and 2147483647.");
  }
  return seed;
}

async function loadEngineTemplate(user: Parameters<typeof loadVisibleTemplate>[0], id: string): Promise<TemplateSummary> {
  await ensureAlgojuaIpTemplatesSeeded();
  const template = await loadVisibleTemplate(user, decodeURIComponent(id));
  if (!template) throw notFound("Template not found.");
  const engineKeys = new Set((await listEngineTemplates()).map((t) => t.templateKey));
  if (!engineKeys.has(template.templateKey)) throw notFound("This template has no generated variants.");
  return template;
}

/**
 * GET /api/v4/templates/[id]/variant?seed=...&walkthrough=1
 * Deterministic variant for (template, seed). The answer key (canonicalExpr, answerLatex) and the
 * isomorphic worked example's solution stay on the server.
 * With walkthrough=1 the Learn-Then-Prove novice walkthrough is included: up to 3 concept lines, the
 * fully worked isomorphic example (a similar problem with different numbers) and a 1-step completion
 * prompt. It never includes the main problem's answer or the completion answer key.
 */
export const GET = route(async (req, ctx: RouteContext<"/api/v4/templates/[id]/variant">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const params = new URL(req.url).searchParams;
  const seed = parseSeed(params.get("seed"));
  const wantWalkthrough = ["1", "true"].includes(params.get("walkthrough") ?? "");
  const template = await loadEngineTemplate(user, id);
  const v = await generateVariant(template.templateKey, seed);
  const variant: PublicVariant = {
    templateId: template.id,
    templateKey: v.templateKey,
    syllabusCode: v.syllabusCode,
    subject: v.subject,
    topic: v.topic,
    title: v.title,
    seed: v.seed,
    prompt: v.prompt,
    promptLatex: v.promptLatex,
    unit: v.unit,
    methodTags: v.methodTags,
    isomorphicSeed: v.isomorphicSeed,
  };
  // Server-issued start time for the 45 s think timer (verified by POST /api/v4/coaching/hint).
  const variantToken = issueVariantToken({ userId: user.id, templateId: template.id, seed: v.seed });
  if (!wantWalkthrough) {
    return Response.json({ variant: { ...variant, variantToken } }, { headers: { "Cache-Control": "no-store" } });
  }
  if (await hasOpenProctoredQuiz(user.id)) {
    throw forbidden("Walkthroughs are disabled while a proctored quiz is open.");
  }
  await recordHelpEvent({ userId: user.id, templateId: template.id, seed: v.seed, intervention: "walkthrough" });
  return Response.json(
    {
      variant: { ...variant, variantToken },
      walkthrough: publicWalkthrough(v.walkthrough),
      // Proves to POST /api/v4/attempts that the server delivered the novice walkthrough for this template.
      interventionToken: issueInterventionToken({
        userId: user.id,
        templateId: template.id,
        seed: v.seed,
        intervention: "walkthrough",
      }),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});

const CompletionBody = z.object({
  seed: z.number().int().min(0).max(MAX_SEED),
  submittedLatex: z.string().trim().min(1, "Enter an answer.").max(300, "That answer is too long."),
  gradeCompletion: z.literal(true).optional(),
});

/**
 * POST /api/v4/templates/[id]/variant  { seed, submittedLatex, gradeCompletion: true }
 * Grades the walkthrough's 1-step completion problem (derived from the isomorphic worked example)
 * deterministically with SymPy. Practice only: nothing is recorded and mastery is never changed.
 * The completion answer key is never returned.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/v4/templates/[id]/variant">) => {
  const user = await requireUser();
  await rateLimit(`v4-walkthrough:${user.id}`, 120, 60_000);
  const { id } = await ctx.params;
  const body = CompletionBody.parse(await readJson(req));
  const template = await loadEngineTemplate(user, id);
  if (await hasOpenProctoredQuiz(user.id)) {
    throw forbidden("Walkthroughs are disabled while a proctored quiz is open.");
  }
  await recordHelpEvent({ userId: user.id, templateId: template.id, seed: body.seed, intervention: "walkthrough" });
  const grade = await gradeWalkthroughCompletion(template.templateKey, body.seed, body.submittedLatex);
  const result: PublicGrade & { completion: true } = {
    isCorrect: grade.isCorrect,
    normalizedExpr: grade.normalizedExpr,
    reason: grade.reason,
    completion: true,
  };
  const interventionToken = grade.isCorrect
    ? issueInterventionToken({ userId: user.id, templateId: template.id, seed: body.seed, intervention: "walkthrough" })
    : undefined;
  return Response.json({ ...result, ...(interventionToken ? { interventionToken } : {}) }, { headers: { "Cache-Control": "no-store" } });
});
