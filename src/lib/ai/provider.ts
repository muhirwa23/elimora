import OpenAI from "openai";
import type { z } from "zod";
import { db } from "../db";
import { decryptSecret } from "../crypto";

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
  reasoningEffort?: "minimal" | "low" | "medium" | "high";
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
type Env = Record<string, string | undefined>;
const EFFORTS = ["minimal", "low", "medium", "high"] as const;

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
 * GEMINI_EMBEDDING_MODEL (optional, "none" turns meaning-based search off), GEMINI_REASONING_EFFORT (optional).
 */
export function geminiProvider(env: Env = process.env): ProviderConfig | null {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  const models = (env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL).split(",").map((m) => m.trim()).filter(Boolean);
  const embedding = (env.GEMINI_EMBEDDING_MODEL ?? "").trim();
  const effort = (env.GEMINI_REASONING_EFFORT ?? "low").trim().toLowerCase();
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
  };
}

export function envProvider(env: Env = process.env): ProviderConfig | null {
  const gemini = geminiProvider(env);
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

const clients = new Map<string, OpenAI>();
function clientFor(p: ProviderConfig): OpenAI {
  const key = `${p.baseUrl}|${p.apiKey.slice(-6)}`;
  let c = clients.get(key);
  if (!c) {
    c = new OpenAI({ baseURL: p.baseUrl, apiKey: p.apiKey, timeout: 120_000, maxRetries: 2 });
    clients.set(key, c);
  }
  return c;
}

export function pickModel(p: ProviderConfig, requested?: string | null): string {
  if (requested && requested !== "auto" && p.models.some((m) => m.id === requested)) return requested;
  return p.defaultModel;
}

async function logUsage(meta: CallMeta, model: string, usage?: { prompt_tokens?: number; completion_tokens?: number } | null) {
  try {
    await db()`insert into ai_usage (institution_id, user_id, purpose, model, prompt_tokens, completion_tokens)
      values (${meta.institutionId}, ${meta.userId ?? null}, ${meta.purpose}, ${model}, ${usage?.prompt_tokens ?? 0}, ${usage?.completion_tokens ?? 0})`;
  } catch (err) {
    console.error("usage log failed", err);
  }
}

/** Extra request fields per provider. Gemini 3 models always think; a low level keeps answers quick and cheap. */
function extras(p: ProviderConfig): Record<string, unknown> {
  return p.gemini && p.reasoningEffort ? { reasoning_effort: p.reasoningEffort } : {};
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
  if (/timed? ?out|etimedout|econnreset|fetch failed|connection error/.test(msg)) {
    return "Couldn't reach the AI model. Please try again.";
  }
  return "The AI model couldn't finish this. Please try again.";
}

/** True when the provider refused JSON mode itself (some OpenAI-compatible endpoints do), so we can retry without it. */
function jsonModeRefused(err: unknown): boolean {
  return statusOf(err) === 400 && /response_format|json_object|json mode|response_mime_type/i.test(err instanceof Error ? err.message : String(err));
}

export async function* streamChat(
  p: ProviderConfig,
  meta: CallMeta,
  messages: ChatMessage[],
  opts: { model?: string | null; temperature?: number; maxTokens?: number } = {},
): AsyncGenerator<string> {
  const model = pickModel(p, opts.model);
  const stream = await clientFor(p).chat.completions.create({
    model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    temperature: opts.temperature ?? 0.3,
    max_tokens: opts.maxTokens ?? 1600,
    ...extras(p),
  });
  let usage: { prompt_tokens?: number; completion_tokens?: number } | null = null;
  for await (const part of stream) {
    if (part.usage) usage = part.usage;
    const delta = part.choices?.[0]?.delta?.content;
    if (delta) yield delta;
  }
  await logUsage(meta, model, usage);
}

export async function complete(
  p: ProviderConfig,
  meta: CallMeta,
  messages: ChatMessage[],
  opts: { model?: string | null; temperature?: number; maxTokens?: number; json?: boolean } = {},
): Promise<string> {
  const model = pickModel(p, opts.model);
  const request = (json: boolean) =>
    clientFor(p).chat.completions.create({
      model,
      messages,
      temperature: opts.temperature ?? 0.3,
      max_tokens: opts.maxTokens ?? 4000,
      ...(json ? { response_format: { type: "json_object" as const } } : {}),
      ...extras(p),
    });
  let res;
  try {
    res = await request(!!opts.json);
  } catch (err) {
    // The prompt already asks for JSON and extractJson copes with fences, so JSON mode is a nice-to-have.
    if (!opts.json || !jsonModeRefused(err)) throw err;
    res = await request(false);
  }
  await logUsage(meta, model, res.usage);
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
  opts: { model?: string | null; temperature?: number; maxTokens?: number } = {},
): Promise<T> {
  let lastErr = "";
  const convo = [...messages];
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await complete(p, meta, convo, { ...opts, json: true });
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

export async function embed(p: ProviderConfig, meta: CallMeta, texts: string[]): Promise<number[][] | null> {
  if (!p.embeddingModel || !texts.length) return null;
  const res = await clientFor(p).embeddings.create({ model: p.embeddingModel, input: texts });
  await logUsage(meta, p.embeddingModel, { prompt_tokens: res.usage?.prompt_tokens, completion_tokens: 0 });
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
      ...extras(p),
    });
    return { ok: true, message: `Connected. ${p.defaultModel} replied "${(out.choices[0]?.message?.content || "").trim()}".` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `${friendlyAiError(err)} (${redactSecrets(msg, p.apiKey).slice(0, 240)})` };
  }
}
