import crypto from "node:crypto";
import { db } from "@/lib/db";
import { badRequest, forbidden, HttpError } from "@/lib/http";
import { hasOpenProctoredQuiz } from "./access";
import { isMixedSetEnabled } from "./flags";
import { ensureAlgojuaIpTemplatesSeeded, generateVariant, gradeWithSympy } from "./sympy";
import { issueMixedItemToken, verifyMixedItemToken } from "./tokens";
import { MAX_SEED } from "./types";

/**
 * Algojua v5.1 Sprint 3: unlabeled mixed-set method gate.
 *
 * A learner who has reached practiced_with_help (or verified_solo) on >= 3 distinct method families of a
 * confusable cluster, each with >= 1 cold solo attempt, can practise unlabeled problems from that cluster
 * and first decide WHICH method fits. Recognition (method choice) and execution (SymPy answer grade) are
 * graded separately: the method choice never lowers the execution grade, and valid alternative methods in
 * accepted_method_families are never penalised.
 *
 * Zero new tables: reads problem_templates, mastery_records and attempt_submissions; writes
 * attempt_submissions (flow = 'mixed_gate', method_tag, why_explanation).
 */

export const MIXED_CLUSTERS = ["tvm_discounting", "ratios_returns", "equation_types", "cost_of_capital"] as const;
export type MixedCluster = (typeof MIXED_CLUSTERS)[number];

/** Neutral cluster labels shown to the learner (never a method name of a single item). */
export const MIXED_CLUSTER_LABELS: Record<MixedCluster, string> = {
  tvm_discounting: "Time Value & Discounting",
  ratios_returns: "Ratios & Returns",
  equation_types: "Equation Types",
  cost_of_capital: "Cost of Capital",
};

export const REQUIRED_FAMILIES = 3;
export const NOT_SURE = "not_sure";
export const WHY_MAX_CHARS = 280;
/** Method picker fades once recognition over the last 10 mixed items in the cluster is >= 80%. */
export const FADE_WINDOW = 10;
export const FADE_THRESHOLD = 0.8;
/** Escape hatch: cold success < 50% over the last 6 mixed items (needs 6), or 2 consecutive "Not sure". */
export const ESCAPE_WINDOW = 6;
export const ESCAPE_SUCCESS_THRESHOLD = 0.5;

const QUALIFYING_STATES = ["practiced_with_help", "verified_solo"];

const METHOD_LABELS: Record<string, string> = {
  linear_equation: "Linear equation",
  simultaneous_equations: "Simultaneous equations",
  quadratic_equation: "Quadratic equation",
  quadratic_formula: "Quadratic formula",
  factoring: "Factoring",
  completing_the_square: "Completing the square",
  logarithmic_equation: "Logarithmic equation",
  exponential_equation: "Exponential equation",
  compound_interest: "Compound interest",
  annuity_pv: "Present value of an annuity",
  annuity_fv: "Future value of an annuity",
  npv: "Net present value (NPV)",
  irr: "Internal rate of return (IRR)",
  bond_pricing: "Bond pricing",
  macaulay_duration: "Macaulay duration",
  current_ratio: "Current ratio",
  quick_ratio: "Quick ratio",
  inventory_turnover: "Inventory turnover",
  current_yield: "Current yield",
  holding_period_return: "Holding-period return",
  wacc: "Weighted average cost of capital (WACC)",
  capm: "CAPM expected return",
  dividend_growth: "Dividend growth (Gordon) model",
};

/** Human-readable label for a method family slug (never raw snake_case). */
export function methodLabel(family: string): string {
  if (family === NOT_SURE) return "Not sure";
  const known = METHOD_LABELS[family];
  if (known) return known;
  const words = family.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : family;
}

export function isMixedCluster(c: unknown): c is MixedCluster {
  return typeof c === "string" && (MIXED_CLUSTERS as readonly string[]).includes(c);
}

export type MixedAnswerFormat = "number" | "percent" | "pair" | "expression";

export interface MixedClusterStatus {
  cluster: MixedCluster;
  label: string;
  unlocked: boolean;
  qualifiedFamiliesCount: number;
  requiredFamiliesCount: number;
  totalFamiliesCount: number;
}

export interface MethodOption {
  id: string;
  label: string;
}

export type EscapeReason = "low_cold_success" | "consecutive_not_sure";

export interface EscapeHatch {
  triggered: boolean;
  reason?: EscapeReason;
  redirectTemplateId?: string;
}

/** The unlabeled item as sent to the client. Contains no template, topic, title or method labels. */
export interface MixedSetItem {
  itemToken: string;
  cluster: string;
  prompt: string;
  answerFormat: MixedAnswerFormat;
  methodOptions: MethodOption[];
  fadeMethodPrompt: boolean;
  escapeHatch: EscapeHatch;
}

interface ClusterTemplateRow {
  id: string;
  templateKey: string;
  syllabusCode: string;
  tier: string;
  methodFamily: string;
  acceptedMethodFamilies: string[];
  confusableFamilies: string[];
  confusableCluster: string;
}

/**
 * Templates that count for mixed sets: shared engine templates (algojua_ip / nesa_public) that carry a
 * cluster and a method family. personal_upload rows are routing-only and excluded (they are never mapped
 * to a reviewed engine template for mixed sets); private_upload rows are institution content and excluded.
 */
async function clusterTemplates(cluster?: string): Promise<ClusterTemplateRow[]> {
  return db()<ClusterTemplateRow[]>`
    select id, template_key, syllabus_code, tier, method_family, accepted_method_families, confusable_families,
           confusable_cluster
    from problem_templates
    where confusable_cluster is not null
      and method_family is not null
      and tier in ('algojua_ip', 'nesa_public')
      and (${cluster ?? null}::text is null or confusable_cluster = ${cluster ?? null})
    order by confusable_cluster, method_family, id`;
}

/**
 * Unlock status per cluster for this learner. A family qualifies when the learner's mastery state for a
 * template of that family is practiced_with_help or verified_solo AND the learner has >= 1 cold solo
 * attempt on a template of that family (no hint, no isomorphic example, no walkthrough, no intervention).
 */
export async function getMixedClusterStatus(userId: string, cluster?: string): Promise<MixedClusterStatus[]> {
  await ensureAlgojuaIpTemplatesSeeded();
  const templates = await clusterTemplates(cluster);
  const ids = templates.map((t) => t.id);
  const codes = templates.map((t) => t.syllabusCode);

  const mastery = ids.length
    ? await db()<{ syllabusCode: string; state: string }[]>`
        select syllabus_code, state from mastery_records
        where user_id = ${userId} and syllabus_code = any(${codes}::text[])`
    : [];
  const practicedCodes = new Set(mastery.filter((m) => QUALIFYING_STATES.includes(m.state)).map((m) => m.syllabusCode));

  const cold = ids.length
    ? await db()<{ templateId: string }[]>`
        select distinct template_id from attempt_submissions
        where user_id = ${userId}
          and template_id = any(${ids}::text[])
          and quiz_id is null
          and is_correct = true
          and solved_solo = true
          and hint_shown = false
          and isomorphic_shown = false
          and walkthrough_viewed = false
          and intervention = 'none'`
    : [];
  const coldIds = new Set(cold.map((c) => c.templateId));

  const clusters = cluster ? [cluster] : [...MIXED_CLUSTERS];
  const out: MixedClusterStatus[] = [];
  for (const c of clusters) {
    if (!isMixedCluster(c)) continue;
    const members = templates.filter((t) => t.confusableCluster === c);
    const families = new Map<string, { practiced: boolean; cold: boolean }>();
    for (const t of members) {
      const f = families.get(t.methodFamily) ?? { practiced: false, cold: false };
      if (practicedCodes.has(t.syllabusCode)) f.practiced = true;
      if (coldIds.has(t.id)) f.cold = true;
      families.set(t.methodFamily, f);
    }
    const qualified = [...families.values()].filter((f) => f.practiced && f.cold).length;
    out.push({
      cluster: c,
      label: MIXED_CLUSTER_LABELS[c],
      unlocked: qualified >= REQUIRED_FAMILIES && families.size >= REQUIRED_FAMILIES,
      qualifiedFamiliesCount: qualified,
      requiredFamiliesCount: REQUIRED_FAMILIES,
      totalFamiliesCount: families.size,
    });
  }
  return out;
}

/** Families of the cluster the learner has qualified on (practiced + cold solo). */
async function qualifiedFamilies(userId: string, templates: ClusterTemplateRow[]): Promise<Set<string>> {
  const ids = templates.map((t) => t.id);
  if (!ids.length) return new Set();
  const rows = await db()<{ methodFamily: string }[]>`
    select distinct t.method_family
    from problem_templates t
    where t.id = any(${ids}::text[])
      and exists (
        select 1 from mastery_records m
        where m.user_id = ${userId} and m.syllabus_code = t.syllabus_code
          and m.state in ('practiced_with_help', 'verified_solo'))
      and exists (
        select 1 from attempt_submissions a
        where a.user_id = ${userId} and a.template_id = t.id and a.quiz_id is null
          and a.is_correct = true and a.solved_solo = true
          and a.hint_shown = false and a.isomorphic_shown = false and a.walkthrough_viewed = false
          and a.intervention = 'none')`;
  return new Set(rows.map((r) => r.methodFamily));
}

interface MixedHistoryRow {
  templateId: string;
  methodTag: string | null;
  isCorrect: boolean;
  accepted: string[];
  createdAt: Date;
}

/** Recent mixed_gate attempts of this learner in this cluster, newest first. */
async function mixedHistory(userId: string, cluster: string, limit: number): Promise<MixedHistoryRow[]> {
  return db()<MixedHistoryRow[]>`
    select a.template_id, a.method_tag, a.is_correct, t.accepted_method_families as accepted, a.created_at
    from attempt_submissions a
    join problem_templates t on t.id = a.template_id
    where a.user_id = ${userId} and a.flow = 'mixed_gate' and t.confusable_cluster = ${cluster}
    order by a.created_at desc, a.id desc
    limit ${limit}`;
}

/** Pure: fade the method picker when >= 10 recent mixed items exist and >= 80% recognised the method. */
export function computeFade(history: { methodTag: string | null; accepted: string[] }[]): boolean {
  const window = history.slice(0, FADE_WINDOW);
  if (window.length < FADE_WINDOW) return false;
  const right = window.filter((h) => h.methodTag !== null && h.methodTag !== NOT_SURE && h.accepted.includes(h.methodTag)).length;
  return right / window.length >= FADE_THRESHOLD;
}

/** Pure: escape hatch from the most recent mixed items (newest first). */
export function computeEscape(
  history: { templateId: string; methodTag: string | null; isCorrect: boolean }[],
): { triggered: boolean; reason?: EscapeReason; templateId?: string } {
  if (history.length >= 2 && history[0].methodTag === NOT_SURE && history[1].methodTag === NOT_SURE) {
    return { triggered: true, reason: "consecutive_not_sure", templateId: history[0].templateId };
  }
  const window = history.slice(0, ESCAPE_WINDOW);
  if (window.length >= ESCAPE_WINDOW) {
    const success = window.filter((h) => h.isCorrect).length / window.length;
    if (success < ESCAPE_SUCCESS_THRESHOLD) {
      const failed = window.find((h) => !h.isCorrect) ?? window[0];
      return { triggered: true, reason: "low_cold_success", templateId: failed.templateId };
    }
  }
  return { triggered: false };
}

async function learnerState(userId: string, cluster: string): Promise<{ fade: boolean; escape: EscapeHatch; lastTemplateId: string | null }> {
  // Fade looks only at items where the method picker was shown (a method was recorded), so faded items,
  // which record no method, neither keep nor undo the fade by themselves.
  const history = await mixedHistory(userId, cluster, 60);
  const esc = computeEscape(history);
  const escape: EscapeHatch = esc.triggered
    ? { triggered: true, reason: esc.reason, redirectTemplateId: esc.templateId }
    : { triggered: false };
  return { fade: computeFade(history.filter((h) => h.methodTag !== null)), escape, lastTemplateId: history[0]?.templateId ?? null };
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 4 shuffled options: correct family + 2 confusable families from the cluster + "Not sure". */
export function buildMethodOptions(t: { methodFamily: string; acceptedMethodFamilies: string[]; confusableFamilies: string[] }, clusterFamilies: string[]): MethodOption[] {
  const accepted = new Set([t.methodFamily, ...t.acceptedMethodFamilies]);
  const pool = [...new Set([...t.confusableFamilies, ...clusterFamilies])].filter((f) => !accepted.has(f));
  const distractors = shuffle(pool).slice(0, 2);
  return shuffle([t.methodFamily, ...distractors, NOT_SURE]).map((id) => ({ id, label: methodLabel(id) }));
}

export function answerFormatFor(canonicalExpr: string, answerKind: string | undefined): MixedAnswerFormat {
  const c = canonicalExpr.trim();
  if (c.startsWith("(") || c.startsWith("[")) return "pair";
  if (answerKind === "percent") return "percent";
  if (/^[-+]?\d+(\.\d+)?(\s*\/\s*\d+(\.\d+)?)?$/.test(c)) return "number";
  return "expression";
}

export class MixedSetLockedError extends HttpError {
  constructor(public status_: MixedClusterStatus) {
    super(403, "This mixed set is still locked.", "mixed_set_locked");
  }
}

/**
 * Build one unlabeled mixed-set item from an unlocked cluster. Picks a random qualified family, avoiding
 * the learner's last mixed template in the cluster when possible.
 */
export async function generateMixedSetItem(userId: string, cluster: string): Promise<MixedSetItem> {
  if (!isMixedCluster(cluster)) throw badRequest("Unknown mixed-set cluster.");
  await ensureAlgojuaIpTemplatesSeeded();
  const [status] = await getMixedClusterStatus(userId, cluster);
  if (!status?.unlocked) throw new MixedSetLockedError(status);

  const templates = await clusterTemplates(cluster);
  const qualified = await qualifiedFamilies(userId, templates);
  const state = await learnerState(userId, cluster);

  let candidates = templates.filter((t) => qualified.has(t.methodFamily));
  if (!candidates.length) candidates = templates;
  const notLast = candidates.filter((t) => t.id !== state.lastTemplateId);
  const pool = notLast.length ? notLast : candidates;
  const pick = pool[crypto.randomInt(pool.length)];
  const seed = crypto.randomInt(1, MAX_SEED);
  const variant = await generateVariant(pick.templateKey, seed);

  const itemToken = issueMixedItemToken({
    userId,
    cluster,
    templateId: pick.id,
    templateKey: pick.templateKey,
    seed,
    methodFamily: pick.methodFamily,
    acceptedMethodFamilies: pick.acceptedMethodFamilies.length ? pick.acceptedMethodFamilies : [pick.methodFamily],
    fadeMethodPrompt: state.fade,
  });

  const clusterFamilies = [...new Set(templates.map((t) => t.methodFamily))];
  return {
    itemToken,
    cluster: MIXED_CLUSTER_LABELS[cluster],
    prompt: variant.mixedPromptLatex || variant.mixedPrompt || variant.promptLatex || variant.prompt,
    answerFormat: answerFormatFor(variant.canonicalExpr, variant.answerKind),
    methodOptions: state.fade ? [] : buildMethodOptions(pick, clusterFamilies),
    fadeMethodPrompt: state.fade,
    escapeHatch: state.escape,
  };
}

export interface MixedGateGrade {
  recognitionCorrect: boolean | null;
  executionCorrect: boolean;
  acceptedMethods: MethodOption[];
  alternativeMethodAccepted: boolean;
  feedback: { recognition: string; execution: string };
  escapeHatch: EscapeHatch;
  fadeMethodPrompt: boolean;
  submissionId: string;
}

/**
 * Grade a mixed-set attempt: recognition and execution separately. Records the attempt in
 * attempt_submissions with flow = 'mixed_gate'.
 */
export async function gradeMixedGateAttempt(input: {
  userId: string;
  itemToken: unknown;
  submittedLatex: string;
  methodTag?: string | null;
  whyExplanation?: string | null;
}): Promise<MixedGateGrade> {
  if (!isMixedSetEnabled()) throw new HttpError(404, "Mixed sets are not available.", "mixed_set_disabled");
  const tok = verifyMixedItemToken(input.itemToken, { userId: input.userId });
  if (!tok) throw badRequest("This mixed-set item is invalid, belongs to another session, or has expired.");
  if (await hasOpenProctoredQuiz(input.userId)) {
    throw forbidden("Practice grading is disabled while a proctored quiz is open. Submit quiz answers in the quiz.");
  }
  await ensureAlgojuaIpTemplatesSeeded();
  const [tpl] = await db()<{ id: string; templateKey: string; tier: string; cluster: string | null }[]>`
    select id, template_key, tier, confusable_cluster as cluster from problem_templates where id = ${tok.templateId}`;
  if (!tpl || tpl.templateKey !== tok.templateKey || tpl.cluster !== tok.cluster) throw badRequest("This mixed-set item is no longer available.");
  if (tpl.tier === "personal_upload") throw badRequest("Personal uploads are never graded.");

  const methodTag = input.methodTag?.trim() || null;
  if (methodTag && !/^[a-z0-9_]{1,80}$/.test(methodTag)) throw badRequest("Unknown method choice.");
  if (!tok.fadeMethodPrompt && !methodTag) throw badRequest("Choose which method fits this problem first.");
  const why = input.whyExplanation?.trim().slice(0, WHY_MAX_CHARS) || null;

  const variant = await generateVariant(tok.templateKey, tok.seed);
  const grade = await gradeWithSympy(input.submittedLatex, variant.canonicalExpr, variant.tolerance, variant.answerKind);
  const executionCorrect = grade.isCorrect;

  const accepted = tok.acceptedMethodFamilies.length ? tok.acceptedMethodFamilies : [tok.methodFamily];
  let recognitionCorrect: boolean | null;
  if (!methodTag && tok.fadeMethodPrompt) recognitionCorrect = null;
  else if (!methodTag || methodTag === NOT_SURE) recognitionCorrect = false;
  else recognitionCorrect = accepted.includes(methodTag);
  const alternativeMethodAccepted =
    recognitionCorrect === true && methodTag !== null && methodTag !== tok.methodFamily;

  const sql = db();
  const submissionId = await sql.begin(async (tx) => {
    // One recorded grade per issued item: serialize on (user, template, seed) and refuse replays.
    await tx`select pg_advisory_xact_lock(hashtext(${`v51-mixed:${input.userId}:${tok.templateId}:${tok.seed}`}))`;
    const [{ n: prior }] = await tx<{ n: number }[]>`
      select count(*)::int as n from attempt_submissions
      where user_id = ${input.userId} and template_id = ${tok.templateId} and seed = ${tok.seed}
        and flow = 'mixed_gate' and quiz_id is null`;
    if (prior > 0) throw new HttpError(409, "This mixed-set item was already graded. Load the next problem.", "already_graded");
    const [{ n: priorSameSeed }] = await tx<{ n: number }[]>`
      select count(*)::int as n from attempt_submissions
      where user_id = ${input.userId} and template_id = ${tok.templateId} and seed = ${tok.seed} and quiz_id is null`;
    const [row] = await tx<{ id: string }[]>`
      insert into attempt_submissions
        (user_id, template_id, seed, attempt_number, submitted_latex, normalized_expr, is_correct, method_tag,
         why_explanation, solved_solo, flow)
      values (${input.userId}, ${tok.templateId}, ${tok.seed}, ${priorSameSeed + 1}, ${input.submittedLatex},
              ${grade.normalizedExpr ?? null}, ${executionCorrect}, ${methodTag}, ${why}, ${executionCorrect}, 'mixed_gate')
      returning id`;
    return row.id;
  });

  const state = await learnerState(input.userId, tok.cluster);

  const recognitionText =
    recognitionCorrect === null
      ? "Method recognition: not asked this time"
      : recognitionCorrect
        ? alternativeMethodAccepted
          ? `Method recognition: Right (${methodLabel(methodTag!)} is a valid method here)`
          : "Method recognition: Right"
        : methodTag === NOT_SURE
          ? "Method recognition: Not sure"
          : "Method recognition: Not quite";
  return {
    recognitionCorrect,
    executionCorrect,
    acceptedMethods: accepted.map((id) => ({ id, label: methodLabel(id) })),
    alternativeMethodAccepted,
    feedback: {
      recognition: recognitionText,
      execution: executionCorrect ? "SymPy execution: Right" : "SymPy execution: Not quite",
    },
    escapeHatch: state.escape,
    fadeMethodPrompt: state.fade,
    submissionId,
  };
}
