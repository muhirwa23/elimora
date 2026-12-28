/**
 * Algojua v5 Phase 1 — swappable 3-slot model router.
 *
 * A thin wrapper over `providerFor()` (src/lib/ai/provider.ts) that routes the
 * three model-assisted coaching jobs to env-configurable model slots:
 *
 *   "reasoning" -> MODEL_REASONING  misconception diagnosis + the single < 70-word Socratic hint
 *   "explainer" -> MODEL_EXPLAINER  walkthrough / worked-example wording (NEVER answers or grades)
 *   "spotcheck" -> MODEL_SPOTCHECK  one-line spot-check misconception flag
 *
 * Each slot falls back to the provider's current default model when its env var
 * is unset or blank, so nothing changes until an operator opts in.
 *
 * IMPORTANT: SymPy grading, mastery transitions, and proctored quiz scores
 * NEVER call a model. They are deterministic and must not import this module.
 * Models here only word hints, explanations and flags; they never decide
 * correctness, mastery state, or a score.
 */

import OpenAI from "openai";
import { providerFor, withFallback, type ProviderConfig } from "@/lib/ai/provider";
import { guardProvider, guardedFetch } from "@/lib/ai/provider-fetch";

export type ModelSlot = "reasoning" | "explainer" | "spotcheck";

export const MODEL_SLOTS: readonly ModelSlot[] = ["reasoning", "explainer", "spotcheck"];

/** Environment variable that configures each slot. */
export const SLOT_ENV_VARS: Readonly<Record<ModelSlot, string>> = {
  reasoning: "MODEL_REASONING",
  explainer: "MODEL_EXPLAINER",
  spotcheck: "MODEL_SPOTCHECK",
};

/** What each slot is allowed to be used for (documentation for callers). */
export const SLOT_PURPOSES: Readonly<Record<ModelSlot, string>> = {
  reasoning: "misconception diagnosis + single <70-word Socratic hint",
  explainer: "walkthrough / worked-example wording (never answers or grades)",
  spotcheck: "one-line spot-check misconception flag",
};

type Env = Record<string, string | undefined>;

export interface ResolvedSlot {
  slot: ModelSlot;
  model: string;
  source: "env" | "default";
}

/**
 * Resolve which model a slot uses. A non-blank MODEL_<SLOT> env var wins;
 * otherwise the provider's current default model is used.
 */
export function resolveModelSlot(slot: ModelSlot, fallbackModel: string, env: Env = process.env): ResolvedSlot {
  if (!MODEL_SLOTS.includes(slot)) throw new Error(`Unknown model slot: ${String(slot)}`);
  const configured = env[SLOT_ENV_VARS[slot]]?.trim();
  if (configured) return { slot, model: configured, source: "env" };
  return { slot, model: fallbackModel, source: "default" };
}

/** Resolve all three slots at once (useful for admin/debug views). */
export function resolveAllModelSlots(fallbackModel: string, env: Env = process.env): Record<ModelSlot, ResolvedSlot> {
  return {
    reasoning: resolveModelSlot("reasoning", fallbackModel, env),
    explainer: resolveModelSlot("explainer", fallbackModel, env),
    spotcheck: resolveModelSlot("spotcheck", fallbackModel, env),
  };
}

export interface CallModelSlotInput {
  slot: ModelSlot;
  institutionId: string | null;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
  /** Whole-call time budget including provider fallbacks. Default 30 s. */
  deadlineMs?: number;
  /** Optional user id for the usage trail. */
  userId?: string | null;
}

export interface CallModelSlotResult {
  text: string;
  slot: ModelSlot;
  /** The model that actually answered (may be a provider fallback model). */
  model: string;
  /** The model the slot resolved to before the call. */
  requestedModel: string;
  source: "env" | "default";
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  /** Persist directly onto attempt_submissions.model_slot_versions (jsonb). */
  slotVersionRecord: Record<string, string>;
}

export class ModelSlotUnavailableError extends Error {
  status = 503;
  constructor(message = "No AI model is configured for this institution.") {
    super(message);
    this.name = "ModelSlotUnavailableError";
  }
}

/* ------------------------------------------------------------------ */
/* Client (mirrors provider.ts clientFor, incl. the institution SSRF guard) */
/* ------------------------------------------------------------------ */

const clients = new Map<string, OpenAI>();
const MAX_CLIENTS = 20;

function clientFor(p: ProviderConfig): OpenAI {
  const guard = guardProvider(p);
  const key = [guard ? "guarded" : "plain", p.baseUrl, p.apiKey].join("|");
  let c = clients.get(key);
  if (c) {
    clients.delete(key);
    clients.set(key, c);
    return c;
  }
  c = new OpenAI({
    baseURL: p.baseUrl,
    apiKey: p.apiKey,
    timeout: 60_000,
    maxRetries: 0,
    // Institution addresses are re-checked on every connection (same guard as provider.ts).
    ...(guard ? { fetch: guardedFetch } : {}),
  });
  clients.set(key, c);
  while (clients.size > MAX_CLIENTS) clients.delete(clients.keys().next().value as string);
  return c;
}

function effortRefused(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  return status === 400 && /reasoning|thinking/i.test(err instanceof Error ? err.message : String(err));
}

/**
 * Call the model configured for `slot`.
 *
 * Logs one structured line per call with slot, model id, latency and token
 * usage (never the prompt, the answer, or the key). Returns a
 * `slotVersionRecord` such as `{ "reasoning": "gemini-3.8-flash" }` that callers
 * can merge into `attempt_submissions.model_slot_versions`.
 *
 * Reminder: SymPy grading, mastery transitions, and proctored quiz scores
 * NEVER call a model.
 */
export async function callModelSlot(input: CallModelSlotInput): Promise<CallModelSlotResult> {
  const { slot, institutionId } = input;
  if (!MODEL_SLOTS.includes(slot)) throw new Error(`Unknown model slot: ${String(slot)}`);

  const provider = await providerFor(institutionId ?? null);
  if (!provider) throw new ModelSlotUnavailableError();

  const resolved = resolveModelSlot(slot, provider.defaultModel);
  // pickModel() only honours requested models listed on the provider, so make the
  // env-selected slot model selectable without changing the provider default.
  const p: ProviderConfig =
    resolved.source === "env" && !provider.models.some((m) => m.id === resolved.model)
      ? { ...provider, models: [...provider.models, { id: resolved.model, label: resolved.model }] }
      : provider;

  const messages = [
    { role: "system" as const, content: input.systemPrompt },
    { role: "user" as const, content: input.userPrompt },
  ];
  const started = Date.now();
  try {
    const { result: res, model } = await withFallback(p, resolved.model, input.deadlineMs ?? 30_000, async (m, req) => {
      const body = (withEffort: boolean) =>
        clientFor(p).chat.completions.create(
          {
            model: m,
            messages,
            temperature: input.temperature ?? (slot === "explainer" ? 0.4 : 0.2),
            max_tokens: input.maxTokens ?? (slot === "spotcheck" ? 60 : 400),
            // Coaching calls should be quick and cheap: minimal thinking on Gemini.
            ...(withEffort && p.gemini ? { reasoning_effort: "minimal" } : {}),
          },
          req,
        );
      try {
        return await body(true);
      } catch (err) {
        if (!effortRefused(err)) throw err;
        return body(false);
      }
    });
    const latencyMs = Date.now() - started;
    const promptTokens = res.usage?.prompt_tokens ?? 0;
    const completionTokens = res.usage?.completion_tokens ?? 0;
    const text = res.choices[0]?.message?.content ?? "";
    console.info(
      JSON.stringify({
        ai: "v4_slot",
        slot,
        model,
        requestedModel: resolved.model,
        source: resolved.source,
        latencyMs,
        promptTokens,
        completionTokens,
      }),
    );
    return {
      text,
      slot,
      model,
      requestedModel: resolved.model,
      source: resolved.source,
      latencyMs,
      promptTokens,
      completionTokens,
      slotVersionRecord: { [slot]: model },
    };
  } catch (err) {
    console.warn(
      JSON.stringify({
        ai: "v4_slot_error",
        slot,
        requestedModel: resolved.model,
        source: resolved.source,
        latencyMs: Date.now() - started,
        status: (err as { status?: unknown })?.status ?? null,
      }),
    );
    throw err;
  }
}
