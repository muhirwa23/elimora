import crypto from "node:crypto";
import { db } from "@/lib/db";
import { hasOpenProctoredQuiz } from "./access";
import { isPrereqTuneupEnabled } from "./flags";
import { generateVariant, listEngineTemplates } from "./sympy";
import { issueTuneupToken, issueVariantToken, verifyTuneupToken, type TuneupTokenPayload } from "./tokens";
import { MAX_SEED, type IsomorphicExample, type PublicVariant } from "./types";

/**
 * Algojua v5.1 Sprint 2: 1-hop prerequisite tune-up.
 *
 * After 2 failed attempts on a target template B within a rolling 7 days, and only when B lists 1-2
 * prerequisites, offer an optional "Quick 2-min tune-up on {A} so {B} clicks": A's worked example, one
 * fresh solo on A (attempt_submissions.flow = 'micro_repair'), then a fresh seed of B.
 *
 * Storage uses existing tables only (zero new tables):
 * - attempt_submissions.flow = 'micro_repair' marks the solo on A.
 * - solo_outcomes rows whose topic is a reserved marker record the lifecycle:
 *     prereq_tuneup:offered:<B>  (intervention = the failed B attempt that triggered the offer)
 *     prereq_tuneup:skipped:<B>  (7-day cooldown)
 *     prereq_tuneup:passed:<B>   (intervention = the correct micro_repair solo on A)
 *     prereq_tuneup:failed:<B>   (intervention = the incorrect micro_repair solo on A)
 *     prereq_tuneup:returned:<B> (intervention = micro_repair solo on A, fresh solo = return attempt on B)
 *   Marker rows never carry solved_fresh_solo, and reporting queries exclude the reserved prefix.
 */

export const TUNEUP_FLOWS = ["practice", "micro_repair", "mixed_gate", "daily_cold"] as const;
export type TuneupFlow = (typeof TUNEUP_FLOWS)[number];

export const TUNEUP_TOPIC_PREFIX = "prereq_tuneup:";
export const TUNEUP_FAILS_REQUIRED = 2;
export const TUNEUP_FAIL_WINDOW_DAYS = 7;
export const TUNEUP_DAILY_LIMIT_HOURS = 24;
export const TUNEUP_SKIP_COOLDOWN_DAYS = 7;

export type TuneupMarker = "offered" | "skipped" | "passed" | "failed" | "returned";

export function tuneupMarkerTopic(marker: TuneupMarker, targetTemplateId: string): string {
  return `${TUNEUP_TOPIC_PREFIX}${marker}:${targetTemplateId}`;
}

export function tuneupCopy(prereqTitle: string, targetTitle: string): string {
  return `Quick 2-min tune-up on ${prereqTitle} so ${targetTitle} clicks`;
}

export interface PrereqCandidate {
  id: string;
  title: string;
  methodFamily: string | null;
  acceptedMethodFamilies: string[];
  methodTags: string[];
  topic: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/**
 * Pure selection: misconception_tag only chooses WHICH listed prerequisite to offer. It never triggers
 * a tune-up. With 2 prerequisites, pick the one the tag names (its id, method family, accepted method
 * families or method tags); otherwise prerequisite_ids[0].
 */
export function selectPrerequisite(candidates: PrereqCandidate[], misconceptionTag?: string | null): PrereqCandidate | null {
  if (candidates.length === 0) return null;
  const tag = misconceptionTag ? norm(misconceptionTag) : "";
  if (tag && candidates.length > 1) {
    const tagTokens = new Set(tag.split("_").filter((w) => w.length >= 3));
    let best: { c: PrereqCandidate; score: number } | null = null;
    for (const c of candidates) {
      const names = [c.id, c.methodFamily ?? "", ...c.acceptedMethodFamilies, ...c.methodTags].map(norm).filter((n) => n.length >= 3);
      let score = 0;
      for (const n of names) {
        if (tag === n) score = Math.max(score, 100);
        else if (tag.includes(n)) score = Math.max(score, 50 + n.length);
        // Shared distinctive words, e.g. "quadratic_formula_error" ~ "quadratic_equation".
        const shared = n.split("_").filter((w) => w.length >= 3 && tagTokens.has(w)).length;
        if (shared) score = Math.max(score, 10 + shared);
      }
      if (score > 0 && (!best || score > best.score)) best = { c, score };
    }
    if (best) return best.c;
  }
  return candidates[0];
}

export interface TuneupHistory {
  failedAttempts7d: number;
  offeredWithin24h: boolean;
  skippedWithin7d: boolean;
  passedBefore: boolean;
}

export interface TuneupDecisionInput {
  enabled: boolean;
  proctored: boolean;
  flow: TuneupFlow;
  prerequisiteCount: number;
  history: TuneupHistory;
}

export interface TuneupDecision {
  eligible: boolean;
  fallback?: "walkthrough";
  reason: string;
}

/** Pure trigger + hard-limit rules, in priority order. */
export function decideTuneup(input: TuneupDecisionInput): TuneupDecision {
  if (!input.enabled) return { eligible: false, reason: "disabled" };
  if (input.proctored) return { eligible: false, reason: "proctored_quiz_open" };
  // Max 1 hop: never chain A -> A0 while the learner is inside a micro-repair on a prerequisite.
  if (input.flow === "micro_repair") return { eligible: false, reason: "inside_micro_repair" };
  if (input.prerequisiteCount < 1) return { eligible: false, reason: "no_prerequisites" };
  if (input.history.failedAttempts7d < TUNEUP_FAILS_REQUIRED) return { eligible: false, reason: "fewer_than_2_failures_in_7_days" };
  if (input.history.passedBefore) return { eligible: false, fallback: "walkthrough", reason: "already_tuned_up" };
  if (input.history.skippedWithin7d) return { eligible: false, reason: "skip_cooldown" };
  if (input.history.offeredWithin24h) return { eligible: false, reason: "daily_limit" };
  return { eligible: true, reason: "eligible" };
}

interface TargetRow {
  id: string;
  title: string;
  topic: string;
  templateKey: string;
  tier: string;
  prerequisiteIds: string[];
}

async function loadTarget(templateId: string): Promise<TargetRow | null> {
  const [row] = await db()<TargetRow[]>`
    select id, title, topic, template_key, tier, prerequisite_ids from problem_templates where id = ${templateId}`;
  return row ?? null;
}

/** The 1-2 listed prerequisites that exist as templates (in listed order). */
async function loadPrerequisites(target: TargetRow): Promise<PrereqCandidate[]> {
  const ids = [...new Set(target.prerequisiteIds ?? [])].filter((p) => p && p !== target.id).slice(0, 2);
  if (!ids.length) return [];
  const rows = await db()<PrereqCandidate[]>`
    select id, title, method_family, accepted_method_families, method_tags, topic
    from problem_templates where id = any(${ids}::text[]) and tier <> 'personal_upload'`;
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is PrereqCandidate => !!r);
}

type SqlLike = ReturnType<typeof db>;

async function loadHistory(userId: string, targetId: string, sql: SqlLike = db()): Promise<TuneupHistory> {
  const [fails] = await sql<{ n: number }[]>`
    select count(*)::int as n from attempt_submissions
    where user_id = ${userId} and template_id = ${targetId} and not is_correct and quiz_id is null
      and flow <> 'micro_repair' and created_at > now() - make_interval(days => ${TUNEUP_FAIL_WINDOW_DAYS})`;
  const markers = await sql<{ topic: string; recent24h: boolean; recent7d: boolean }[]>`
    select topic,
           created_at > now() - make_interval(hours => ${TUNEUP_DAILY_LIMIT_HOURS}) as recent24h,
           created_at > now() - make_interval(days => ${TUNEUP_SKIP_COOLDOWN_DAYS}) as recent7d
    from solo_outcomes
    where user_id = ${userId}
      and topic in (${tuneupMarkerTopic("offered", targetId)}, ${tuneupMarkerTopic("skipped", targetId)},
                    ${tuneupMarkerTopic("passed", targetId)})`;
  return {
    failedAttempts7d: fails?.n ?? 0,
    offeredWithin24h: markers.some((m) => m.topic === tuneupMarkerTopic("offered", targetId) && m.recent24h),
    skippedWithin7d: markers.some((m) => m.topic === tuneupMarkerTopic("skipped", targetId) && m.recent7d),
    passedBefore: markers.some((m) => m.topic === tuneupMarkerTopic("passed", targetId)),
  };
}

export interface TuneupOffer {
  targetTemplateId: string;
  targetTitle: string;
  prereqTemplateId: string;
  prereqTitle: string;
  copy: string;
  tuneupToken: string;
  workedExample: IsomorphicExample;
  freshSoloVariant: PublicVariant & { variantToken: string };
  freshSoloVariantToken: string;
}

export interface TuneupEvaluation extends TuneupDecision {
  offer?: TuneupOffer;
}

function randomSeed(): number {
  return crypto.randomInt(1, MAX_SEED);
}

async function buildOffer(userId: string, target: TargetRow, prereq: PrereqCandidate, offeredAt: number): Promise<TuneupOffer> {
  const [prereqRow] = await db()<{ templateKey: string; syllabusCode: string; subject: PublicVariant["subject"]; topic: string; title: string }[]>`
    select template_key, syllabus_code, subject, topic, title from problem_templates where id = ${prereq.id}`;
  const exampleSeed = randomSeed();
  let soloSeed = randomSeed();
  const example = await generateVariant(prereqRow.templateKey, exampleSeed);
  if (soloSeed === exampleSeed || soloSeed === example.isomorphicSeed) soloSeed = (soloSeed + 7919) % MAX_SEED;
  const solo = soloSeed === exampleSeed ? example : await generateVariant(prereqRow.templateKey, soloSeed);
  const freshSoloVariantToken = issueVariantToken({ userId, templateId: prereq.id, seed: solo.seed });
  return {
    targetTemplateId: target.id,
    targetTitle: target.title,
    prereqTemplateId: prereq.id,
    prereqTitle: prereq.title,
    copy: tuneupCopy(prereq.title, target.title),
    tuneupToken: issueTuneupToken({ userId, targetTemplateId: target.id, prereqTemplateId: prereq.id, offeredAt }),
    // A's worked example: a similar problem with different numbers, fully worked (shown on purpose).
    workedExample: example.isomorphicExample,
    freshSoloVariant: {
      templateId: prereq.id,
      templateKey: solo.templateKey,
      syllabusCode: solo.syllabusCode,
      subject: solo.subject,
      topic: solo.topic,
      title: solo.title,
      seed: solo.seed,
      prompt: solo.prompt,
      promptLatex: solo.promptLatex,
      unit: solo.unit,
      methodTags: solo.methodTags,
      isomorphicSeed: solo.isomorphicSeed,
      variantToken: freshSoloVariantToken,
    },
    freshSoloVariantToken,
  };
}

/**
 * Evaluate (and, when record is true and eligible, record) a tune-up offer for (userId, B).
 * Serialized per (user, B) with an advisory lock so concurrent failures cannot double-offer.
 */
export async function evaluateTuneup(input: {
  userId: string;
  targetTemplateId: string;
  misconceptionTag?: string | null;
  flow?: TuneupFlow;
  /** Record the offer (starts the 24 h per-B limit). */
  record?: boolean;
  /** The failed attempt on B that triggered the offer, if known. */
  triggerSubmissionId?: string | null;
}): Promise<TuneupEvaluation> {
  const flow = input.flow ?? "practice";
  const enabled = isPrereqTuneupEnabled();
  if (!enabled) return { eligible: false, reason: "disabled" };
  const target = await loadTarget(input.targetTemplateId);
  if (!target) return { eligible: false, reason: "template_not_found" };
  const proctored = await hasOpenProctoredQuiz(input.userId);
  const prereqs = flow === "micro_repair" || proctored ? [] : await loadPrerequisites(target);

  const sql = db();
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${`v51-tuneup:${input.userId}:${target.id}`}, 0))`;
    const history = await loadHistory(input.userId, target.id, tx as unknown as SqlLike);
    const decision = decideTuneup({ enabled, proctored, flow, prerequisiteCount: prereqs.length, history });
    if (!decision.eligible) return decision;
    const chosen = selectPrerequisite(prereqs, input.misconceptionTag)!;
    const engineKeys = new Set((await listEngineTemplates()).map((t) => t.templateKey));
    const [pk] = await tx<{ templateKey: string }[]>`select template_key from problem_templates where id = ${chosen.id}`;
    if (!pk || !engineKeys.has(pk.templateKey)) return { eligible: false, reason: "prerequisite_not_gradable" };
    const offeredAt = Date.now();
    if (input.record !== false) {
      await tx`
        insert into solo_outcomes (user_id, topic, proctored)
        values (${input.userId}, ${tuneupMarkerTopic("offered", target.id)}, false)`;
    }
    return { ...decision, offer: await buildOffer(input.userId, target, chosen, offeredAt) };
  }) as Promise<TuneupEvaluation>;
}

/** Record a Skip for (userId, B): suppresses offers for B for 7 full days. */
export async function recordTuneupSkip(userId: string, targetTemplateId: string): Promise<{ recorded: boolean; reason?: string }> {
  if (!isPrereqTuneupEnabled()) return { recorded: false, reason: "disabled" };
  const target = await loadTarget(targetTemplateId);
  if (!target) return { recorded: false, reason: "template_not_found" };
  await db()`
    insert into solo_outcomes (user_id, topic, proctored)
    values (${userId}, ${tuneupMarkerTopic("skipped", target.id)}, false)`;
  return { recorded: true };
}

/** The micro-repair solo on A recorded for this offer (same user, A, flow micro_repair, after offeredAt). */
async function findMicroRepair(userId: string, token: TuneupTokenPayload): Promise<{ id: string; isCorrect: boolean } | null> {
  const [row] = await db()<{ id: string; isCorrect: boolean }[]>`
    select id, is_correct from attempt_submissions
    where user_id = ${userId} and template_id = ${token.prereqTemplateId} and flow = 'micro_repair' and quiz_id is null
      and created_at >= to_timestamp(${token.offeredAt} / 1000.0) - interval '5 seconds'
    order by created_at desc limit 1`;
  return row ?? null;
}

/** Record the outcome of the one fresh solo on prerequisite A. */
export async function recordMicroRepairResult(input: {
  userId: string;
  token: TuneupTokenPayload;
  submissionId: string;
  passed: boolean;
}): Promise<void> {
  await db()`
    insert into solo_outcomes (user_id, topic, intervention_submission_id, proctored)
    values (${input.userId}, ${tuneupMarkerTopic(input.passed ? "passed" : "failed", input.token.targetTemplateId)},
            ${input.submissionId}, false)`;
}

export interface ReturnProblem {
  targetTemplateId: string;
  targetTitle: string;
  seed: number;
  variant: PublicVariant & { variantToken: string };
  variantToken: string;
  /** Echo of the verified tune-up token; send it back with the return attempt on B. */
  interventionToken: string;
  tuneupPassed: boolean;
}

/** Fresh seed of B for the return attempt, plus the signed token linking it to the tune-up on A. */
export async function prepareReturn(userId: string, tuneupToken: unknown, returnSeed?: number | null): Promise<ReturnProblem | null> {
  const token = verifyTuneupToken(tuneupToken, { userId });
  if (!token) return null;
  const target = await loadTarget(token.targetTemplateId);
  if (!target) return null;
  const micro = await findMicroRepair(userId, token);
  let seed = typeof returnSeed === "number" && Number.isInteger(returnSeed) && returnSeed >= 0 && returnSeed <= MAX_SEED ? returnSeed : randomSeed();
  // A fresh seed: never reuse a seed the learner already attempted on B.
  const used = await db()<{ seed: number }[]>`
    select distinct seed from attempt_submissions where user_id = ${userId} and template_id = ${target.id}`;
  const usedSet = new Set(used.map((u) => u.seed));
  for (let i = 0; i < 50 && usedSet.has(seed); i++) seed = (seed * 1_103_515_245 + 12_345 + 7919) % MAX_SEED;
  if (usedSet.has(seed)) seed = randomSeed();
  const v = await generateVariant(target.templateKey, seed);
  const variantToken = issueVariantToken({ userId, templateId: target.id, seed: v.seed });
  return {
    targetTemplateId: target.id,
    targetTitle: target.title,
    seed: v.seed,
    variant: {
      templateId: target.id,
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
      variantToken,
    },
    variantToken,
    interventionToken: tuneupToken as string,
    tuneupPassed: !!micro?.isCorrect,
  };
}

/**
 * Link the return attempt on B to the tune-up solo on A in solo_outcomes. Only links when the token is
 * valid for this user and B, and a micro-repair solo on A was recorded for this offer.
 */
export async function linkReturnAttempt(input: {
  userId: string;
  templateId: string;
  submissionId: string;
  isCorrect: boolean;
  tuneupToken?: unknown;
  interventionToken?: unknown;
}): Promise<{ id: string; solvedFreshSolo: boolean; tuneupPassed: boolean } | null> {
  if (!isPrereqTuneupEnabled()) return null;
  const token =
    verifyTuneupToken(input.tuneupToken, { userId: input.userId, targetTemplateId: input.templateId }) ??
    verifyTuneupToken(input.interventionToken, { userId: input.userId, targetTemplateId: input.templateId });
  if (!token) return null;
  const micro = await findMicroRepair(input.userId, token);
  if (!micro) return null;
  const sql = db();
  const [o] = await sql<{ id: string }[]>`
    insert into solo_outcomes (user_id, topic, intervention_submission_id, fresh_solo_submission_id, solved_fresh_solo, proctored)
    select ${input.userId}, ${tuneupMarkerTopic("returned", token.targetTemplateId)}, ${micro.id}, ${input.submissionId},
           ${input.isCorrect}, false
    where not exists (
      select 1 from solo_outcomes
      where user_id = ${input.userId} and topic = ${tuneupMarkerTopic("returned", token.targetTemplateId)}
        and fresh_solo_submission_id = ${input.submissionId})
    returning id`;
  return o ? { id: o.id, solvedFreshSolo: input.isCorrect, tuneupPassed: micro.isCorrect } : null;
}

/** After a failed practice attempt on B: the offer to show, or the walkthrough fallback. */
export async function tuneupAfterFailedAttempt(input: {
  userId: string;
  templateId: string;
  flow: TuneupFlow;
  submissionId: string;
  misconceptionTag?: string | null;
}): Promise<{ tuneupOffer?: TuneupOffer; tuneupFallback?: "walkthrough"; tuneupReason?: string }> {
  if (!isPrereqTuneupEnabled()) return {};
  const r = await evaluateTuneup({
    userId: input.userId,
    targetTemplateId: input.templateId,
    misconceptionTag: input.misconceptionTag,
    flow: input.flow,
    record: true,
    triggerSubmissionId: input.submissionId,
  });
  if (r.eligible && r.offer) return { tuneupOffer: r.offer, tuneupReason: r.reason };
  if (r.fallback === "walkthrough") return { tuneupFallback: "walkthrough", tuneupReason: r.reason };
  return {};
}
