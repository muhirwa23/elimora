import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Usage logging writes to the database; these tests only exercise the HTTP side.
vi.mock("@/lib/db", () => ({ db: () => () => Promise.resolve([]) }));

import {
  GEMINI_BASE_URL,
  GEMINI_DEFAULT_EMBEDDING,
  GEMINI_DEFAULT_FALLBACK,
  GEMINI_DEFAULT_MODEL,
  complete,
  completeJson,
  embed,
  envProvider,
  friendlyAiError,
  geminiProvider,
  isGeminiUrl,
  redactSecrets,
  streamChat,
  testProvider,
} from "@/lib/ai/provider";

const KEY = "AIzaTESTkey_1234567890abcdefghijklmno";
const meta = { institutionId: null, purpose: "test" };

describe("Gemini settings", () => {
  it("is off without GEMINI_API_KEY", () => {
    expect(geminiProvider({})).toBeNull();
    expect(geminiProvider({ GEMINI_API_KEY: "   " })).toBeNull();
    expect(envProvider({})).toBeNull();
  });

  it("uses sensible defaults when only the key is set", () => {
    const p = geminiProvider({ GEMINI_API_KEY: ` ${KEY} ` })!;
    expect(p.apiKey).toBe(KEY);
    expect(p.baseUrl).toBe(GEMINI_BASE_URL);
    expect(p.defaultModel).toBe(GEMINI_DEFAULT_MODEL);
    expect(p.embeddingModel).toBe(GEMINI_DEFAULT_EMBEDDING);
    expect(p.reasoningEffort).toBe("low");
    expect(p.gemini).toBe(true);
    expect(p.source).toBe("environment");
  });

  it("reads the model list, embedding switch and thinking level", () => {
    const p = geminiProvider({
      GEMINI_API_KEY: KEY,
      GEMINI_MODEL: "gemini-3.5-flash-lite, gemini-3.8-flash",
      GEMINI_EMBEDDING_MODEL: "none",
      GEMINI_REASONING_EFFORT: "Minimal",
    })!;
    expect(p.defaultModel).toBe("gemini-3.5-flash-lite");
    expect(p.models.map((m) => m.id)).toEqual(["gemini-3.5-flash-lite", "gemini-3.8-flash"]);
    expect(p.embeddingModel).toBeNull();
    expect(p.reasoningEffort).toBe("minimal");
    expect(geminiProvider({ GEMINI_API_KEY: KEY, GEMINI_REASONING_EFFORT: "max" })!.reasoningEffort).toBe("low");
  });

  it("takes priority over the generic server provider", () => {
    const generic = { ELIMORA_LLM_BASE_URL: "https://api.deepseek.com", ELIMORA_LLM_API_KEY: "sk-x", ELIMORA_LLM_MODELS: "deepseek-chat" };
    expect(envProvider(generic)!.name).toBe("Default provider");
    expect(envProvider({ ...generic, GEMINI_API_KEY: KEY })!.name).toBe("Google Gemini");
  });

  it("recognises Gemini addresses", () => {
    expect(isGeminiUrl("https://generativelanguage.googleapis.com/v1beta/openai")).toBe(true);
    expect(isGeminiUrl("https://generativelanguage.googleapis.com.evil.test/")).toBe(false);
    expect(isGeminiUrl("not a url")).toBe(false);
  });
});

describe("error messages", () => {
  const err = (status: number, message: string) => Object.assign(new Error(message), { status });

  it("puts AI failures in plain words", () => {
    expect(friendlyAiError(err(400, "API key not valid. Please pass a valid API key."))).toMatch(/rejected its API key/);
    expect(friendlyAiError(err(403, "Permission denied"))).toMatch(/rejected its API key/);
    expect(friendlyAiError(err(429, "Resource has been exhausted (e.g. check quota)."))).toMatch(/usage limit/);
    expect(friendlyAiError(err(404, "models/gemini-9 is not found"))).toMatch(/model name/);
    expect(friendlyAiError(new Error("fetch failed"))).toMatch(/Couldn't reach/);
    expect(friendlyAiError(new Error("something odd"))).toMatch(/couldn't finish/);
  });

  it("never repeats the key", () => {
    const e = err(400, `API key not valid: ${KEY}`);
    expect(friendlyAiError(e)).not.toContain(KEY);
    expect(redactSecrets(`bad key ${KEY} and AIzaSyOTHERkey1234567890123456789`)).not.toMatch(/AIza/);
    expect(redactSecrets("token abcdefgh12 here", "abcdefgh12")).toBe("token [hidden] here");
  });
});

// A stand-in for Google's OpenAI-compatible endpoint that records what it receives.
type Seen = { path: string; auth: string | undefined; body: Record<string, unknown> };
let server: http.Server;
let base = "";
let seen: Seen[] = [];
let refuseJsonMode = false;
let badKey = false;
let busyModels = new Set<string>();
let hangModels = new Set<string>();
let refuseEffort = false;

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
      if (hangModels.has(String(body.model))) return; // never answers, like an overloaded model
      if (busyModels.has(String(body.model))) return send(503, { error: { code: 503, message: "The model is overloaded. Please try again later.", status: "UNAVAILABLE" } });
      if (refuseEffort && body.reasoning_effort) return send(400, { error: { code: 400, message: "Thinking level is not supported for this model.", status: "INVALID_ARGUMENT" } });
      if (badKey) return send(400, [{ error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } }]);
      if (req.url?.endsWith("/embeddings")) {
        const input = body.input as string[];
        return send(200, { object: "list", data: input.map((_, i) => ({ object: "embedding", index: i, embedding: [i, 0.5, 0.25] })), model: body.model, usage: { prompt_tokens: 3, total_tokens: 3 } });
      }
      if (refuseJsonMode && body.response_format) return send(400, { error: { code: 400, message: "Invalid JSON payload: response_format is not supported", status: "INVALID_ARGUMENT" } });
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        for (const piece of ["Cells ", "make ", "ATP."]) {
          res.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta: { content: piece } }] })}\n\n`);
        }
        res.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: body.model, choices: [], usage: { prompt_tokens: 5, completion_tokens: 3 } })}\n\n`);
        res.end("data: [DONE]\n\n");
        return;
      }
      const content = body.response_format || refuseJsonMode ? '```json\n{"answer":"ATP"}\n```' : "ready";
      send(200, { id: "1", object: "chat.completion", model: body.model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 2 } });
    });
  });
  server.keepAliveTimeout = 1;
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1beta/openai/`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  seen = [];
  refuseJsonMode = false;
  badKey = false;
  busyModels = new Set();
  hangModels = new Set();
  refuseEffort = false;
});

const provider = (extra: Record<string, string> = {}) => geminiProvider({ GEMINI_API_KEY: KEY, GEMINI_BASE_URL: base, ...extra })!;

describe("calls to Gemini", () => {
  it("sends the key as a bearer token, the model and a low thinking level", async () => {
    const out = await complete(provider(), meta, [{ role: "user", content: "hi" }]);
    expect(out).toBe("ready");
    expect(seen[0].path).toBe("/v1beta/openai/chat/completions");
    expect(seen[0].auth).toBe(`Bearer ${KEY}`);
    expect(seen[0].body.model).toBe(GEMINI_DEFAULT_MODEL);
    expect(seen[0].body.reasoning_effort).toBe("low");
  });

  it("streams answers", async () => {
    let text = "";
    for await (const d of streamChat(provider(), meta, [{ role: "user", content: "hi" }])) text += d;
    expect(text).toBe("Cells make ATP.");
    expect(seen[0].body.stream).toBe(true);
    expect(seen[0].body.reasoning_effort).toBe("low");
  });

  it("returns checked JSON for lessons and quizzes", async () => {
    const out = await completeJson(provider(), meta, [{ role: "user", content: "q" }], z.object({ answer: z.string() }));
    expect(out).toEqual({ answer: "ATP" });
    expect(seen[0].body.response_format).toEqual({ type: "json_object" });
  });

  it("retries without JSON mode if the endpoint refuses it", async () => {
    refuseJsonMode = true;
    const out = await completeJson(provider(), meta, [{ role: "user", content: "q" }], z.object({ answer: z.string() }));
    expect(out).toEqual({ answer: "ATP" });
    expect(seen.map((s) => Boolean(s.body.response_format))).toEqual([true, false]);
  });

  it("makes embeddings for meaning-based search", async () => {
    const vecs = await embed(provider(), meta, ["a", "b"]);
    expect(vecs).toEqual([[0, 0.5, 0.25], [1, 0.5, 0.25]]);
    expect(seen[0].body.model).toBe(GEMINI_DEFAULT_EMBEDDING);
  });

  it("gives a clear message for a wrong key, without the key", async () => {
    badKey = true;
    const err = await complete({ ...provider(), apiKey: KEY + "x" }, meta, [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(friendlyAiError(err)).toMatch(/rejected its API key/);
    const test = await testProvider({ ...provider(), apiKey: KEY + "y" });
    expect(test.ok).toBe(false);
    expect(test.message).toMatch(/rejected its API key/);
    expect(test.message).not.toContain(KEY);
  });

  it("test connection leaves room for thinking", async () => {
    const r = await testProvider(provider());
    expect(r.ok).toBe(true);
    expect(seen[0].body.max_tokens).toBe(200);
  });
});

describe("when Gemini is busy", () => {
  it("defaults to a lighter backup model", () => {
    expect(provider().fallbackModels).toEqual([GEMINI_DEFAULT_FALLBACK]);
    expect(geminiProvider({ GEMINI_API_KEY: KEY, GEMINI_FALLBACK_MODEL: "none" })!.fallbackModels).toEqual([]);
    expect(geminiProvider({ GEMINI_API_KEY: KEY, GEMINI_FALLBACK_MODEL: "a, b" })!.fallbackModels).toEqual(["a", "b"]);
  });

  it("switches to the backup model straight away", async () => {
    busyModels.add(GEMINI_DEFAULT_MODEL);
    const started = Date.now();
    const out = await complete(provider(), meta, [{ role: "user", content: "hi" }]);
    expect(out).toBe("ready");
    expect(seen.map((x) => x.body.model)).toEqual([GEMINI_DEFAULT_MODEL, GEMINI_DEFAULT_FALLBACK]);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("moves on when the main model hangs, within the time limit", async () => {
    hangModels.add(GEMINI_DEFAULT_MODEL);
    const started = Date.now();
    const out = await complete(provider(), meta, [{ role: "user", content: "hi" }], { deadlineMs: 8000 });
    expect(out).toBe("ready");
    expect(seen.map((x) => x.body.model)).toEqual([GEMINI_DEFAULT_MODEL, GEMINI_DEFAULT_FALLBACK]);
    expect(Date.now() - started).toBeLessThan(8500);
  }, 15000);

  it("gives up with a plain message instead of spinning when every model is busy", async () => {
    busyModels.add(GEMINI_DEFAULT_MODEL).add(GEMINI_DEFAULT_FALLBACK);
    const started = Date.now();
    const err = await completeJson(provider(), meta, [{ role: "user", content: "q" }], z.object({ answer: z.string() }), { deadlineMs: 10_000 }).catch((e) => e);
    expect(Date.now() - started).toBeLessThan(10_500);
    expect(friendlyAiError(err)).toMatch(/very busy/);
  }, 15000);

  it("with no backup model, waits a moment and tries once more", async () => {
    busyModels.add(GEMINI_DEFAULT_MODEL);
    const err = await complete(provider({ GEMINI_FALLBACK_MODEL: "none" }), meta, [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(seen.map((x) => x.body.model)).toEqual([GEMINI_DEFAULT_MODEL, GEMINI_DEFAULT_MODEL]);
    expect(friendlyAiError(err)).toMatch(/very busy/);
  });

  it("doesn't retry a wrong key", async () => {
    badKey = true;
    await complete(provider(), meta, [{ role: "user", content: "hi" }]).catch(() => null);
    expect(seen).toHaveLength(1);
  });

  it("streams chat from the backup model too", async () => {
    busyModels.add(GEMINI_DEFAULT_MODEL);
    let text = "";
    for await (const d of streamChat(provider(), meta, [{ role: "user", content: "hi" }], { speed: "fast" })) text += d;
    expect(text).toBe("Cells make ATP.");
    expect(seen.map((x) => x.body.model)).toEqual([GEMINI_DEFAULT_MODEL, GEMINI_DEFAULT_FALLBACK]);
  });
});

describe("speed", () => {
  it("quick answers think as little as possible", async () => {
    await complete(provider(), meta, [{ role: "user", content: "hi" }], { speed: "fast" });
    expect(seen[0].body.reasoning_effort).toBe("minimal");
  });

  it("drops the thinking level if a model refuses it", async () => {
    refuseEffort = true;
    const out = await complete(provider(), meta, [{ role: "user", content: "hi" }]);
    expect(out).toBe("ready");
    expect(seen.map((x) => "reasoning_effort" in x.body)).toEqual([true, false]);
  });
});
