import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { db } from "@/lib/db";
import type {
  AnswerKind,
  EngineGrade,
  EngineTemplate,
  EngineTemplateMeta,
  EngineVariant,
  EngineWalkthrough,
  PublicWalkthrough,
} from "./types";

export type { EngineTemplateMeta };

/**
 * Node bridge to the Python/SymPy engine (python/sympy_engine.py).
 * The engine reads one JSON request on stdin and writes one JSON response on stdout.
 */

export const SYMPY_TIMEOUT_MS = 5_000;
const MAX_OUTPUT_BYTES = 2_000_000;

export class SympyEngineError extends Error {
  constructor(message: string, public code: string = "engine_error") {
    super(message);
  }
}

function projectRoot(): string {
  return process.cwd();
}

/** Python interpreter candidates, in priority order. */
export function pythonCandidates(): string[] {
  const out: string[] = [];
  if (process.env.SYMPY_PYTHON_BIN) out.push(process.env.SYMPY_PYTHON_BIN);
  out.push(path.join(projectRoot(), ".venv-sympy", "bin", "python"));
  out.push("python3");
  return out;
}

function engineScript(): string {
  return path.join(projectRoot(), "python", "sympy_engine.py");
}

type EngineResponse = { ok: boolean; error?: string; code?: string } & Record<string, unknown>;

function runOnce(python: string, payload: string, timeoutMs: number): Promise<EngineResponse> {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(python, [engineScript()], {
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONDONTWRITEBYTECODE: "1" },
      });
    } catch (err) {
      reject(new SympyEngineError(`could not start ${python}: ${(err as Error).message}`, "engine_unavailable"));
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new SympyEngineError(`SymPy engine timed out after ${timeoutMs} ms`, "engine_timeout"));
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
      if (stdout.length > MAX_OUTPUT_BYTES) child.kill("SIGKILL");
    });
    child.stderr.on("data", (d: Buffer) => {
      if (stderr.length < 4000) stderr += d.toString("utf8");
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new SympyEngineError(`could not start ${python}: ${err.code ?? err.message}`, "engine_unavailable"));
    });
    child.on("close", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        resolve(JSON.parse(stdout) as EngineResponse);
      } catch {
        const missing = /No module named '?(sympy|templates|sympy_engine)/.exec(stderr);
        reject(
          new SympyEngineError(
            missing ? `SymPy engine dependency missing: ${missing[1]}` : "SymPy engine returned an invalid response",
            missing ? "engine_unavailable" : "engine_error",
          ),
        );
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(payload);
  });
}

/**
 * In-process concurrency limit for Python engine processes. Burst traffic queues here instead of
 * spawning an unbounded number of Python interpreters.
 */
export const SYMPY_MAX_CONCURRENT = (() => {
  const n = Number(process.env.SYMPY_MAX_CONCURRENT);
  return Number.isInteger(n) && n > 0 ? n : 6;
})();

let activeEngineProcesses = 0;
const engineQueue: Array<() => void> = [];

function acquireEngineSlot(): Promise<void> {
  if (activeEngineProcesses < SYMPY_MAX_CONCURRENT) {
    activeEngineProcesses++;
    return Promise.resolve();
  }
  // The slot is handed over directly by releaseEngineSlot, so the count never exceeds the limit.
  return new Promise<void>((resolve) => engineQueue.push(resolve));
}

function releaseEngineSlot(): void {
  const next = engineQueue.shift();
  if (next) next();
  else activeEngineProcesses = Math.max(0, activeEngineProcesses - 1);
}

/** Number of engine processes currently running (for tests/diagnostics). */
export function activeEngineProcessCount(): number {
  return activeEngineProcesses;
}

/** Call the engine. Falls back to the next interpreter only when one cannot start or lacks SymPy. */
export async function callEngine<T extends Record<string, unknown>>(
  request: Record<string, unknown>,
  timeoutMs = SYMPY_TIMEOUT_MS,
): Promise<T> {
  await acquireEngineSlot();
  try {
    return await callEngineUnbounded<T>(request, timeoutMs);
  } finally {
    releaseEngineSlot();
  }
}

async function callEngineUnbounded<T extends Record<string, unknown>>(
  request: Record<string, unknown>,
  timeoutMs: number,
): Promise<T> {
  const payload = JSON.stringify(request);
  let lastError: SympyEngineError | null = null;
  for (const python of pythonCandidates()) {
    if (python.includes(path.sep) && !fs.existsSync(python)) continue;
    try {
      const res = await runOnce(python, payload, timeoutMs);
      if (!res.ok) throw new SympyEngineError(res.error ?? "engine error", res.code ?? "engine_error");
      return res as unknown as T;
    } catch (err) {
      const e = err instanceof SympyEngineError ? err : new SympyEngineError(String(err));
      if (e.code !== "engine_unavailable") throw e;
      lastError = e;
    }
  }
  throw lastError ?? new SympyEngineError("No Python interpreter with SymPy is available", "engine_unavailable");
}

// The built-in Python templates are static for the life of the process, so the list is cached.
let templateListCache: Promise<EngineTemplate[]> | null = null;

export async function listEngineTemplates(): Promise<EngineTemplate[]> {
  if (!templateListCache) {
    templateListCache = callEngine<{ templates: EngineTemplate[] }>({ action: "list" })
      .then((res) => res.templates)
      .catch((err) => {
        templateListCache = null; // do not cache failures
        throw err;
      });
  }
  // Return copies so callers cannot mutate the cached list.
  return (await templateListCache).map((t) => ({ ...t }));
}

/** Full variant including the answer key. Keep the result on the server. */
export async function generateVariant(templateKey: string, seed: number): Promise<EngineVariant> {
  const res = await callEngine<{ variant: EngineVariant }>({ action: "variant", templateKey, seed });
  return res.variant;
}

/**
 * Deterministic SymPy equivalence grading. For percentage answers (answerKind = "percent") the key is
 * stored in percent units (e.g. "12" for 12%), while the parser reads a trailing "%" as /100; so a
 * submission ending in "%" or "percent" is also compared after multiplying it back by 100.
 */
export async function gradeWithSympy(
  submittedLatex: string,
  canonicalExpr: string,
  tolerance = 1e-4,
  answerKind?: AnswerKind,
): Promise<EngineGrade> {
  const res = await callEngine<{ grade: EngineGrade }>({ action: "grade", submittedLatex, canonicalExpr, tolerance });
  const grade = res.grade;
  // Callers that do not know the answer kind (e.g. POST /api/v4/grade) get the percent retry only when the
  // key is a plain number >= 1, so "50%" never starts matching a key of 50 on fractional keys like 1/2.
  const percent = answerKind ? answerKind === "percent" : keyLooksLikePercentUnits(canonicalExpr);
  if (grade.isCorrect || !percent) return grade;
  const trimmed = submittedLatex.trim();
  // The parser reads "%" as /100, so re-attach the % and multiply by 100 to recover percent units.
  if (!/(?:%|percent|per cent)\s*$/i.test(trimmed)) return grade;
  const scaled = await callEngine<{ grade: EngineGrade }>({
    action: "grade",
    submittedLatex: `(${trimmed})*100`,
    canonicalExpr,
    tolerance,
  });
  return scaled.grade.isCorrect ? { ...scaled.grade, normalizedExpr: grade.normalizedExpr } : grade;
}

function keyLooksLikePercentUnits(canonicalExpr: string): boolean {
  const m = /^\(?\s*(-?\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?\s*\)?$/.exec(canonicalExpr.trim());
  if (!m) return false;
  const v = Number(m[1]) / (m[2] ? Number(m[2]) : 1);
  return Number.isFinite(v) && Math.abs(v) >= 1;
}

/** Strip the answer keys from a walkthrough before it is sent to a student. */
export function publicWalkthrough(w: EngineWalkthrough): PublicWalkthrough {
  return {
    conceptLines: w.conceptLines.slice(0, 3),
    workedExample: w.workedExample,
    completionPrompt: w.completionPrompt,
    completionPromptLatex: w.completionPromptLatex,
    completionUnit: w.completionUnit,
    isomorphicSeed: w.isomorphicSeed,
  };
}

/** Grade a novice's 1-step completion answer for (template, seed) against the server-side key. */
export async function gradeWalkthroughCompletion(
  templateKey: string,
  seed: number,
  submittedLatex: string,
): Promise<EngineGrade> {
  const v = await generateVariant(templateKey, seed);
  const w = v.walkthrough;
  return gradeWithSympy(submittedLatex, w.completionAnswerExpr, w.completionTolerance, w.completionAnswerKind);
}

// --------------------------------------------------------------------------- v5.1 template metadata + step localization

export const CONFUSABLE_CLUSTERS = ["tvm_discounting", "ratios_returns", "equation_types", "cost_of_capital"] as const;

export interface TemplateMetadataValidation {
  ok: boolean;
  errors: string[];
  templateCount: number;
  clusters: Record<string, { templates: string[]; methodFamilies: string[] }>;
  templatesWithPrerequisites: number;
  prerequisiteEdges: number;
}

/**
 * Mirror of python templates.validate_template_metadata(): every prerequisite exists, <= 2 per template,
 * no self-reference, no cycles, and every clustered template has a method family listed in its accepted families.
 */
export function validateTemplateMetadata(templates: EngineTemplateMeta[]): TemplateMetadataValidation {
  const errors: string[] = [];
  const byKey = new Map(templates.map((t) => [t.templateKey, t]));
  let edges = 0;
  for (const t of templates) {
    const prereqs = t.prerequisiteIds ?? [];
    edges += prereqs.length;
    if (prereqs.length > 2) errors.push(`${t.templateKey}: more than 2 prerequisites`);
    if (prereqs.includes(t.templateKey)) errors.push(`${t.templateKey}: lists itself as a prerequisite`);
    for (const pid of prereqs) if (!byKey.has(pid)) errors.push(`${t.templateKey}: prerequisite ${pid} does not exist`);
    if (t.confusableCluster) {
      if (!(CONFUSABLE_CLUSTERS as readonly string[]).includes(t.confusableCluster)) {
        errors.push(`${t.templateKey}: unknown confusable cluster ${t.confusableCluster}`);
      }
      if (!t.methodFamily) errors.push(`${t.templateKey}: in cluster ${t.confusableCluster} without a method_family`);
      else if (!(t.acceptedMethodFamilies ?? []).includes(t.methodFamily)) {
        errors.push(`${t.templateKey}: method_family not in accepted_method_families`);
      }
    }
  }
  const colour = new Map<string, number>();
  const visit = (k: string) => {
    colour.set(k, 1);
    for (const pid of byKey.get(k)?.prerequisiteIds ?? []) {
      if (!byKey.has(pid)) continue;
      if (colour.get(pid) === 1) errors.push(`prerequisite cycle through ${k} -> ${pid}`);
      else if (!colour.get(pid)) visit(pid);
    }
    colour.set(k, 2);
  };
  for (const t of templates) if (!colour.get(t.templateKey)) visit(t.templateKey);
  const clusters: TemplateMetadataValidation["clusters"] = {};
  for (const c of CONFUSABLE_CLUSTERS) {
    const ts = templates.filter((t) => t.confusableCluster === c);
    clusters[c] = {
      templates: ts.map((t) => t.templateKey),
      methodFamilies: [...new Set(ts.map((t) => t.methodFamily).filter((f): f is string => !!f))].sort(),
    };
    if (ts.length < 2) errors.push(`cluster ${c}: fewer than 2 templates`);
  }
  return {
    ok: errors.length === 0,
    errors,
    templateCount: templates.length,
    clusters,
    templatesWithPrerequisites: templates.filter((t) => (t.prerequisiteIds ?? []).length > 0).length,
    prerequisiteEdges: edges,
  };
}

export type StepLocalizationStatus = "all_equivalent" | "error_localized" | "parse_error" | "invalid_input";

export interface StepLocalization {
  status: StepLocalizationStatus;
  first_error_index: number | null;
  previous_step: string | null;
  broken_step: string | null;
  all_steps_equivalent: boolean;
  reason: string;
  steps_checked?: number;
}

export const MAX_LOCALIZATION_STEPS = 6;
export const MAX_LOCALIZATION_STEP_CHARS = 200;

/** Deterministic SymPy check of where a learner's written steps first stop being equivalent. */
export async function localizeStepError(params: {
  originalEq: string;
  studentSteps: string[];
  variable?: string;
}): Promise<StepLocalization> {
  const res = await callEngine<{ localization: StepLocalization }>({
    action: "localize_error",
    originalEq: params.originalEq,
    studentSteps: params.studentSteps,
    variable: params.variable ?? "x",
  });
  return res.localization;
}

/**
 * Pick the starting equation/expression for step localization from a problem prompt: the first $...$
 * fragment containing "=", else the first math fragment, else the plain prompt.
 */
export function extractOriginalEquation(promptLatex: string | null | undefined, prompt?: string | null): string {
  const src = promptLatex || prompt || "";
  const maths = [...src.matchAll(/\$([^$]+)\$/g)].map((m) => m[1].trim()).filter(Boolean);
  return maths.find((m) => m.includes("=") && !/[<>]|\\leq|\\geq/.test(m)) ?? maths[0] ?? (prompt || src).trim();
}

let seeded: Promise<number> | null = null;

/**
 * Upsert the 35 Tier-A (algojua_ip) templates, including track tags and v5.1 metadata, into problem_templates. Idempotent.
 * Runs once per process unless `force` is set; a failure is not cached.
 */
export function ensureAlgojuaIpTemplatesSeeded(force = false): Promise<number> {
  if (!seeded || force) {
    seeded = seedNow().catch((err) => {
      seeded = null;
      throw err;
    });
  }
  return seeded;
}

async function seedNow(): Promise<number> {
  const templates = await listEngineTemplates();
  const validation = validateTemplateMetadata(templates);
  if (!validation.ok) {
    throw new SympyEngineError(`invalid template metadata: ${validation.errors.join("; ")}`, "bad_template_metadata");
  }
  const sql = db();
  await sql.begin(async (tx) => {
    for (const t of templates) {
      await tx`
        insert into problem_templates
          (id, syllabus_code, subject, topic, title, tier, institution_id, template_key, difficulty, method_tags, is_proof,
           track_tags, unverified_track_tags, metadata,
           method_family, accepted_method_families, confusable_cluster, confusable_families, prerequisite_ids)
        values (${t.templateKey}, ${t.syllabusCode}, ${t.subject}, ${t.topic}, ${t.title}, 'algojua_ip', null,
                ${t.templateKey}, ${t.difficulty}, ${t.methodTags}, ${t.isProof},
                ${t.trackTags ?? []}, ${t.unverifiedTrackTags ?? []}, ${tx.json({ engine: "sympy" })},
                ${t.methodFamily ?? null}, ${t.acceptedMethodFamilies ?? []}, ${t.confusableCluster ?? null},
                ${t.confusableFamilies ?? []}, ${t.prerequisiteIds ?? []})
        on conflict (id) do update set
          syllabus_code = excluded.syllabus_code,
          subject = excluded.subject,
          topic = excluded.topic,
          title = excluded.title,
          template_key = excluded.template_key,
          difficulty = excluded.difficulty,
          method_tags = excluded.method_tags,
          is_proof = excluded.is_proof,
          track_tags = excluded.track_tags,
          unverified_track_tags = excluded.unverified_track_tags,
          method_family = excluded.method_family,
          accepted_method_families = excluded.accepted_method_families,
          confusable_cluster = excluded.confusable_cluster,
          confusable_families = excluded.confusable_families,
          prerequisite_ids = excluded.prerequisite_ids
        where problem_templates.tier = 'algojua_ip'`;
    }
  });
  return templates.length;
}
