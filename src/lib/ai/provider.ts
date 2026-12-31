import OpenAI from "openai";
import type { z } from "zod";
import { db } from "../db";
import { decryptSecret } from "../crypto";
import { guardProvider, guardedFetch } from "./provider-fetch";
import { costMicros, ensureAiUsageMetricsSchemaWithin, priceSettings } from "./metrics";
import { redactMessages, redactPersonal } from "./redact";

export interface ModelOption {
  id: string;
  label: string;
}

export interface ProviderConfig {
  source: "institution" | "environment";
  name: string;
  baseUrl: string;
  apiKey: string;
  models: ModelOption[];
  defaultModel: string;
  embeddingModel: string | null;
  /** Google Gemini through its OpenAI-compatible endpoint: adds a thinking level and tolerates JSON mode being refused. */
  gemini?: boolean;
  /** DeepSeek's own API: thinking is switched by reasoning_effort ("none" turns it off). */
  deepseek?: boolean;
  reasoningEffort?: "none" | "minimal" | "low" | "medium" | "high";
  /** Tried in order when the chosen model is busy, overloaded or too slow. */
  fallbackModels?: string[];
  /** Another provider tried when this one fails (its key is refused, it is down or too slow). */
  fallback?: ProviderConfig;
  /** Provider that makes embeddings when this one has none (DeepSeek has no embeddings model). */
  embedWith?: ProviderConfig;
}

/** Options for one AI call. deadlineMs bounds the whole call, fallbacks included; speed "fast" thinks as little as possible. */
export interface CallOptions {
  model?: string | null;
  temperature?: number;
  maxTokens?: number;
  deadlineMs?: number;
  speed?: "fast" | "careful";
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export interface CallMeta {
  institutionId: string | null;
  userId?: string | null;
  purpose: string;
}

export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";
/** Current low-cost Gemini Flash model (Google's model list, Dec 2026). Override with GEMINI_MODEL. */
export const GEMINI_DEFAULT_MODEL = "gemini-3.8-flash";
export const GEMINI_DEFAULT_EMBEDDING = "gemini-embedding-001";
/** A lighter model with its own capacity, used when the main one is busy. Override with GEMINI_FALLBACK_MODEL ("none" turns it off). */
export const GEMINI_DEFAULT_FALLBACK = "gemini-3.5-flash-lite";
export const DEEPSEEK_BASE_URL = "https://api.deepseek.com";
/** DeepSeek's low-cost model (DeepSeek's Models & Pricing page, Dec 2026). Override with DEEPSEEK_MODEL. */
export const DEEPSEEK_DEFAULT_MODEL = "deepseek-flash";
type Env = Record<string, string | undefined>;
const EFFORTS = ["minimal", "low", "medium", "high"] as const;
const DEEPSEEK_EFFORTS = ["none", "low", "medium", "high"] as const;

export function isGeminiUrl(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname === "generativelanguage.googleapis.com";
  } catch {
    return false;
  }
}

/**
 * Server-wide Google Gemini model, read from server settings only (never sent to the browser):
 * GEMINI_API_KEY (required), GEMINI_MODEL (optional, comma list; the first is the default),
 * GEMINI_EMBEDDING_MODEL (optional, "none" turns meaning-based search off), GEMINI_REASONING_EFFORT (optional),
 * GEMINI_FALLBACK_MODEL (optional, comma list, "none" turns it off).
 */
export function geminiProvider(env: Env = process.env): ProviderConfig | null {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  const models = (env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL).split(",").map((m) => m.trim()).filter(Boolean);
  const embedding = (env.GEMINI_EMBEDDING_MODEL ?? "").trim();
  const effort = (env.GEMINI_REASONING_EFFORT ?? "low").trim().toLowerCase();
  const fallbackRaw = (env.GEMINI_FALLBACK_MODEL ?? GEMINI_DEFAULT_FALLBACK).trim();
  const fallbackModels = fallbackRaw.toLowerCase() === "none" ? [] : fallbackRaw.split(",").map((m) => m.trim()).filter(Boolean);
  return {
    source: "environment",
    name: "Google Gemini",
    baseUrl: env.GEMINI_BASE_URL?.trim() || GEMINI_BASE_URL,
    apiKey,
    models: models.map((id) => ({ id, label: id })),
    defaultModel: models[0] ?? GEMINI_DEFAULT_MODEL,
    embeddingModel: embedding.toLowerCase() === "none" ? null : embedding || GEMINI_DEFAULT_EMBEDDING,
    gemini: true,
    reasoningEffort: (EFFORTS as readonly string[]).includes(effort) ? (effort as ProviderConfig["reasoningEffort"]) : "low",
    fallbackModels,
  };
}

/**
 * Server-wide DeepSeek model for text work (answers, quizzes, lessons, exams, adaptive steps), read from server
 * settings only: DEEPSEEK_API (or DEEPSEEK_API_KEY) required, DEEPSEEK_MODEL optional (comma list, first is the
 * default), DEEPSEEK_REASONING_EFFORT optional ("none" by default: thinking off, so answers start quickly).
 * DeepSeek has no embeddings model, so search embeddings stay with Gemini.
 */
export function deepseekProvider(env: Env = process.env): ProviderConfig | null {
  const apiKey = (env.DEEPSEEK_API || env.DEEPSEEK_API_KEY)?.trim();
  if (!apiKey) return null;
  const models = (env.DEEPSEEK_MODEL || DEEPSEEK_DEFAULT_MODEL).split(",").map((m) => m.trim()).filter(Boolean);
  const effort = (env.DEEPSEEK_REASONING_EFFORT ?? "none").trim().toLowerCase();
  return {
    source: "environment",
    name: "DeepSeek",
    baseUrl: env.DEEPSEEK_BASE_URL?.trim() || DEEPSEEK_BASE_URL,
    apiKey,
    models: models.map((id) => ({ id, label: id })),
    defaultModel: models[0] ?? DEEPSEEK_DEFAULT_MODEL,
    embeddingModel: null,
    deepseek: true,
    reasoningEffort: (DEEPSEEK_EFFORTS as readonly string[]).includes(effort) ? (effort as ProviderConfig["reasoningEffort"]) : "none",
    fallbackModels: [],
  };
}

/**
 * The server default. DeepSeek answers text requests when its key is set, with Gemini behind it: Gemini takes
 * over when DeepSeek fails, and keeps making search embeddings. Voice, YouTube and images use Gemini directly.
 */
export function envProvider(env: Env = process.env): ProviderConfig | null {
  const gemini = geminiProvider(env);
  const deepseek = deepseekProvider(env);
  if (deepseek) {
    return gemini
      ? { ...deepseek, embeddingModel: gemini.embeddingModel, embedWith: gemini, fallback: gemini }
      : deepseek;
  }
  if (gemini) return gemini;
  return genericEnvProvider(env);
}

function genericEnvProvider(env: Env): ProviderConfig | null {
  const baseUrl = env.ELIMORA_LLM_BASE_URL;
  const apiKey = env.ELIMORA_LLM_API_KEY;
  const models = (env.ELIMORA_LLM_MODELS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!baseUrl || !apiKey || !models.length) return null;
  return {
    source: "environment",
    name: "Default provider",
    baseUrl,
    apiKey,
    models: models.map((id) => ({ id, label: id })),
    defaultModel: models[0],
    embeddingModel: env.ELIMORA_EMBEDDING_MODEL || null,
  };
}

export async function providerFor(institutionId: string | null): Promise<ProviderConfig | null> {
  if (!institutionId) return envProvider();
  const [row] = await db()<
    { name: string; baseUrl: string; apiKeyEnc: string; models: ModelOption[]; defaultModel: string; embeddingModel: string | null }[]
  >`select name, base_url, api_key_enc, models, default_model, embedding_model
    from ai_providers where institution_id = ${institutionId} order by created_at desc limit 1`;
  if (row) {
    return {
      source: "institution",
      name: row.name,
      baseUrl: row.baseUrl,
      apiKey: decryptSecret(row.apiKeyEnc),
      models: row.models,
      defaultModel: row.defaultModel,
      embeddingModel: row.embeddingModel,
      ...(isGeminiUrl(row.baseUrl) ? { gemini: true, reasoningEffort: "low" as const } : {}),
    };
  }
  return envProvider();
}

/** Most clients kept at once; rotating keys or many institutions can't grow this without bound. */
export const MAX_CACHED_CLIENTS = 100;
const clients = new Map<string, OpenAI>();
function clientFor(p: ProviderConfig): OpenAI {
  const guard = guardProvider(p);
  // Full key, so two keys that share their last characters never share a client.
  const key = [guard ? "guarded" : "plain", p.baseUrl, p.apiKey].join("|");
  let c = clients.get(key);
  if (c) {
    // Least-recently-used order: move to the end.
    clients.delete(key);
    clients.set(key, c);
    return c;
  }
  c = new OpenAI({
    baseURL: p.baseUrl,
    apiKey: p.apiKey,
    timeout: 120_000,
    maxRetries: 2,
    // Institution addresses are checked on every connection, so a saved public name can't later point inside.
    ...(guard ? { fetch: guardedFetch } : {}),
  });
  clients.set(key, c);
  while (clients.size > MAX_CACHED_CLIENTS) {
    const oldest = clients.keys().next().value as string;
    clients.delete(oldest);
  }
  return c;
}

/** For tests: how many clients are cached. */
export function cachedClientCount(): number {
  return clients.size;
}

export function pickModel(p: ProviderConfig, requested?: string | null): string {
  if (requested && requested !== "auto" && p.models.some((m) => m.id === requested)) return requested;
  return p.defaultModel;
}

/** One AI call as it is written to ai_usage: who it was for, which model, how long it took and what it cost. */
export interface UsageRecord {
  provider: string;
  model: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
  /** When the caller asked (Date.now()), so a fallback's time includes the time lost on the first provider. */
  startedAt: number;
  /** When the first words of a streamed answer arrived. */
  firstTokenAt?: number | null;
  ok: boolean;
  /** Served by the backup provider or a backup model. */
  fallback: boolean;
}

let metricsUnavailable = false;

/** Writes one row to ai_usage. Never the prompt, the answer or the key. Failed calls count with zero tokens. */
export async function logUsage(meta: CallMeta, rec: UsageRecord): Promise<void> {
  const sql = db();
  const promptTokens = rec.ok ? Math.max(0, Math.round(rec.usage?.prompt_tokens ?? 0)) : 0;
  const completionTokens = rec.ok ? Math.max(0, Math.round(rec.usage?.completion_tokens ?? 0)) : 0;
  const msTotal = Math.max(0, Date.now() - rec.startedAt);
  const msFirstToken = rec.firstTokenAt ? Math.max(0, rec.firstTokenAt - rec.startedAt) : null;
  const cost = costMicros(priceSettings().prices, rec.model, promptTokens, completionTokens);
  try {
    // Waits at most 3 s for the schema check (and not at all for 5 minutes after it failed), then logs the old columns.
    await ensureAiUsageMetricsSchemaWithin();
    await sql`insert into ai_usage (institution_id, user_id, purpose, model, prompt_tokens, completion_tokens,
        provider, ms_total, ms_first_token, ok, fallback, cost_usd_micros)
      values (${meta.institutionId}, ${meta.userId ?? null}, ${meta.purpose}, ${rec.model}, ${promptTokens}, ${completionTokens},
        ${rec.provider}, ${msTotal}, ${msFirstToken}, ${rec.ok}, ${rec.fallback}, ${cost})`;
    metricsUnavailable = false;
    return;
  } catch (err) {
    // One log line per spell of failure, not one per AI call.
    if (!metricsUnavailable) {
      metricsUnavailable = true;
      console.error(JSON.stringify({ ai: "usage-metrics-failed", code: (err as { code?: string })?.code ?? (err as { constructor?: { name?: string } })?.constructor?.name ?? "error" }));
    }
  }
  // Without the new columns, still count the tokens.
  try {
    await sql`insert into ai_usage (institution_id, user_id, purpose, model, prompt_tokens, completion_tokens)
      values (${meta.institutionId}, ${meta.userId ?? null}, ${meta.purpose}, ${rec.model}, ${promptTokens}, ${completionTokens})`;
  } catch (err) {
    console.error(JSON.stringify({ ai: "usage-log-failed", code: (err as { code?: string })?.code ?? "error" }));
  }
}

/** Extra request fields per provider. Gemini 3 models always think; a low level keeps answers quick and cheap. */
function extras(p: ProviderConfig, speed?: CallOptions["speed"]): Record<string, unknown> {
  if (p.deepseek) return { reasoning_effort: p.reasoningEffort ?? "none" };
  if (!p.gemini || !p.reasoningEffort) return {};
  return { reasoning_effort: speed === "fast" ? "minimal" : p.reasoningEffort };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Busy, overloaded, rate-limited, timed out or unreachable: worth a moment's wait or another model. */
export function isTransientAiError(err: unknown): boolean {
  const status = statusOf(err);
  if (status !== undefined) return [408, 409, 425, 429, 500, 502, 503, 504].includes(status);
  const name = (err as { constructor?: { name?: string } })?.constructor?.name ?? "";
  if (/APIConnection(Timeout)?Error|AbortError|TimeoutError/.test(name)) return true;
  return /timed? ?out|etimedout|econnreset|fetch failed|connection error|overloaded|unavailable/i.test(err instanceof Error ? err.message : String(err));
}

/** The provider refused the thinking level (an older or non-thinking model), so we can retry without it. */
function effortRefused(err: unknown): boolean {
  return statusOf(err) === 400 && /reasoning|thinking/i.test(err instanceof Error ? err.message : String(err));
}

/**
 * Runs one AI request against the chosen model, then the fallback models, within one time budget.
 * Each try gets its own timeout and no hidden SDK retries, so a busy model fails in seconds, not minutes.
 */
export async function withFallback<R>(
  p: ProviderConfig,
  requested: string | null | undefined,
  deadlineMs: number,
  run: (model: string, req: { timeout: number; maxRetries: number }) => Promise<R>,
): Promise<{ result: R; model: string; backupModel: boolean }> {
  const first = pickModel(p, requested);
  const others = (p.fallbackModels ?? []).filter((m) => m !== first);
  // With no other model, one short pause and a second try on the same model.
  const plan = others.length ? [first, ...others] : [first, first];
  const started = Date.now();
  const end = started + deadlineMs;
  let last: unknown = null;
  for (let i = 0; i < plan.length; i++) {
    const left = end - Date.now();
    if (left < 3000) break;
    const isLast = i === plan.length - 1;
    // Leave time for the next model when this one hangs.
    const timeout = isLast ? left : Math.max(3000, Math.round(left * (i === 0 ? 0.6 : 0.5)));
    try {
      const result = await run(plan[i], { timeout, maxRetries: 0 });
      // One line per call for the logs: model, time and tries. Never the prompt, the answer or the key.
      console.info(JSON.stringify({ ai: "ok", model: plan[i], ms: Date.now() - started, tries: i + 1 }));
      return { result, model: plan[i], backupModel: plan[i] !== first };
    } catch (err) {
      last = err;
      console.warn(JSON.stringify({ ai: "retry", model: plan[i], status: statusOf(err) ?? (err as { constructor?: { name?: string } })?.constructor?.name ?? "error", ms: Date.now() - started }));
      const modelMissing = statusOf(err) === 404;
      if (!isTransientAiError(err) && !(modelMissing && !isLast)) throw err;
      if (!others.length && !isLast) await sleep(Math.min(1500, Math.max(0, (end - Date.now()) / 4)));
    }
  }
  throw last ?? Object.assign(new Error("The AI model timed out."), { status: 504 });
}

function statusOf(err: unknown): number | undefined {
  const s = (err as { status?: unknown })?.status;
  return typeof s === "number" ? s : undefined;
}

/** Removes anything that looks like an API key from text that may be shown or logged. */
export function redactSecrets(text: string, ...secrets: (string | undefined | null)[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 8) out = out.split(s).join("[hidden]");
  return out.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[hidden]").replace(/\bsk-[0-9A-Za-z_-]{16,}/g, "[hidden]");
}

/** Plain-language message for a failed AI call, safe to show to users (never contains the key). */
export function friendlyAiError(err: unknown): string {
  const status = statusOf(err);
  const raw = err instanceof Error ? err.message : String(err);
  const msg = raw.toLowerCase();
  if (status === 401 || status === 403 || /api key not valid|invalid api key|api_key_invalid|incorrect api key|permission denied|unauthenticated/.test(msg)) {
    return "The AI model rejected its API key. An admin needs to check the key.";
  }
  if (status === 429 || /quota|rate limit|resource_exhausted|too many requests/.test(msg)) {
    return "The AI model is busy or its usage limit was reached. Please try again in a minute.";
  }
  if (status === 404 || /model.*not found|not found.*model|is not supported/.test(msg)) {
    return "The AI model name isn't available. An admin needs to check the model setting.";
  }
  if ((status !== undefined && status >= 500) || /overloaded|unavailable|high demand/.test(msg)) {
    return "The AI model is very busy right now. Please try again in a minute.";
  }
  const name = (err as { constructor?: { name?: string } })?.constructor?.name ?? "";
  if (status === 408 || /Timeout/.test(name) || /timed? ?out|etimedout/.test(msg)) {
    return "The AI model took too long to answer. Please try again in a minute.";
  }
  if (/econnreset|fetch failed|connection error/.test(msg) || /APIConnectionError/.test(name)) {
    return "Couldn't reach the AI model. Please try again.";
  }
  return "The AI model couldn't finish this. Please try again.";
}

/** True when the provider refused JSON mode itself (some OpenAI-compatible endpoints do), so we can retry without it. */
function jsonModeRefused(err: unknown): boolean {
  return statusOf(err) === 400 && /response_format|json_object|json mode|response_mime_type/i.test(err instanceof Error ? err.message : String(err));
}

/** Share of the time budget the first provider gets when another stands behind it. */
const PRIMARY_SHARE = 0.6;

function logProviderFallback(p: ProviderConfig, err: unknown) {
  // Never the prompt, the answer or the key.
  console.warn(JSON.stringify({ ai: "provider-fallback", from: p.name, to: p.fallback?.name, status: statusOf(err) ?? (err as { constructor?: { name?: string } })?.constructor?.name ?? "error" }));
}

/**
 * Streams an answer from the provider, or from its fallback provider when the first one fails before any words
 * arrive (a refused key, an outage, a timeout). Once words flow, the answer comes from that provider to the end.
 */
export async function* streamChat(
  p: ProviderConfig,
  meta: CallMeta,
  messages: ChatMessage[],
  opts: CallOptions = {},
): AsyncGenerator<string> {
  const startedAt = Date.now();
  const outbound = redactMessages(messages);
  if (!p.fallback) {
    yield* streamChatOnce(p, meta, outbound, opts, { startedAt, fallback: false });
    return;
  }
  const deadline = opts.deadlineMs ?? 45_000;
  const first = streamChatOnce(p, meta, outbound, { ...opts, deadlineMs: Math.round(deadline * PRIMARY_SHARE) }, { startedAt, fallback: false });
  let head: IteratorResult<string>;
  try {
    head = await first.next();
  } catch (err) {
    logProviderFallback(p, err);
    yield* streamChatOnce(p.fallback, meta, outbound, { ...opts, model: null, deadlineMs: deadline }, { startedAt, fallback: true });
    return;
  }
  if (head.done) return;
  yield head.value;
  yield* first;
}

/** How a call started: when the caller asked, and whether this provider is the backup. */
interface RunInfo {
  startedAt: number;
  fallback: boolean;
}

async function* streamChatOnce(
  p: ProviderConfig,
  meta: CallMeta,
  messages: ChatMessage[],
  opts: CallOptions,
  run: RunInfo,
): AsyncGenerator<string> {
  const failed = (firstTokenAt: number | null = null) =>
    logUsage(meta, { provider: p.name, model: pickModel(p, opts.model), startedAt: run.startedAt, firstTokenAt, ok: false, fallback: run.fallback });
  // The deadline covers getting the answer started; once words flow, the answer streams to the end.
  let started;
  try {
    started = await withFallback(p, opts.model, opts.deadlineMs ?? 45_000, async (m, req) => {
      const body = (withEffort: boolean) =>
        clientFor(p).chat.completions.create(
          {
            model: m,
            messages,
            stream: true,
            stream_options: { include_usage: true },
            temperature: opts.temperature ?? 0.3,
            max_tokens: opts.maxTokens ?? 1600,
            ...(withEffort ? extras(p, opts.speed) : {}),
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
  } catch (err) {
    await failed();
    throw err;
  }
  const { result: stream, model, backupModel } = started;
  let usage: { prompt_tokens?: number; completion_tokens?: number } | null = null;
  let firstTokenAt: number | null = null;
  try {
    for await (const part of stream) {
      if (part.usage) usage = part.usage;
      const delta = part.choices?.[0]?.delta?.content;
      if (delta) {
        firstTokenAt ??= Date.now();
        yield delta;
      }
    }
  } catch (err) {
    await logUsage(meta, { provider: p.name, model, startedAt: run.startedAt, firstTokenAt, ok: false, fallback: run.fallback || backupModel });
    throw err;
  }
  await logUsage(meta, { provider: p.name, model, usage, startedAt: run.startedAt, firstTokenAt, ok: true, fallback: run.fallback || backupModel });
}

export async function complete(
  p: ProviderConfig,
  meta: CallMeta,
  messages: ChatMessage[],
  opts: CallOptions & { json?: boolean } = {},
): Promise<string> {
  const startedAt = Date.now();
  const outbound = redactMessages(messages);
  if (!p.fallback) return completeOnce(p, meta, outbound, opts, { startedAt, fallback: false });
  const deadline = opts.deadlineMs ?? 90_000;
  try {
    return await completeOnce(p, meta, outbound, { ...opts, deadlineMs: Math.round(deadline * PRIMARY_SHARE) }, { startedAt, fallback: false });
  } catch (err) {
    logProviderFallback(p, err);
    return completeOnce(p.fallback, meta, outbound, { ...opts, model: null, deadlineMs: deadline }, { startedAt, fallback: true });
  }
}

async function completeOnce(
  p: ProviderConfig,
  meta: CallMeta,
  messages: ChatMessage[],
  opts: CallOptions & { json?: boolean },
  run: RunInfo,
): Promise<string> {
  let done;
  try {
    done = await withFallback(p, opts.model, opts.deadlineMs ?? 90_000, async (m, req) => {
      const request = (json: boolean, withEffort: boolean) =>
        clientFor(p).chat.completions.create(
          {
            model: m,
            messages,
            temperature: opts.temperature ?? 0.3,
            max_tokens: opts.maxTokens ?? 4000,
            ...(json ? { response_format: { type: "json_object" as const } } : {}),
            ...(withEffort ? extras(p, opts.speed) : {}),
          },
          req,
        );
      let json = !!opts.json;
      let withEffort = true;
      for (let i = 0; ; i++) {
        try {
          return await request(json, withEffort);
        } catch (err) {
          // The prompt already asks for JSON and extractJson copes with fences, so JSON mode is a nice-to-have.
          if (i < 2 && json && jsonModeRefused(err)) json = false;
          else if (i < 2 && withEffort && effortRefused(err)) withEffort = false;
          else throw err;
        }
      }
    });
  } catch (err) {
    await logUsage(meta, { provider: p.name, model: pickModel(p, opts.model), startedAt: run.startedAt, ok: false, fallback: run.fallback });
    throw err;
  }
  const { result: res, model, backupModel } = done;
  await logUsage(meta, { provider: p.name, model, usage: res.usage, startedAt: run.startedAt, ok: true, fallback: run.fallback || backupModel });
  return res.choices[0]?.message?.content ?? "";
}

function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new Error("Model did not return JSON");
  }
}

/** Asks for JSON, validates it, and retries once with the validation error. */
export async function completeJson<T>(
  p: ProviderConfig,
  meta: CallMeta,
  messages: ChatMessage[],
  schema: z.ZodType<T>,
  opts: CallOptions = {},
): Promise<T> {
  let lastErr = "";
  const convo = [...messages];
  const end = Date.now() + (opts.deadlineMs ?? 90_000);
  for (let attempt = 0; attempt < 2; attempt++) {
    const left = end - Date.now();
    if (attempt > 0 && left < 5000) break;
    const raw = await complete(p, meta, convo, { ...opts, json: true, deadlineMs: Math.max(left, 5000) });
    try {
      return schema.parse(extractJson(raw));
    } catch (err) {
      lastErr = err instanceof Error ? err.message.slice(0, 800) : String(err);
      convo.push({ role: "assistant", content: raw.slice(0, 6000) });
      convo.push({ role: "user", content: `That JSON did not match the required shape: ${lastErr}\nReturn the corrected JSON only.` });
    }
  }
  throw new Error(`The AI model returned an unexpected format (${lastErr.slice(0, 200)})`);
}

export async function embed(provider: ProviderConfig, meta: CallMeta, texts: string[]): Promise<number[][] | null> {
  const p = provider.embedWith ?? provider;
  if (!p.embeddingModel || !texts.length) return null;
  const startedAt = Date.now();
  const record = { provider: p.name, model: p.embeddingModel, startedAt, fallback: false };
  let res;
  try {
    // Questions and uploaded passages, with personal details cut before they leave.
    res = await clientFor(p).embeddings.create({ model: p.embeddingModel, input: texts.map(redactPersonal) }, { timeout: 20_000, maxRetries: 1 });
  } catch (err) {
    await logUsage(meta, { ...record, ok: false });
    throw err;
  }
  await logUsage(meta, { ...record, ok: true, usage: { prompt_tokens: res.usage?.prompt_tokens, completion_tokens: 0 } });
  return res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding as number[]);
}

/** Quick connection test used by the admin settings page. */
export async function testProvider(p: ProviderConfig): Promise<{ ok: boolean; message: string }> {
  try {
    const out = await clientFor(p).chat.completions.create({
      model: p.defaultModel,
      messages: [{ role: "user", content: "Reply with the single word: ready" }],
      // Thinking models spend output tokens before they answer, so leave room.
      max_tokens: p.gemini ? 200 : 5,
      ...extras(p, "fast"),
    }, { timeout: 30_000, maxRetries: 0 });
    return { ok: true, message: `Connected. ${p.defaultModel} replied "${(out.choices[0]?.message?.content || "").trim()}".` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `${friendlyAiError(err)} (${redactSecrets(msg, p.apiKey).slice(0, 240)})` };
  }
}
