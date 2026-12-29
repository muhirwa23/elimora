/** Algojua v4 shared types: parametric templates, variants and deterministic grading. */

export type V4Subject = "math" | "physics" | "economics" | "accounting" | "statistics" | "cs";
export type V4Tier = "algojua_ip" | "private_upload" | "nesa_public" | "personal_upload";

/**
 * Canonical track slugs: school tracks, general quantitative skill tracks, and regional school tracks
 * (regional ones are only ever listed as unverified until a teacher reviews them).
 */
export const TRACK_TAGS = [
  "nesa-s6",
  "igcse-0580",
  "ib-aa-sl",
  "university-stem",
  "quant-finance",
  "accounting-ratios",
] as const;
export const UNVERIFIED_TRACK_TAGS = ["kcse-math", "uneb-math", "waec-math"] as const;
export type TrackTag = (typeof TRACK_TAGS)[number] | (typeof UNVERIFIED_TRACK_TAGS)[number];

/** Intervention recorded on an attempt (attempt_submissions.intervention). */
export type Intervention = "none" | "hint" | "worked_example" | "walkthrough";

/** Whether an answer is a plain number/expression or a percentage (percent answers accept a trailing %). */
export type AnswerKind = "number" | "percent";
export type MasteryState = "not_started" | "practiced_with_help" | "verified_solo";

export const V4_SUBJECTS: readonly V4Subject[] = ["math", "physics", "economics", "accounting", "statistics", "cs"];

/** Largest seed accepted by the engine (fits a Postgres integer and Python). */
export const MAX_SEED = 2_147_483_647;

/** Metadata of a Tier-A template as reported by the Python engine. */
export interface EngineTemplate {
  templateKey: string;
  syllabusCode: string;
  subject: V4Subject;
  topic: string;
  title: string;
  methodTags: string[];
  difficulty: number;
  tier: "algojua_ip";
  isProof: boolean;
  trackTags: string[];
  unverifiedTrackTags: string[];
  /** v5.1: canonical method slug (e.g. "compound_interest"). */
  methodFamily?: string | null;
  /** v5.1: method families that validly solve this template (always includes methodFamily when set). */
  acceptedMethodFamilies?: string[];
  /** v5.1: one of tvm_discounting, ratios_returns, equation_types, cost_of_capital. */
  confusableCluster?: string | null;
  /** v5.1: other method families in the same cluster that learners confuse with this one. */
  confusableFamilies?: string[];
  /** v5.1: at most 2 upstream template keys. */
  prerequisiteIds?: string[];
}

/** Alias used by the v5.1 template metadata sync. */
export type EngineTemplateMeta = EngineTemplate;

/** A worked example with different numbers but the same method. Server-side only. */
export interface IsomorphicExample {
  seed: number;
  prompt: string;
  promptLatex: string;
  steps: string[];
  finalAnswerLatex: string;
}

/**
 * Learn-Then-Prove novice walkthrough built from the isomorphic worked example. Server-side form
 * INCLUDING the completion answer key.
 */
export interface EngineWalkthrough {
  isomorphicSeed: number;
  conceptLines: string[];
  workedExample: IsomorphicExample;
  completionPrompt: string;
  completionPromptLatex: string;
  completionUnit: string | null;
  completionAnswerKind: AnswerKind;
  completionAnswerExpr: string;
  completionAnswerLatex: string;
  completionTolerance: number;
}

/** Walkthrough as shown to a novice: concept, fully worked similar problem, 1-step completion prompt. No answer keys. */
export interface PublicWalkthrough {
  conceptLines: string[];
  workedExample: IsomorphicExample;
  completionPrompt: string;
  completionPromptLatex: string;
  completionUnit: string | null;
  /** The completion is derived from the worked example, whose solution is shown on screen 2. */
  isomorphicSeed: number;
}

/** Full variant from the engine, INCLUDING the answer key. Never send this to the client. */
export interface EngineVariant {
  templateKey: string;
  syllabusCode: string;
  subject: V4Subject;
  topic: string;
  title: string;
  seed: number;
  prompt: string;
  promptLatex: string;
  /** v5.1: method-neutral stem used only inside unlabeled mixed sets (never names the method). */
  mixedPrompt?: string;
  mixedPromptLatex?: string;
  unit: string | null;
  methodTags: string[];
  canonicalExpr: string;
  answerLatex: string;
  tolerance: number;
  isomorphicSeed: number;
  isomorphicExample: IsomorphicExample;
  trackTags: string[];
  unverifiedTrackTags: string[];
  answerKind: AnswerKind;
  walkthrough: EngineWalkthrough;
}

/** What a student may see of a variant: no canonical answer, no worked-example solution. */
export interface PublicVariant {
  templateId: string;
  templateKey: string;
  syllabusCode: string;
  subject: V4Subject;
  topic: string;
  title: string;
  seed: number;
  prompt: string;
  promptLatex: string;
  unit: string | null;
  methodTags: string[];
  isomorphicSeed: number;
}

/** A problem_templates row as returned by GET /api/v4/templates. */
export interface TemplateSummary {
  id: string;
  syllabusCode: string;
  subject: V4Subject;
  topic: string;
  title: string;
  tier: V4Tier;
  institutionId: string | null;
  /** Set only for tier = personal_upload (learner-owned private study list / upload). */
  ownerUserId: string | null;
  templateKey: string;
  difficulty: number;
  methodTags: string[];
  isProof: boolean;
  trackTags: string[];
  unverifiedTrackTags: string[];
}

/** Result of SymPy equivalence grading (engine side, includes the canonical LaTeX). */
export interface EngineGrade {
  isCorrect: boolean;
  normalizedExpr: string | null;
  canonicalLatex: string;
  reason: string;
}

/** Grade returned to the student. Deliberately omits the canonical answer. */
export interface PublicGrade {
  isCorrect: boolean;
  normalizedExpr: string | null;
  reason: string;
}
