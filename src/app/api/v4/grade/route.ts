import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { badRequest, forbidden, notFound, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { ensureAlgojuaIpTemplatesSeeded, generateVariant, gradeWithSympy, listEngineTemplates } from "@/lib/v4/sympy";
import { hasOpenProctoredQuiz, loadVisibleTemplate } from "@/lib/v4/access";
import { verifyDailyColdToken, verifyTuneupToken } from "@/lib/v4/tokens";
import { deriveServerHelp } from "@/lib/v4/help-events";
import {
  TUNEUP_FLOWS,
  linkReturnAttempt,
  recordMicroRepairResult,
  tuneupAfterFailedAttempt,
  type TuneupFlow,
} from "@/lib/v4/prereq-tuneup";
import { isDailyColdEnabled, isPrereqTuneupEnabled } from "@/lib/v4/flags";
import { rescheduleRecheckAfterColdAttempt } from "@/lib/v4/fsrs-retention";
import { gradeMixedGateAttempt } from "@/lib/v4/mixed-set";
import { MAX_SEED, type PublicGrade } from "@/lib/v4/types";

const Body = z.object({
  templateId: z.string().min(1).max(200).optional(),
  seed: z.number().int().min(0).max(MAX_SEED).optional(),
  submittedLatex: z.string().trim().min(1, "Enter an answer.").max(300, "That answer is too long."),
  /** v5.1: which practice flow this attempt belongs to. Stored in attempt_submissions.flow. */
  flow: z.enum(TUNEUP_FLOWS).optional(),
  /** v5.1: signed tune-up token (micro-repair solo on A, or the return attempt on B). */
  tuneupToken: z.string().max(2000).optional(),
  /** v5.1: token returned by POST /api/v4/tuneup complete_return (same signed tune-up token). */
  interventionToken: z.string().max(2000).optional(),
  /** v5.1: server-signed token authorising flow = 'daily_cold' for (user, template, seed). */
  dailyColdToken: z.string().max(2000).optional(),
  misconceptionTag: z.string().trim().max(80).optional(),
  /** v5.1 Sprint 3: encrypted mixed-set item token (flow = 'mixed_gate'). */
  itemToken: z.string().max(4000).optional(),
  /** v5.1 Sprint 3: the learner's method pick for a mixed-set item (or "not_sure"). */
  methodTag: z.string().trim().max(80).optional(),
  /** v5.1 Sprint 3: optional ungraded 1-line "why" for a mixed-set item. */
  whyExplanation: z.string().max(2000).optional(),
  /**
   * Record the graded attempt in attempt_submissions. Defaults to true when flow or a tune-up token is
   * sent (v5.1 flows); plain legacy calls stay grade-only so existing clients that also POST
   * /api/v4/attempts never record the same answer twice.
   */
  record: z.boolean().optional(),
});

/**
 * POST /api/v4/grade  { templateId, seed, submittedLatex, flow?, tuneupToken?, interventionToken? }
 * Grades deterministically with SymPy against the server-side answer for (template, seed).
 * The canonical answer is never included in the response.
 *
 * v5.1 prerequisite tune-up:
 * - flow 'micro_repair' grades the one fresh solo on prerequisite A: verifies tuneupToken (user + A),
 *   records pass/fail and returns { tuneupPassed, returnToTargetTemplateId: B }.
 * - a return attempt on B carrying the tune-up token links the tune-up on A to this solo on B in solo_outcomes.
 * - a failed 'practice' attempt on B may include tuneupOffer, or tuneupFallback: 'walkthrough'.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`v4-grade:${user.id}`, 120, 60_000);
  const body = Body.parse(await readJson(req));
  const flow: TuneupFlow = body.flow ?? "practice";
  if (flow === "mixed_gate") {
    // v5.1 Sprint 3: unlabeled mixed-set method gate. The template and seed come only from the
    // encrypted item token, never from the client.
    if (!body.itemToken) throw badRequest("itemToken is required for mixed-set grading.");
    const mixed = await gradeMixedGateAttempt({
      userId: user.id,
      itemToken: body.itemToken,
      submittedLatex: body.submittedLatex,
      methodTag: body.methodTag ?? null,
      whyExplanation: body.whyExplanation ?? null,
    });
    return Response.json({ flow, ...mixed }, { headers: { "Cache-Control": "no-store" } });
  }
  if (flow === "daily_cold" && !isDailyColdEnabled()) throw forbidden("Daily cold sessions aren't available right now.");
  if (!body.templateId || body.seed === undefined) throw badRequest("templateId and seed are required.");
  const templateId = body.templateId;
  const seed = body.seed;
  await ensureAlgojuaIpTemplatesSeeded();
  const template = await loadVisibleTemplate(user, templateId);
  if (!template) throw notFound("Template not found.");
  // Anti-gaming: /api/v4/grade must not be an answer oracle while the learner sits an open proctored lab quiz.
  if (await hasOpenProctoredQuiz(user.id)) {
    throw forbidden("Practice grading is disabled while a proctored quiz is open. Submit quiz answers in the quiz.");
  }
  const engineKeys = new Set((await listEngineTemplates()).map((t) => t.templateKey));
  if (!engineKeys.has(template.templateKey)) throw badRequest("This template can't be graded automatically.");
  const variant = await generateVariant(template.templateKey, seed);
  const grade = await gradeWithSympy(body.submittedLatex, variant.canonicalExpr, variant.tolerance, variant.answerKind);
  const result: PublicGrade = {
    isCorrect: grade.isCorrect,
    normalizedExpr: grade.normalizedExpr,
    reason: grade.reason,
  };

  const tuneupOn = isPrereqTuneupEnabled();
  // Fix 6: validate server-issued flow tokens BEFORE writing anything to attempt_submissions.
  let verifiedMicroRepairToken: ReturnType<typeof verifyTuneupToken> = null;
  if (flow === "micro_repair") {
    if (!tuneupOn) throw forbidden("Prerequisite tune-ups aren't available right now.");
    verifiedMicroRepairToken = verifyTuneupToken(body.tuneupToken ?? body.interventionToken, {
      userId: user.id,
      prereqTemplateId: template.id,
    });
    if (!verifiedMicroRepairToken) throw badRequest("This tune-up link is invalid or has expired.");
  }
  if (flow === "daily_cold") {
    const dcTok = verifyDailyColdToken(body.dailyColdToken, { userId: user.id, templateId: template.id, seed });
    if (!dcTok) throw forbidden("A valid daily cold session token is required for daily_cold submissions.");
  }

  // Fix 2: derive solved_solo, hint_shown, isomorphic_shown, walkthrough_viewed, and intervention strictly server-side.
  const help = await deriveServerHelp({
    userId: user.id,
    templateId: template.id,
    seed,
    interventionToken: body.interventionToken,
  });
  const solvedSolo = grade.isCorrect && !help.helped;

  const hasToken = !!(body.tuneupToken || body.interventionToken || body.dailyColdToken);
  const shouldRecord = body.record ?? (body.flow !== undefined || hasToken);
  let submissionId: string | null = null;
  if (shouldRecord) {
    if (template.tier === "personal_upload") throw badRequest("Personal uploads are for routing only and are never graded.");
    const sql = db();
    const [{ n: priorSameSeed }] = await sql<{ n: number }[]>`
      select count(*)::int as n from attempt_submissions
      where user_id = ${user.id} and template_id = ${template.id} and seed = ${seed} and quiz_id is null`;
    const [row] = await sql<{ id: string }[]>`
      insert into attempt_submissions
        (user_id, template_id, seed, attempt_number, submitted_latex, normalized_expr, is_correct,
         hint_shown, isomorphic_shown, walkthrough_viewed, intervention, solved_solo, flow)
      values (${user.id}, ${template.id}, ${seed}, ${priorSameSeed + 1}, ${body.submittedLatex},
              ${grade.normalizedExpr ?? null}, ${grade.isCorrect},
              ${help.hintShown}, ${help.isomorphicShown}, ${help.walkthroughViewed}, ${help.intervention},
              ${solvedSolo}, ${flow})
      returning id`;
    submissionId = row.id;
  }

  const extra: Record<string, unknown> = {
    flow,
    solvedSolo,
    intervention: help.intervention,
    ...(submissionId ? { submissionId } : {}),
  };

  // v5.1 Sprint 4: a daily cold submission reschedules the FSRS re-check (mastery_records.recheck_due_at).
  if (flow === "daily_cold" && submissionId && isDailyColdEnabled()) {
    const scheduled = await rescheduleRecheckAfterColdAttempt(user.id, template.id, new Date(), {
      isCorrect: grade.isCorrect,
      helped: help.helped,
    });
    if (scheduled) {
      extra.recheckDueAt = scheduled.recheck.nextRecheckAt.toISOString();
      extra.scaffoldingFadeLevel = scheduled.recheck.scaffoldingFadeLevel;
    }
  }

  if (tuneupOn && flow === "micro_repair" && verifiedMicroRepairToken) {
    // Max 1 hop: the micro-repair solo never produces another tune-up offer.
    if (submissionId) {
      await recordMicroRepairResult({ userId: user.id, token: verifiedMicroRepairToken, submissionId, passed: grade.isCorrect });
    }
    extra.tuneupPassed = grade.isCorrect;
    extra.returnToTargetTemplateId = verifiedMicroRepairToken.targetTemplateId;
    extra.tuneupToken = body.tuneupToken ?? body.interventionToken;
  } else if (tuneupOn && submissionId) {
    if (hasToken) {
      const linked = await linkReturnAttempt({
        userId: user.id,
        templateId: template.id,
        submissionId,
        isCorrect: grade.isCorrect,
        tuneupToken: body.tuneupToken,
        interventionToken: body.interventionToken,
      });
      if (linked) extra.tuneupReturn = { linked: true, solvedFreshSolo: linked.solvedFreshSolo, tuneupPassed: linked.tuneupPassed };
    }
    if (!grade.isCorrect && flow === "practice" && !hasToken) {
      Object.assign(
        extra,
        await tuneupAfterFailedAttempt({
          userId: user.id,
          templateId: template.id,
          flow,
          submissionId,
          misconceptionTag: body.misconceptionTag,
        }),
      );
    }
  }

  return Response.json({ ...result, ...extra }, { headers: { "Cache-Control": "no-store" } });
});
