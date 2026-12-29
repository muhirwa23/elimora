import { z } from "zod";
import { db } from "@/lib/db";
import { activeMemberships, requireUser, aiAllowed } from "@/lib/auth";
import { badRequest, forbidden, notFound, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import {
  ensureAlgojuaIpTemplatesSeeded,
  extractOriginalEquation,
  generateVariant,
  listEngineTemplates,
  localizeStepError,
  MAX_LOCALIZATION_STEP_CHARS,
  MAX_LOCALIZATION_STEPS,
  type StepLocalization,
} from "@/lib/v4/sympy";
import { isStepLocalizationEnabled } from "@/lib/v4/flags";
import { hasOpenProctoredQuiz, loadVisibleTemplate } from "@/lib/v4/access";
import { issueInterventionToken, serverThinkSeconds } from "@/lib/v4/tokens";
import { recordHelpEvent } from "@/lib/v4/help-events";
import { TERM_CAP_TUTOR_TURNS } from "@/lib/v4/coaching";
import {
  checkTermCap,
  decideCoachingStep,
  sanitizeSocraticHint,
  validateThinkTimer,
  validateWhyGate,
} from "@/lib/v4/coaching";
import { callModelSlot } from "@/lib/v4/model-router";
import { MAX_SEED, type Intervention } from "@/lib/v4/types";

const Body = z.object({
  templateId: z.string().min(1).max(200),
  seed: z.number().int().min(0).max(MAX_SEED),
  /** The learner pressed "I'm stuck" (allowed only after the 45 s think timer). */
  stuck: z.boolean().optional(),
  methodTag: z.string().trim().max(80).optional(),
  whyExplanation: z.string().trim().max(2000).optional(),
  /** Ignored: think time is computed on the server from variantToken / recorded attempts. */
  thinkSeconds: z.number().min(0).max(86_400).optional(),
  /** variant.variantToken from GET /api/v4/templates/[id]/variant (server-side think timer). */
  variantToken: z.string().max(2000).optional(),
  /** Optional wording polish of the worked example by MODEL_EXPLAINER (never answers or grades). */
  polishWording: z.boolean().optional(),
  /** Present only if the client is inside a proctored quiz: help is always refused there. */
  quizId: z.string().uuid().optional(),
  /** v5.1 Sprint 1: optional intermediate lines the learner wrote (step localization). */
  intermediateSteps: z.array(z.string().max(MAX_LOCALIZATION_STEP_CHARS)).max(MAX_LOCALIZATION_STEPS).optional(),
  /** v5.1: optional starting equation; defaults to the equation extracted from the problem prompt. */
  originalEq: z.string().trim().max(MAX_LOCALIZATION_STEP_CHARS).optional(),
  /** v5.1 polish: 1-click Socratic nudge after a miss (deterministic method-level nudge, no why-gate). */
  quickNudge: z.boolean().optional(),
  /** v5.1 polish: learner asks for the short faded worked example of a similar problem right after a miss. */
  requestWorkedExample: z.boolean().optional(),
  /** Optional variable for localization (single letter). */
  variable: z.string().trim().regex(/^[A-Za-z]$/).optional(),
});

/** Term key for the per-student caps: calendar year. */
export function termKey(now: Date = new Date()): string {
  return String(now.getUTCFullYear());
}

/** Deterministic fallback hint when no model is available: a method-level nudge that never contains an answer. */
export function fallbackHint(methodTags: string[], topic: string): string {
  const method = methodTags[0]?.replace(/_/g, " ");
  return method
    ? `Look back at your first step. Which part of the ${method} method did you use there, and does it match what the question asks?`
    : `Look back at your first step on this ${topic} problem. What did you assume there, and is that assumption justified?`;
}

/**
 * Atomically consume one tutor turn if the per-term cap (240) is not yet reached.
 * Single-statement upsert so parallel requests cannot race past the cap.
 */
async function bumpTutorTurn(userId: string): Promise<{ allowed: boolean; error?: string; remaining: number }> {
  const sql = db();
  const key = termKey();
  const rows = await sql<{ tutorTurns: number }[]>`
    insert into v4_term_usage (user_id, term_key, tutor_turns) values (${userId}, ${key}, 1)
    on conflict (user_id, term_key) do update set tutor_turns = v4_term_usage.tutor_turns + 1
      where v4_term_usage.tutor_turns < ${TERM_CAP_TUTOR_TURNS}
    returning tutor_turns`;
  if (!rows[0]) return checkTermCap({ used: TERM_CAP_TUTOR_TURNS, kind: "tutor_turns" });
  return { allowed: true, remaining: Math.max(0, TERM_CAP_TUTOR_TURNS - rows[0].tutorTurns) };
}

async function markIntervention(
  userId: string,
  templateId: string,
  seed: number,
  intervention: Intervention,
  extra: { methodTag?: string; whyExplanation?: string; slotVersions?: Record<string, string> },
): Promise<string | null> {
  if (intervention !== "none") {
    await recordHelpEvent({ userId, templateId, seed, intervention });
  }
  const sql = db();
  const [latest] = await sql<{ id: string; modelSlotVersions: Record<string, string> | null }[]>`
    select id, model_slot_versions from attempt_submissions
    where user_id = ${userId} and template_id = ${templateId} and seed = ${seed} and quiz_id is null
    order by created_at desc limit 1`;
  if (!latest) return null;
  const merged = { ...(latest.modelSlotVersions ?? {}), ...(extra.slotVersions ?? {}) };
  await sql`
    update attempt_submissions set
      intervention = case when intervention = 'none' or ${intervention} = 'worked_example' then ${intervention} else intervention end,
      hint_shown = hint_shown or ${intervention === "hint"},
      isomorphic_shown = isomorphic_shown or ${intervention === "worked_example"},
      method_tag = coalesce(${extra.methodTag || null}, method_tag),
      why_explanation = coalesce(${extra.whyExplanation || null}, why_explanation),
      model_slot_versions = ${sql.json(merged)}
    where id = ${latest.id}`;
  return latest.id;
}

async function bumpHelp(userId: string, syllabusCode: string): Promise<void> {
  await db()`
    insert into mastery_records (user_id, syllabus_code, state, help_used_count, last_active_at)
    values (${userId}, ${syllabusCode}, 'practiced_with_help', 1, now())
    on conflict (user_id, syllabus_code) do update set
      state = case when mastery_records.state = 'verified_solo' then 'verified_solo' else 'practiced_with_help' end,
      help_used_count = mastery_records.help_used_count + 1,
      last_active_at = now(), updated_at = now()`;
}

type HintTemplate = NonNullable<Awaited<ReturnType<typeof loadVisibleTemplate>>>;

/** Deterministic fallback nudge for a localized step check (never contains an answer). */
export function localizationFallbackNudge(loc: StepLocalization): string {
  if (loc.status === "all_equivalent") {
    return loc.extraneous_roots_introduced
      ? "Your steps are valid, but squaring or multiplying can add extra candidate solutions — check each candidate back in the original equation."
      : "Your written steps stay equivalent to the original problem, so check the arithmetic and simplification in your final answer.";
  }
  if (loc.status === "parse_error") {
    const n = (loc.first_error_index ?? 0) + 1;
    return `Step ${n} could not be read as maths. Can you rewrite that line clearly and compare it with the line before it?`;
  }
  const n = (loc.first_error_index ?? 0) + 1;
  return `Look at the move into your step ${n}: what did you do to both sides there, and does the line before it still balance after that change?`;
}

/** Keep only the first sentence of a model nudge. */
function firstSentence(text: string): string {
  const m = /^.*?[.?!](?=\s|$)/.exec(text.trim());
  return (m ? m[0] : text).trim();
}

/**
 * v5.1 Sprint 1: deterministic step localization runs BEFORE MODEL_REASONING; the model only phrases a
 * one-sentence Socratic nudge about the exact broken transition that SymPy found.
 */
async function localizeHint(input: {
  userId: string;
  aiOk: boolean;
  institutionId: string | null;
  template: HintTemplate;
  seed: number;
  steps: string[];
  originalEq?: string;
  variable?: string;
  lastAnswer: string;
  wrongCount: number;
}): Promise<Response> {
  if (input.wrongCount === 0) throw badRequest("Submit an attempt before checking your steps.");
  const variant = await generateVariant(input.template.templateKey, input.seed);
  const originalEq = input.originalEq?.trim() || extractOriginalEquation(variant.promptLatex, variant.prompt);
  const loc = await localizeStepError({ originalEq, studentSteps: input.steps, variable: input.variable ?? "x", tolerance: variant.tolerance });

  const cap = await bumpTutorTurn(input.userId);
  if (!cap.allowed) {
    return Response.json({ action: "term_cap_reached", error: cap.error, errorLocalization: loc }, { status: 429 });
  }

  let diagnosis: string;
  if (loc.status === "error_localized") {
    const n = (loc.first_error_index ?? 0) + 1;
    diagnosis = [
      `Deterministic SymPy check: the student's step ${n} is the FIRST line that breaks equivalence.`,
      `Previous valid line: "${loc.previous_step ?? originalEq}"`,
      `Broken step: "${loc.broken_step ?? ""}"`,
      `first_error_index: ${loc.first_error_index}`,
      `error_category: ${loc.error_category}`,
      "Point the student at exactly this transition without revealing or hinting at any solution value.",
    ].join("\n");
  } else if (loc.status === "all_equivalent") {
    diagnosis = loc.extraneous_roots_introduced
      ? "Deterministic SymPy check: every step is valid, but an operation introduced extra candidate solutions. Ask the student to check their candidates in the original equation."
      : "Deterministic SymPy check: the student's intermediate steps are all algebraically valid and equivalent to the original problem. Only the final arithmetic or simplification needs checking.";
  } else if (loc.status === "parse_error") {
    diagnosis = [
      `Deterministic SymPy check: step ${(loc.first_error_index ?? 0) + 1} could not be parsed as maths.`,
      `Previous valid line: "${loc.previous_step ?? originalEq}"`,
      `Unreadable line: "${loc.broken_step ?? ""}"`,
      "Ask the student to rewrite that line clearly.",
    ].join("\n");
  } else {
    diagnosis = `Deterministic SymPy check could not analyse the starting problem (${loc.error_category}). Give a general method-level nudge.`;
  }

  let raw = "";
  let slotVersions: Record<string, string> = {};
  if (input.aiOk) {
    try {
      const res = await callModelSlot({
        slot: "reasoning",
        institutionId: input.institutionId,
        userId: input.userId,
        maxTokens: 120,
        systemPrompt:
          "You are a Socratic math coach. A deterministic computer algebra check has already located where the student's work breaks. " +
          "Write exactly ONE short Socratic sentence (a question or nudge) that points the student at that specific transition. " +
          "Do not contradict the check, never give the final answer, never solve the problem, never grade.",
        userPrompt: [
          `Topic: ${input.template.topic} — ${input.template.title}`,
          `Problem: ${variant.prompt}`,
          `Starting line: ${originalEq}`,
          `Student steps:\n${input.steps.map((l, i) => `${i + 1}. ${l}`).join("\n")}`,
          `Student final answer: ${input.lastAnswer}`,
          diagnosis,
        ].join("\n"),
      });
      raw = res.text;
      slotVersions = res.slotVersionRecord;
    } catch {
      raw = "";
    }
  }
  const hint =
    firstSentence(sanitizeSocraticHint(raw, variant.answerLatex)) || localizationFallbackNudge(loc);
  const submissionId = await markIntervention(input.userId, input.template.id, input.seed, "hint", { slotVersions });
  await bumpHelp(input.userId, input.template.syllabusCode);
  return Response.json(
    {
      action: "give_socratic_hint",
      hint,
      submissionId,
      tutorTurnsRemaining: cap.remaining,
      originalEq,
      errorLocalization: { ...loc, originalEq, studentSteps: input.steps },
      interventionToken: issueInterventionToken({
        userId: input.userId,
        templateId: input.template.id,
        seed: input.seed,
        intervention: "hint",
      }),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * POST /api/v4/coaching/hint
 * 2-step coaching loop, decided by the pure state machine in coaching.ts:
 *  - attempt 1 wrong -> method tag + >= 10-word why -> ONE Socratic hint (< 70 words) from MODEL_REASONING
 *  - attempt 2 wrong, or "I'm stuck" after 45 s -> isomorphic worked example -> fresh-seed solo attempt
 * Help is hard-disabled inside proctored quizzes. SymPy remains the only grader.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`v4-hint:${user.id}`, 60, 60_000);
  const body = Body.parse(await readJson(req));
  if (body.quizId) throw forbidden("Hints and worked examples are disabled in a proctored quiz.");
  // Server-side check: help is refused while the learner has an open proctored lab quiz, even if quizId is omitted.
  if (await hasOpenProctoredQuiz(user.id)) {
    throw forbidden("Hints and worked examples are disabled while a proctored quiz is open.");
  }
  await ensureAlgojuaIpTemplatesSeeded();
  const template = await loadVisibleTemplate(user, body.templateId);
  if (!template) throw notFound("Template not found.");
  if (template.tier === "personal_upload") throw badRequest("Personal uploads are for routing only.");
  const engineKeys = new Set((await listEngineTemplates()).map((t) => t.templateKey));
  if (!engineKeys.has(template.templateKey)) throw badRequest("This template has no coaching content.");

  const sql = db();
  const attempts = await sql<{ id: string; attemptNumber: number; isCorrect: boolean; thinkSeconds: number; submittedLatex: string }[]>`
    select id, attempt_number, is_correct, think_seconds, submitted_latex from attempt_submissions
    where user_id = ${user.id} and template_id = ${template.id} and seed = ${body.seed} and quiz_id is null
    order by created_at asc`;
  const last = attempts[attempts.length - 1];
  if (last?.isCorrect) throw badRequest("You already solved this problem. Try a fresh one.");

  const wrongCount = attempts.filter((a) => !a.isCorrect).length;

  const learnerSteps = (body.intermediateSteps ?? []).map((l) => l.trim()).filter(Boolean);
  if (isStepLocalizationEnabled() && learnerSteps.length > 0) {
    return localizeHint({
      userId: user.id,
      aiOk: aiAllowed(user),
      institutionId: activeMemberships(user)[0]?.institutionId ?? null,
      template,
      seed: body.seed,
      steps: learnerSteps,
      originalEq: body.originalEq,
      variable: body.variable,
      lastAnswer: last?.submittedLatex ?? "",
      wrongCount,
    });
  }

  // Server-side think time only: from the signed variantToken's issuedAtMs, or the first recorded attempt
  // on this problem. The client-supplied thinkSeconds is ignored.
  const think = await serverThinkSeconds({
    userId: user.id,
    templateId: template.id,
    seed: body.seed,
    variantToken: body.variantToken,
  });
  const thinkSeconds = think.seconds;
  const stuck = body.stuck === true;
  const quickNudge = body.quickNudge === true;
  const requestWorkedExample = body.requestWorkedExample === true;

  if ((quickNudge || requestWorkedExample) && wrongCount === 0) {
    throw badRequest("Submit an attempt before asking for help.");
  }

  if (quickNudge && wrongCount >= 1) {
    // Productive struggle: a supportive 1-click nudge right after a miss. Deterministic, so it is always
    // available, and it is a method-level question that never contains the answer.
    const submissionId = await markIntervention(user.id, template.id, body.seed, "hint", {});
    await bumpHelp(user.id, template.syllabusCode);
    return Response.json(
      {
        action: "give_socratic_hint",
        hint: fallbackHint(template.methodTags, template.topic),
        submissionId,
        interventionToken: issueInterventionToken({ userId: user.id, templateId: template.id, seed: body.seed, intervention: "hint" }),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  if (stuck) {
    const timer = validateThinkTimer(thinkSeconds);
    if (!timer.ok) {
      return Response.json(
        { action: "think_timer_locked", remainingSeconds: timer.remainingSeconds, error: timer.error },
        { status: 409, headers: { "Cache-Control": "no-store" } },
      );
    }
  } else if (wrongCount === 0) {
    throw badRequest("Submit an attempt before asking for help.");
  }

  const decision = decideCoachingStep({
    attemptNumber: stuck || requestWorkedExample ? Math.max(2, wrongCount) : wrongCount,
    isCorrect: false,
    thinkSeconds,
    requestedStuck: stuck,
    methodTag: body.methodTag,
    whyExplanation: body.whyExplanation,
  });

  if (decision.action === "require_why_gate") {
    return Response.json(
      { action: "require_why_gate", error: decision.error, wordCount: decision.wordCount },
      { status: 422, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (decision.action === "think_timer_locked") {
    return Response.json(
      { action: decision.action, remainingSeconds: decision.remainingSeconds, error: decision.error },
      { status: 409, headers: { "Cache-Control": "no-store" } },
    );
  }

  const variant = await generateVariant(template.templateKey, body.seed);
  const institutionId = activeMemberships(user)[0]?.institutionId ?? null;

  if (decision.action === "give_socratic_hint") {
    const gate = validateWhyGate(body.methodTag, body.whyExplanation);
    if (!gate.ok) {
      return Response.json({ action: "require_why_gate", error: gate.error, wordCount: gate.wordCount }, { status: 422 });
    }
    const cap = await bumpTutorTurn(user.id);
    if (!cap.allowed) {
      return Response.json({ action: "term_cap_reached", error: cap.error }, { status: 429 });
    }
    let raw = "";
    let slotVersions: Record<string, string> = {};
    if (aiAllowed(user)) {
      try {
        const res = await callModelSlot({
          slot: "reasoning",
          institutionId,
          userId: user.id,
          maxTokens: 200,
          systemPrompt:
            "You are a Socratic math coach. Diagnose the likely misconception and ask ONE short guiding question or nudge. " +
            "Never give the final answer, never solve the problem, never grade. Stay under 60 words.",
          userPrompt: [
            `Topic: ${template.topic} — ${template.title}`,
            `Problem: ${variant.prompt}`,
            `Student answer: ${last?.submittedLatex ?? ""}`,
            `Method the student says they used: ${body.methodTag}`,
            `Student's explanation: ${body.whyExplanation}`,
          ].join("\n"),
        });
        raw = res.text;
        slotVersions = res.slotVersionRecord;
      } catch {
        raw = "";
      }
    }
    const hint = sanitizeSocraticHint(raw, variant.answerLatex) || fallbackHint(template.methodTags, template.topic);
    const submissionId = await markIntervention(user.id, template.id, body.seed, "hint", {
      methodTag: body.methodTag,
      whyExplanation: body.whyExplanation,
      slotVersions,
    });
    await bumpHelp(user.id, template.syllabusCode);
    return Response.json(
      {
        action: "give_socratic_hint",
        hint,
        submissionId,
        tutorTurnsRemaining: cap.remaining,
        interventionToken: issueInterventionToken({ userId: user.id, templateId: template.id, seed: body.seed, intervention: "hint" }),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  // show_isomorphic_then_fresh_variant
  const iso = variant.isomorphicExample;
  let steps = iso.steps;
  let slotVersions: Record<string, string> = {};
  if (body.polishWording && aiAllowed(user)) {
    try {
      const res = await callModelSlot({
        slot: "explainer",
        institutionId,
        userId: user.id,
        maxTokens: 400,
        systemPrompt:
          "Rewrite these worked-example steps in clear, simple student language, one step per line. " +
          "Do not change any numbers, do not add steps, never discuss the student's own problem.",
        userPrompt: `Example: ${iso.prompt}\n${iso.steps.join("\n")}`,
      });
      const lines = res.text.split(/\n+/).map((l) => l.replace(/^\s*(?:\d+[.)]|[-*])\s*/, "").trim()).filter(Boolean);
      if (lines.length === iso.steps.length) steps = lines;
      slotVersions = res.slotVersionRecord;
    } catch {
      /* keep the deterministic steps */
    }
  }
  const submissionId = await markIntervention(user.id, template.id, body.seed, "worked_example", { slotVersions });
  await bumpHelp(user.id, template.syllabusCode);
  let next = (body.seed * 1_103_515_245 + 12_345) % MAX_SEED;
  if (next === body.seed || next === variant.isomorphicSeed) next = (next + 7919) % MAX_SEED;
  return Response.json(
    {
      action: "show_isomorphic_then_fresh_variant",
      workedExample: { prompt: iso.prompt, promptLatex: iso.promptLatex, steps, finalAnswerLatex: iso.finalAnswerLatex },
      submissionId,
      freshSeed: next,
      nextIntervention: "worked_example" satisfies Intervention,
      interventionToken: issueInterventionToken({
        userId: user.id,
        templateId: template.id,
        seed: body.seed,
        intervention: "worked_example",
      }),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});
