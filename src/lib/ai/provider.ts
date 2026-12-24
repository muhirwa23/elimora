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
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export interface CallMeta {
  institutionId: string | null;
  userId?: string | null;
  purpose: string;
}

function envProvider(): ProviderConfig | null {
  const baseUrl = process.env.ELIMORA_LLM_BASE_URL;
  const apiKey = process.env.ELIMORA_LLM_API_KEY;
  const models = (process.env.ELIMORA_LLM_MODELS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!baseUrl || !apiKey || !models.length) return null;
  return {
    source: "environment",
    name: "Default provider",
    baseUrl,
    apiKey,
    models: models.map((id) => ({ id, label: id })),
    defaultModel: models[0],
    embeddingModel: process.env.ELIMORA_EMBEDDING_MODEL || null,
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
  const res = await clientFor(p).chat.completions.create({
    model,
    messages,
    temperature: opts.temperature ?? 0.3,
    max_tokens: opts.maxTokens ?? 4000,
    ...(opts.json ? { response_format: { type: "json_object" as const } } : {}),
  });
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
      max_tokens: 5,
    });
    return { ok: true, message: `Connected. ${p.defaultModel} replied "${(out.choices[0]?.message?.content || "").trim()}".` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: msg.slice(0, 300) };
  }
}
