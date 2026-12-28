import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { badRequest, forbidden, notFound, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { ensureAlgojuaIpTemplatesSeeded, generateVariant, gradeWithSympy, listEngineTemplates } from "@/lib/v4/sympy";
import { hasOpenProctoredQuiz, loadVisibleTemplate } from "@/lib/v4/access";
import { MAX_SEED, type PublicGrade } from "@/lib/v4/types";

const Body = z.object({
  templateId: z.string().min(1).max(200),
  seed: z.number().int().min(0).max(MAX_SEED),
  submittedLatex: z.string().trim().min(1, "Enter an answer.").max(300, "That answer is too long."),
});

/**
 * POST /api/v4/grade  { templateId, seed, submittedLatex }
 * Grades deterministically with SymPy against the server-side answer for (template, seed).
 * The canonical answer is never included in the response.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`v4-grade:${user.id}`, 120, 60_000);
  const body = Body.parse(await readJson(req));
  await ensureAlgojuaIpTemplatesSeeded();
  const template = await loadVisibleTemplate(user, body.templateId);
  if (!template) throw notFound("Template not found.");
  // Anti-gaming: /api/v4/grade must not be an answer oracle while the learner sits an open proctored lab quiz.
  if (await hasOpenProctoredQuiz(user.id)) {
    throw forbidden("Practice grading is disabled while a proctored quiz is open. Submit quiz answers in the quiz.");
  }
  const engineKeys = new Set((await listEngineTemplates()).map((t) => t.templateKey));
  if (!engineKeys.has(template.templateKey)) throw badRequest("This template can't be graded automatically.");
  const variant = await generateVariant(template.templateKey, body.seed);
  const grade = await gradeWithSympy(body.submittedLatex, variant.canonicalExpr, variant.tolerance, variant.answerKind);
  const result: PublicGrade = {
    isCorrect: grade.isCorrect,
    normalizedExpr: grade.normalizedExpr,
    reason: grade.reason,
  };
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
