import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Usage logging writes to the database; these tests only exercise the HTTP side.
vi.mock("@/lib/db", () => ({ db: () => () => Promise.resolve([]) }));

import {
  DEEPSEEK_BASE_URL,
  DEEPSEEK_DEFAULT_MODEL,
  GEMINI_DEFAULT_EMBEDDING,
  complete,
  deepseekProvider,
  embed,
  envProvider,
  streamChat,
  type ProviderConfig,
} from "@/lib/ai/provider";

const DS_KEY = "sk-deepseekTEST1234567890abcdef";
const GM_KEY = "AIzaTESTkey_1234567890abcdefghijklmno";
const meta = { institutionId: null, purpose: "test" };

describe("DeepSeek settings", () => {
  it("is off without DEEPSEEK_API", () => {
    expect(deepseekProvider({})).toBeNull();
    expect(deepseekProvider({ DEEPSEEK_API: "  " })).toBeNull();
  });

  it("reads DEEPSEEK_API (or DEEPSEEK_API_KEY) with thinking off by default", () => {
    const p = deepseekProvider({ DEEPSEEK_API: ` ${DS_KEY} ` })!;
    expect(p.apiKey).toBe(DS_KEY);
    expect(p.baseUrl).toBe(DEEPSEEK_BASE_URL);
    expect(p.defaultModel).toBe(DEEPSEEK_DEFAULT_MODEL);
    expect(p.deepseek).toBe(true);
    expect(p.reasoningEffort).toBe("none");
    expect(p.embeddingModel).toBeNull();
    expect(deepseekProvider({ DEEPSEEK_API_KEY: DS_KEY })!.apiKey).toBe(DS_KEY);
    expect(deepseekProvider({ DEEPSEEK_API: DS_KEY, DEEPSEEK_REASONING_EFFORT: "max" })!.reasoningEffort).toBe("none");
  });

  it("is the server default when set, with Gemini behind it for fallback and embeddings", () => {
    const p = envProvider({ DEEPSEEK_API: DS_KEY, GEMINI_API_KEY: GM_KEY })!;
    expect(p.name).toBe("DeepSeek");
    expect(p.fallback?.name).toBe("Google Gemini");
    expect(p.embedWith?.name).toBe("Google Gemini");
    expect(p.embeddingModel).toBe(GEMINI_DEFAULT_EMBEDDING);
    // Without a DeepSeek key nothing changes.
    expect(envProvider({ GEMINI_API_KEY: GM_KEY })!.name).toBe("Google Gemini");
    // DeepSeek alone still works, just without a fallback.
    expect(envProvider({ DEEPSEEK_API: DS_KEY })!.fallback).toBeUndefined();
  });
});

let server: http.Server;
let base = "";
let deepseekStatus = 200;
const seen: { path: string; auth?: string; body: Record<string, unknown> }[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      seen.push({ path: req.url ?? "", auth: req.headers.authorization, body });
      const send = (status: number, obj: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(obj));
      };
      const isDeepseek = req.url?.startsWith("/ds/");
      if (isDeepseek && deepseekStatus !== 200) {
        return send(deepseekStatus, { error: { message: "Authentication Fails, Your api key is invalid", type: "authentication_error" } });
      }
      if (req.url?.endsWith("/embeddings")) {
        const input = body.input as string[];
        return send(200, { object: "list", data: input.map((_, i) => ({ object: "embedding", index: i, embedding: [i, 1] })), model: body.model, usage: { prompt_tokens: 1, total_tokens: 1 } });
      }
      const who = isDeepseek ? "deepseek" : "gemini";
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta: { content: `from ${who}` } }] })}\n\n`);
        res.end("data: [DONE]\n\n");
        return;
      }
      send(200, { id: "1", object: "chat.completion", model: body.model, choices: [{ index: 0, message: { role: "assistant", content: `from ${who}` }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
    });
  });
  server.keepAliveTimeout = 1;
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

beforeEach(() => {
  deepseekStatus = 200;
  seen.length = 0;
});

function provider(): ProviderConfig {
  return envProvider({
    DEEPSEEK_API: DS_KEY,
    DEEPSEEK_BASE_URL: `${base}/ds/`,
    GEMINI_API_KEY: GM_KEY,
    GEMINI_BASE_URL: `${base}/gm/`,
    GEMINI_FALLBACK_MODEL: "none",
  })!;
}

describe("DeepSeek calls", () => {
  it("answers from DeepSeek with thinking off", async () => {
    expect(await complete(provider(), meta, [{ role: "user", content: "hi" }])).toBe("from deepseek");
    expect(seen).toHaveLength(1);
    expect(seen[0].path).toBe("/ds/chat/completions");
    expect(seen[0].auth).toBe(`Bearer ${DS_KEY}`);
    expect(seen[0].body.model).toBe(DEEPSEEK_DEFAULT_MODEL);
    expect(seen[0].body.reasoning_effort).toBe("none");
  });

  it("falls back to Gemini when DeepSeek refuses its key", async () => {
    deepseekStatus = 401;
    expect(await complete(provider(), meta, [{ role: "user", content: "hi" }], { model: DEEPSEEK_DEFAULT_MODEL })).toBe("from gemini");
    const gemini = seen.find((s) => s.path.startsWith("/gm/"))!;
    expect(gemini.auth).toBe(`Bearer ${GM_KEY}`);
    // The DeepSeek model name is not sent to Gemini.
    expect(String(gemini.body.model)).not.toContain("deepseek");
  });

  it("streams from DeepSeek, and from Gemini when DeepSeek fails before any words", async () => {
    const collect = async () => {
      let out = "";
      for await (const piece of streamChat(provider(), meta, [{ role: "user", content: "hi" }])) out += piece;
      return out;
    };
    expect(await collect()).toBe("from deepseek");
    deepseekStatus = 401;
    expect(await collect()).toBe("from gemini");
  });

  it("makes embeddings with Gemini", async () => {
    const vecs = await embed(provider(), meta, ["a", "b"]);
    expect(vecs).toHaveLength(2);
    expect(seen.every((s) => s.path.startsWith("/gm/"))).toBe(true);
  });
});
