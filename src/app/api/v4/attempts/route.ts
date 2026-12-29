import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { badRequest, forbidden, notFound, readJson, route, HttpError } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { ensureAlgojuaIpTemplatesSeeded, generateVariant, gradeWithSympy, listEngineTemplates } from "@/lib/v4/sympy";
import { hasOpenProctoredQuiz, loadVisibleTemplate } from "@/lib/v4/access";
import { nextMasteryTransition, shouldTriggerSpotCheck, type MasteryState } from "@/lib/v4/coaching";
import { MAX_SEED, type Intervention } from "@/lib/v4/types";
import { verifyDailyColdToken, verifyTuneupToken } from "@/lib/v4/tokens";
import { deriveServerHelp } from "@/lib/v4/help-events";
import { isPrereqTuneupEnabled } from "@/lib/v4/flags";
import {
  TUNEUP_FLOWS,
  linkReturnAttempt,
  recordMicroRepairResult,
  tuneupAfterFailedAttempt,
  type TuneupFlow,
} from "@/lib/v4/prereq-tuneup";
import { assertLabQuizOpen, promoteVerifiedSolo } from "../proctored/route";

const Body = z.object({
  templateId: z.string().min(1).max(200),
  seed: z.number().int().min(0).max(MAX_SEED),
  submittedLatex: z.string().trim().min(1, "Enter an answer.").max(300, "That answer is too long."),
  methodTag: z.string().trim().max(80).optional(),
  whyExplanation: z.string().trim().max(2000).optional(),
  thinkSeconds: z.number().min(0).max(86_400).optional(),
  durationMs: z.number().int().min(0).max(86_400_000).optional(),
  trackTag: z.string().trim().max(64).optional(),
  /** Client-reported; NOT trusted. Help is determined server-side (interventionToken or recorded help). */
  walkthroughViewed: z.boolean().optional(),
  /** Client-reported; NOT trusted. Help is determined server-side (interventionToken or recorded help). */
  intervention: z.enum(["none", "hint", "worked_example", "walkthrough"]).optional(),
  /**
   * Signed token issued by the server when it delivered help: interventionToken from
   * POST /api/v4/coaching/hint, or from GET/POST /api/v4/templates/[id]/variant (novice walkthrough).
   */
  interventionToken: z.string().max(2000).optional(),
  /** Set when this attempt is part of a proctored computer-lab quiz. */
  quizId: z.string().uuid().optional(),
  /** v5.1: practice flow, stored in attempt_submissions.flow. */
  flow: z.enum(TUNEUP_FLOWS).optional(),
  /** v5.1: signed tune-up token linking a return attempt on B to a passed tune-up on prerequisite A. */
  tuneupToken: z.string().max(2000).optional(),
  /** v5.1: signed token authorising flow = 'daily_cold'. */
  dailyColdToken: z.string().max(2000).optional(),
  misconceptionTag: z.string().trim().max(80).optional(),
});

export interface AttemptRow {
  id: string;
  seed: number;
  attemptNumber: number;
  isCorrect: boolean;
  intervention: Intervention;
  walkthroughViewed: boolean;
  hintShown: boolean;
  isomorphicShown: boolean;
  createdAt: Date;
}

/** A fresh seed for the solo follow-up problem, different from the current and isomorphic seeds. */
export function freshSeed(seed: number, isomorphicSeed: number): number {
  let next = (seed * 1_103_515_245 + 12_345) % MAX_SEED;
  if (next === seed || next === isomorphicSeed) next = (next + 7919) % MAX_SEED;
  return next;
}

/**
 * Find the intervention this attempt is the fresh-seed solo follow-up of:
 * an earlier attempt on the same template with a different seed where help was given
 * (hint, worked example, or a novice walkthrough), not already linked to a solo outcome.
 */
export function findPendingIntervention(prior: AttemptRow[], seed: number): AttemptRow | null {
  for (const p of prior) {
    if (p.seed === seed) continue;
    const helped = p.intervention !== "none" || p.hintShown || p.isomorphicShown || p.walkthroughViewed;
    if (helped) return p;
  }
  return null;
}

/**
 * POST /api/v4/attempts
 * Records a graded practice attempt. SymPy decides correctness; no model is called.
 * Home practice NEVER promotes mastery to verified_solo: that happens only through a passed
 * proctored quiz (see /api/v4/proctored). Links a fresh-seed solo attempt back to the
 * intervention that preceded it in solo_outcomes.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`v4-attempts:${user.id}`, 120, 60_000);
  const body = Body.parse(await readJson(req));
  await ensureAlgojuaIpTemplatesSeeded();
  const template = await loadVisibleTemplate(user, body.templateId);
  if (!template) throw notFound("Template not found.");
  if (template.tier === "personal_upload") {
    throw badRequest("Personal uploads are for routing only and are never graded.");
  }
  const engineKeys = new Set((await listEngineTemplates()).map((t) => t.templateKey));
  if (!engineKeys.has(template.templateKey)) throw badRequest("This template can't be graded automatically.");

  const sql = db();
  const proctored = !!body.quizId;
  let quiz: { id: string; syllabusCodes: string[]; seed: number } | null = null;
  if (body.quizId) {
    quiz = await assertLabQuizOpen(user.id, body.quizId, template.id);
    if (body.seed !== quiz.seed) throw badRequest("This answer's seed doesn't match the quiz's assigned problem.");
    if (body.intervention && body.intervention !== "none") throw forbidden("Help is disabled in a proctored quiz.");
    if (body.walkthroughViewed) throw forbidden("Walkthroughs are disabled in a proctored quiz.");
  } else if (await hasOpenProctoredQuiz(user.id)) {
    // Practice submissions reveal correctness too, so they are refused while a proctored lab quiz is open.
    throw forbidden("Practice submissions are disabled while a proctored quiz is open. Submit quiz answers in the quiz.");
  }

  const variant = await generateVariant(template.templateKey, body.seed);
  const grade = await gradeWithSympy(body.submittedLatex, variant.canonicalExpr, variant.tolerance, variant.answerKind);

  // Attempt number is derived on the server from earlier submissions on this (template, seed).
  const [{ n: priorSameSeed }] = await sql<{ n: number }[]>`
    select count(*)::int as n from attempt_submissions
    where user_id = ${user.id} and template_id = ${template.id} and seed = ${body.seed}
      and quiz_id is not distinct from ${body.quizId ?? null}`;
  const attemptNumber = priorSameSeed + 1;

  // Fix 6: validate any non-practice flow BEFORE writing anything to attempt_submissions.
  const flow: TuneupFlow = proctored ? "practice" : (body.flow ?? "practice");
  let verifiedMicroRepairToken: ReturnType<typeof verifyTuneupToken> = null;
  if (flow === "mixed_gate") {
    throw forbidden("Mixed-set items must be graded via /api/v4/grade with a server-issued itemToken.");
  }
  if (flow === "micro_repair") {
    if (!isPrereqTuneupEnabled()) throw forbidden("Prerequisite tune-ups aren't available right now.");
    verifiedMicroRepairToken = verifyTuneupToken(body.tuneupToken ?? body.interventionToken, {
      userId: user.id,
      prereqTemplateId: template.id,
    });
    if (!verifiedMicroRepairToken) throw forbidden("A valid tune-up token is required for micro_repair submissions.");
  }
  if (flow === "daily_cold") {
    const dcTok = verifyDailyColdToken(body.dailyColdToken, { userId: user.id, templateId: template.id, seed: body.seed });
    if (!dcTok) throw forbidden("A valid daily cold session token is required for daily_cold submissions.");
  }

  // Fix 2: Help is established strictly by the server from recorded help events on (user, template, seed)
  // plus recent walkthroughs/worked examples across seeds of this template, and any verified interventionToken.
  const help = await deriveServerHelp({
    userId: user.id,
    templateId: template.id,
    seed: body.seed,
    proctored,
    interventionToken: body.interventionToken,
  });
  const token = help.token;
  const intervention: Intervention = help.intervention;
  const walkthroughViewed = help.walkthroughViewed;
  const helped = help.helped;
  const solvedSolo = grade.isCorrect && !helped;

  if (proctored && quiz) {
    const [{ n: done }] = await sql<{ n: number }[]>`
      select count(*)::int as n from attempt_submissions
      where quiz_id = ${quiz.id} and user_id = ${user.id} and template_id = ${template.id}`;
    if (done > 0) throw new HttpError(409, "You already submitted an answer for this quiz question.", "already_submitted");
  }

  const insertSubmission = (q: typeof sql) => q<{ id: string }[]>`
    insert into attempt_submissions
      (user_id, template_id, seed, attempt_number, submitted_latex, normalized_expr, is_correct, method_tag,
       why_explanation, think_seconds, hint_shown, isomorphic_shown, solved_solo, quiz_id, duration_ms,
       track_tag, walkthrough_viewed, intervention)
    values (${user.id}, ${template.id}, ${body.seed}, ${attemptNumber}, ${body.submittedLatex},
            ${grade.normalizedExpr ?? null}, ${grade.isCorrect}, ${body.methodTag || null},
            ${body.whyExplanation || null}, ${Math.round(body.thinkSeconds ?? 0)}, ${help.hintShown},
            ${help.isomorphicShown}, ${solvedSolo}, ${body.quizId ?? null}, ${body.durationMs ?? null},
            ${body.trackTag || null}, ${walkthroughViewed}, ${intervention})
    returning id`;
  let row: { id: string };
  if (proctored && quiz) {
    // Serialize concurrent submissions for the same (quiz, learner, question) with a transaction-scoped
    // advisory lock, then re-check, so parallel retries cannot both be recorded.
    const lockKey = `v4-quiz:${quiz.id}:${user.id}:${template.id}`;
    row = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
      const [{ n: done }] = await tx<{ n: number }[]>`
        select count(*)::int as n from attempt_submissions
        where quiz_id = ${quiz!.id} and user_id = ${user.id} and template_id = ${template.id}`;
      if (done > 0) throw new HttpError(409, "You already submitted an answer for this quiz question.", "already_submitted");
      const [r] = await insertSubmission(tx as unknown as typeof sql);
      return r;
    });
  } else {
    [row] = await insertSubmission(sql);
  }
  const submissionId = row.id;
  if (flow !== "practice") {
    await sql`update attempt_submissions set flow = ${flow} where id = ${submissionId}`;
  }

  // ---- v5.1 prerequisite tune-up (feature-flagged, never in proctored mode)
  const tuneupExtra: Record<string, unknown> = {};
  if (!proctored && isPrereqTuneupEnabled()) {
    if (flow === "micro_repair" && verifiedMicroRepairToken) {
      await recordMicroRepairResult({ userId: user.id, token: verifiedMicroRepairToken, submissionId, passed: grade.isCorrect });
      tuneupExtra.tuneupPassed = grade.isCorrect;
      tuneupExtra.returnToTargetTemplateId = verifiedMicroRepairToken.targetTemplateId;
    } else {
      if (body.tuneupToken) {
        const linked = await linkReturnAttempt({
          userId: user.id,
          templateId: template.id,
          submissionId,
          isCorrect: grade.isCorrect,
          tuneupToken: body.tuneupToken,
        });
        if (linked) tuneupExtra.tuneupReturn = { linked: true, solvedFreshSolo: linked.solvedFreshSolo, tuneupPassed: linked.tuneupPassed };
      }
      if (!grade.isCorrect && flow === "practice" && !body.tuneupToken) {
        Object.assign(
          tuneupExtra,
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
  }

  // ---- solo_outcomes: link this fresh-seed attempt to the intervention that preceded it.
  // Only server-confirmed help counts, and each submission / intervention yields at most one outcome.
  let soloOutcome: { id: string; solvedFreshSolo: boolean } | null = null;
  if (!proctored && token?.intervention === "walkthrough" && body.seed !== token.seed) {
    // The novice walkthrough leads straight into this fresh-seed solo attempt.
    const [o] = await sql<{ id: string }[]>`
      insert into solo_outcomes (user_id, topic, intervention_submission_id, fresh_solo_submission_id, solved_fresh_solo, proctored)
      select ${user.id}, ${template.topic}, ${submissionId}, ${submissionId}, ${grade.isCorrect}, false
      where not exists (select 1 from solo_outcomes where fresh_solo_submission_id = ${submissionId})
      returning id`;
    if (o) soloOutcome = { id: o.id, solvedFreshSolo: grade.isCorrect };
  } else if (!proctored && token && token.intervention !== "walkthrough" && body.seed !== token.seed && !help.helpedOnThisSeed) {
    // Help (worked example via "I'm stuck") delivered before any attempt was recorded: the token is the
    // only server-side evidence, so link this fresh-seed attempt to itself.
    const [o] = await sql<{ id: string }[]>`
      insert into solo_outcomes (user_id, topic, intervention_submission_id, fresh_solo_submission_id, solved_fresh_solo, proctored)
      select ${user.id}, ${template.topic}, ${submissionId}, ${submissionId}, ${grade.isCorrect}, false
      where not exists (select 1 from solo_outcomes where fresh_solo_submission_id = ${submissionId})
      returning id`;
    if (o) soloOutcome = { id: o.id, solvedFreshSolo: grade.isCorrect };
  } else if (!proctored && !help.helpedOnThisSeed) {
    const prior = await sql<AttemptRow[]>`
      select id, seed, attempt_number, is_correct, intervention, walkthrough_viewed, hint_shown, isomorphic_shown, created_at
      from attempt_submissions
      where user_id = ${user.id} and template_id = ${template.id} and quiz_id is null
        and id <> ${submissionId} and created_at > now() - interval '7 days'
      order by created_at desc limit 20`;
    const linked = await sql<{ interventionSubmissionId: string | null }[]>`
      select intervention_submission_id from solo_outcomes where user_id = ${user.id}`;
    const used = new Set(linked.map((l) => l.interventionSubmissionId));
    const pending = findPendingIntervention(prior.filter((p) => !used.has(p.id)), body.seed);
    if (pending) {
      const [o] = await sql<{ id: string }[]>`
        insert into solo_outcomes (user_id, topic, intervention_submission_id, fresh_solo_submission_id, solved_fresh_solo, proctored)
        select ${user.id}, ${template.topic}, ${pending.id}, ${submissionId}, ${grade.isCorrect}, false
        where not exists (select 1 from solo_outcomes where fresh_solo_submission_id = ${submissionId})
          and not exists (select 1 from solo_outcomes where intervention_submission_id = ${pending.id})
        returning id`;
      if (o) soloOutcome = { id: o.id, solvedFreshSolo: grade.isCorrect };
    }
  }

  // ---- mastery
  let masteryState: MasteryState;
  if (proctored && quiz) {
    masteryState = await recordProctoredLabAttempt(user.id, quiz, template.syllabusCode);
  } else {
    const [m] = await sql<{ state: MasteryState; guidedConceptOnly: boolean }[]>`
      select state, guided_concept_only from mastery_records
      where user_id = ${user.id} and syllabus_code = ${template.syllabusCode}`;
    const current: MasteryState = m?.state ?? "not_started";
    // Server-side guard: home practice is never proctored, so it can reach practiced_with_help at most.
    const next = nextMasteryTransition({ currentState: current, solvedSolo, isProctored: false });
    masteryState = next === "verified_solo" && current !== "verified_solo" ? "practiced_with_help" : next;
    await sql`
      insert into mastery_records (user_id, syllabus_code, state, help_used_count, last_active_at, updated_at)
      values (${user.id}, ${template.syllabusCode}, ${masteryState}, ${helped ? 1 : 0}, now(), now())
      on conflict (user_id, syllabus_code) do update set
        state = case when mastery_records.state = 'verified_solo' then 'verified_solo' else excluded.state end,
        help_used_count = mastery_records.help_used_count + ${helped ? 1 : 0},
        last_active_at = now(), updated_at = now()`;
  }

  // ---- random 1-in-4 spot check (never in proctored mode, never changes the grade)
  let spotCheck: { id: string; reason: string } | null = null;
  if (!proctored) {
    const trig = shouldTriggerSpotCheck({
      isCorrect: grade.isCorrect,
      durationMs: body.durationMs ?? Number.POSITIVE_INFINITY,
      rngValue: Math.random(),
    });
    if (trig.trigger && trig.reason) {
      const [s] = await sql<{ id: string }[]>`
        insert into spot_checks (user_id, submission_id, trigger_reason)
        values (${user.id}, ${submissionId}, ${trig.reason}) returning id`;
      spotCheck = { id: s.id, reason: trig.reason };
    }
  }

  const [{ n: templateAttempts }] = await sql<{ n: number }[]>`
    select count(*)::int as n from attempt_submissions where user_id = ${user.id} and template_id = ${template.id}`;

  return Response.json(
    {
      submissionId,
      isCorrect: grade.isCorrect,
      normalizedExpr: grade.normalizedExpr,
      reason: grade.reason,
      attemptNumber,
      solvedSolo,
      intervention,
      masteryState,
      spotCheck,
      soloOutcome,
      freshSeed: freshSeed(body.seed, variant.isomorphicSeed),
      isFirstAttemptOnTopic: templateAttempts === 1,
      proctored,
      flow,
      ...tuneupExtra,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});

/**
 * After a proctored lab attempt: score = share of the quiz's templates solved correctly at least once.
 * Passing (>= 70% of the quiz templates) is the only path to verified_solo.
 */
async function recordProctoredLabAttempt(
  userId: string,
  quiz: { id: string; syllabusCodes: string[] },
  syllabusCode: string,
): Promise<MasteryState> {
  const sql = db();
  const total = Math.max(1, quiz.syllabusCodes.length);
  const [{ solved }] = await sql<{ solved: number }[]>`
    select count(distinct a.template_id)::int as solved
    from attempt_submissions a join problem_templates t on t.id = a.template_id
    where a.quiz_id = ${quiz.id} and a.user_id = ${userId} and a.is_correct and t.syllabus_code = any(${quiz.syllabusCodes})`;
  const score = solved;
  await sql`
    insert into v4_quiz_scores (quiz_id, user_id, score, max_score, source)
    values (${quiz.id}, ${userId}, ${score}, ${total}, 'lab')
    on conflict (quiz_id, user_id) do update set score = excluded.score, max_score = excluded.max_score`;
  await sql`
    insert into mastery_records (user_id, syllabus_code, state, last_active_at)
    values (${userId}, ${syllabusCode}, 'practiced_with_help', now())
    on conflict (user_id, syllabus_code) do update set last_active_at = now()`;
  if (score / total >= PASS_RATIO) {
    await promoteVerifiedSolo(userId, quiz.syllabusCodes);
  }
  const [m] = await sql<{ state: MasteryState }[]>`
    select state from mastery_records where user_id = ${userId} and syllabus_code = ${syllabusCode}`;
  return m?.state ?? "practiced_with_help";
}

export const PASS_RATIO = 0.7;
