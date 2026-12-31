import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in database that records each ai_usage insert, so the provider's usage log can be checked.
const db = vi.hoisted(() => ({ inserts: [] as { query: string; values: unknown[] }[], queries: [] as string[], migrated: 0 }));
vi.mock("@/lib/db", () => {
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    db.queries.push(query);
    if (/insert into ai_usage/.test(query)) db.inserts.push({ query, values });
    return Promise.resolve([]);
  };
  const tx = Object.assign((s: TemplateStringsArray, ...v: unknown[]) => sql(s, ...v), { unsafe: async () => { db.migrated++; return []; } });
  return { db: () => Object.assign(sql, { begin: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) }) };
});

import { complete, embed, envProvider, streamChat, type ProviderConfig } from "@/lib/ai/provider";
import {
  AI_USAGE_METRICS_SQL,
  SCHEMA_RETRY_AFTER_MS,
  SCHEMA_WAIT_MS,
  SchemaNotReady,
  ensureAiUsageMetricsSchema,
  schemaGuard,
  TARGET_RWF,
  buildReport,
  costMicros,
  parsePrices,
  parseRate,
  percentile,
  share,
  type StudentGroupRow,
  type UsageGroupRow,
} from "@/lib/ai/metrics";

describe("migration 0015 at runtime", () => {
  it("matches db/migrations/0015_ai_usage_metrics.sql", () => {
    expect(AI_USAGE_METRICS_SQL).toBe(fs.readFileSync("db/migrations/0015_ai_usage_metrics.sql", "utf8"));
  });
  it("only adds nullable columns and an index, safely twice", () => {
    expect(AI_USAGE_METRICS_SQL).not.toMatch(/not null|drop /i);
    expect(AI_USAGE_METRICS_SQL.match(/add column if not exists/g)).toHaveLength(6);
  });
});

describe("the schema check never stalls AI calls", () => {
  it("sets a 2 s lock timeout and a statement timeout inside the transaction, before taking the lock", async () => {
    await ensureAiUsageMetricsSchema();
    const lock = db.queries.findIndex((q) => /pg_advisory_xact_lock/.test(q));
    const lockTimeout = db.queries.findIndex((q) => /set local lock_timeout = '2s'/.test(q));
    const statementTimeout = db.queries.findIndex((q) => /set local statement_timeout = '\d+s'/.test(q));
    expect(lockTimeout).toBeGreaterThanOrEqual(0);
    expect(statementTimeout).toBeGreaterThanOrEqual(0);
    expect(lockTimeout).toBeLessThan(lock);
    expect(statementTimeout).toBeLessThan(lock);
  });

  it("runs once and keeps a success", async () => {
    let runs = 0;
    const g = schemaGuard(async () => {
      runs++;
    });
    await Promise.all([g.ensure(), g.ensure(), g.ensureWithin()]);
    await g.ensure();
    expect(runs).toBe(1);
  });

  it("remembers a failure for 5 minutes instead of trying on every call, then tries again", async () => {
    let t = 1_000_000;
    let runs = 0;
    let fail = true;
    const g = schemaGuard(
      async () => {
        runs++;
        if (fail) throw Object.assign(new Error("lock timeout"), { code: "55P03" });
      },
      { now: () => t },
    );
    await expect(g.ensure()).rejects.toMatchObject({ code: "55P03" });
    for (let i = 0; i < 5; i++) await expect(g.ensureWithin()).rejects.toBeInstanceOf(SchemaNotReady);
    t += SCHEMA_RETRY_AFTER_MS - 1;
    await expect(g.ensure()).rejects.toBeInstanceOf(SchemaNotReady);
    expect(runs).toBe(1);
    t += 1;
    fail = false;
    await g.ensure();
    expect(runs).toBe(2);
  });

  it("stops waiting after 3 s, and while that slow check still runs later calls don't wait at all", async () => {
    vi.useFakeTimers();
    try {
      let finish: () => void = () => {};
      let runs = 0;
      const g = schemaGuard(() => {
        runs++;
        return new Promise<void>((resolve) => (finish = resolve));
      });
      const first = g.ensureWithin();
      const firstResult = expect(first).rejects.toBeInstanceOf(SchemaNotReady);
      await vi.advanceTimersByTimeAsync(SCHEMA_WAIT_MS - 1);
      let settled = false;
      first.catch(() => {}).finally(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await firstResult;
      // Still running: refused at once, with no new 3 s wait and no second run.
      await expect(g.ensureWithin()).rejects.toBeInstanceOf(SchemaNotReady);
      expect(runs).toBe(1);
      finish();
      await vi.advanceTimersByTimeAsync(0);
      await g.ensureWithin();
      expect(runs).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is what the usage log waits on", () => {
    const provider = fs.readFileSync("src/lib/ai/provider.ts", "utf8");
    const log = provider.slice(provider.indexOf("export async function logUsage"), provider.indexOf("/** Extra request fields"));
    expect(log).toMatch(/await ensureAiUsageMetricsSchemaWithin\(\)/);
    expect(log).not.toMatch(/await ensureAiUsageMetricsSchema\(\)/);
  });
});

describe("prices from AI_PRICES_USD_PER_MTOK", () => {
  it("is empty and valid when not set", () => {
    expect(parsePrices(undefined)).toEqual({ prices: new Map(), invalid: false });
    expect(parsePrices("  ")).toEqual({ prices: new Map(), invalid: false });
  });
  it("reads a table of models, with out defaulting to 0 for embeddings", () => {
    const { prices, invalid } = parsePrices('{"model-a":{"in":0.25,"out":1.5}," emb ":{"in":0.1}}');
    expect(invalid).toBe(false);
    expect(prices.get("model-a")).toEqual({ in: 0.25, out: 1.5 });
    expect(prices.get("emb")).toEqual({ in: 0.1, out: 0 });
  });
  it("refuses bad JSON, negative or text prices and unknown keys, and then uses no price at all", () => {
    for (const raw of ["{", "[]", '{"m":{"in":-1,"out":0}}', '{"m":{"in":"0.1","out":0}}', '{"m":{"in":1,"out":1,"cached":0}}', '{"m":null}']) {
      expect(parsePrices(raw), raw).toEqual({ prices: new Map(), invalid: true });
    }
  });
  it("costs tokens × dollars per million tokens, in micro-dollars, or null without a price", () => {
    const { prices } = parsePrices('{"m":{"in":0.25,"out":1.5}}');
    // 2,000 × 0.25 + 1,000 × 1.5 = 2,000 micro-dollars = $0.002
    expect(costMicros(prices, "m", 2000, 1000)).toBe(2000);
    expect(costMicros(prices, "m", 0, 0)).toBe(0);
    expect(costMicros(prices, "m", 3, 0)).toBe(1);
    expect(costMicros(prices, "other", 2000, 1000)).toBeNull();
  });
});

describe("USD_RWF", () => {
  it("reads a positive rate, else null", () => {
    expect(parseRate("1450")).toBe(1450);
    expect(parseRate(" 1,450.5 ")).toBe(1450.5);
    for (const raw of [undefined, "", "0", "-3", "abc"]) expect(parseRate(raw), String(raw)).toBeNull();
  });
});

describe("stats maths", () => {
  it("percentile interpolates like percentile_cont", () => {
    expect(percentile([], 0.5)).toBeNull();
    expect(percentile([700], 0.9)).toBe(700);
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(3); // 2.5 rounds to 3
    expect(percentile([100, 300], 0.5)).toBe(200);
    // 10 values: p90 sits at index 8.1, between 900 and 1000.
    expect(percentile([1000, 100, 200, 300, 400, 500, 600, 700, 800, 900], 0.9)).toBe(910);
    expect(percentile([5, 1, 3], 0.5)).toBe(3);
    expect(percentile([5, 1, 3], 0)).toBe(1);
    expect(percentile([5, 1, 3], 1)).toBe(5);
  });
  it("share is null for nothing", () => {
    expect(share(0, 0)).toBeNull();
    expect(share(1, 4)).toBe(0.25);
  });
});

const g = (o: Partial<UsageGroupRow>): UsageGroupRow => ({
  model: "m", purpose: "chat", requests: 0, promptTokens: 0, completionTokens: 0, costMicros: null, unpriced: 0, errors: 0, fallbacks: 0, ...o,
});
const s = (o: Partial<StudentGroupRow>): StudentGroupRow => ({ kind: null, requests: 0, costMicros: null, unpriced: 0, students: 0, ...o });

describe("buildReport", () => {
  const prices = parsePrices('{"m":{"in":1,"out":1}}');

  it("adds up requests, tokens, cost, errors and fallbacks", () => {
    const rep = buildReport({
      range: "30d",
      groups: [
        g({ requests: 8, promptTokens: 800, completionTokens: 200, costMicros: 1_000_000, errors: 1, fallbacks: 2 }),
        g({ purpose: "embed", model: "e", requests: 2, promptTokens: 50, costMicros: null, unpriced: 2 }),
      ],
      timings: [],
      students: [],
      prices,
      usdRwf: null,
    });
    expect(rep.range).toEqual({ key: "30d", days: 30 });
    expect(rep.totals).toMatchObject({ requests: 10, promptTokens: 850, completionTokens: 200, costUsd: 1, unpriced: 2, errors: 1, fallbacks: 2, errorRate: 0.1, fallbackRate: 0.2 });
    expect(rep.rows.map((r) => r.purpose)).toEqual(["chat", "embed"]);
    expect(rep.rows[0].costUsd).toBe(1);
    expect(rep.rows[1].costUsd).toBeNull();
    expect(rep.prices).toEqual({ configured: true, invalid: false });
  });

  it("gives chat speed from the timings, ignoring missing first-token times", () => {
    const rep = buildReport({
      range: "7d", groups: [], students: [], prices, usdRwf: null,
      timings: [{ msFirstToken: 400, msTotal: 3000 }, { msFirstToken: 600, msTotal: 5000 }, { msFirstToken: null, msTotal: 4000 }],
    });
    expect(rep.chatSpeed.samples).toBe(3);
    expect(rep.chatSpeed.firstToken).toEqual({ median: 500, p90: 580 });
    expect(rep.chatSpeed.total).toEqual({ median: 4000, p90: 4800 });
    expect(rep.totals.errorRate).toBeNull();
  });

  it("works out cost per active student per term and compares it to the targets", () => {
    // 120 days ("this term"): school $10 over 10 students = $1 each; at 1,000 RWF/$ that's 1,000 RWF, under 1,200.
    const rep = buildReport({
      range: "term", groups: [], timings: [], prices, usdRwf: 1000,
      students: [
        s({ kind: "school", costMicros: 10_000_000, students: 10 }),
        s({ kind: "university", costMicros: 30_000_000, students: 10 }),
        s({ kind: "other", costMicros: 1_000_000, students: 0, unpriced: 1 }),
        s({ kind: null, costMicros: 41_000_000, students: 20, unpriced: 1 }),
      ],
    });
    const [school, uni, other, all] = rep.perStudent;
    expect(school).toMatchObject({ group: "school", students: 10, costUsd: 10, perStudentUsd: 1, perTermUsd: 1, perTermRwf: 1000, targetRwf: TARGET_RWF.school, onTarget: true, partial: false });
    expect(uni).toMatchObject({ group: "university", perStudentUsd: 3, perTermRwf: 3000, targetRwf: TARGET_RWF.university, onTarget: false });
    expect(other).toMatchObject({ group: "other", students: 0, perStudentUsd: null, targetRwf: null, onTarget: null, partial: true });
    expect(all).toMatchObject({ group: "all", students: 20, costUsd: 41, perStudentUsd: 2.05, partial: true, onTarget: null });
  });

  it("carries a short range over a whole term", () => {
    const rep = buildReport({
      range: "30d", groups: [], timings: [], prices, usdRwf: 1000,
      students: [s({ kind: "school", costMicros: 3_000_000, students: 10 })],
    });
    // $0.30 each in 30 days → $1.20 over 120 days → 1,200 RWF: exactly on target.
    expect(rep.perStudent[0].perStudentUsd).toBeCloseTo(0.3);
    expect(rep.perStudent[0].perTermUsd).toBeCloseTo(1.2);
    expect(rep.perStudent[0].perTermRwf).toBeCloseTo(1200);
  });

  it("keeps dollars and can't compare when the exchange rate isn't set", () => {
    const rep = buildReport({ range: "term", groups: [], timings: [], prices, usdRwf: null, students: [s({ kind: "school", costMicros: 5_000_000, students: 5 })] });
    expect(rep.usdRwf).toBeNull();
    expect(rep.perStudent[0]).toMatchObject({ perTermUsd: 1, perTermRwf: null, onTarget: null });
  });

  it("has no cost at all when nothing is priced", () => {
    const rep = buildReport({
      range: "7d", groups: [g({ requests: 3, unpriced: 3 })], timings: [], prices: parsePrices(undefined), usdRwf: null,
      students: [s({ kind: "school", students: 2, unpriced: 3 })],
    });
    expect(rep.totals.costUsd).toBeNull();
    expect(rep.prices.configured).toBe(false);
    expect(rep.perStudent[0]).toMatchObject({ students: 2, costUsd: null, perStudentUsd: null, onTarget: null });
  });
});

// ---------------------------------------------------------------- the provider: what leaves, and what is logged

const DS_KEY = "sk-deepseekTEST1234567890abcdef";
const GM_KEY = "AIzaTESTkey_1234567890abcdefghijklmno";
let server: http.Server;
let base = "";
let deepseekStatus = 200;
const seen: { path: string; body: Record<string, unknown> }[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      seen.push({ path: req.url ?? "", body });
      const send = (status: number, obj: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(obj));
      };
      if (req.url?.startsWith("/ds/") && deepseekStatus !== 200) return send(deepseekStatus, { error: { message: "Authentication Fails" } });
      if (req.url?.endsWith("/embeddings")) {
        return send(200, { object: "list", data: (body.input as string[]).map((_, i) => ({ object: "embedding", index: i, embedding: [i] })), model: body.model, usage: { prompt_tokens: 7, total_tokens: 7 } });
      }
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta: { content: "Hello" } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: body.model, choices: [], usage: { prompt_tokens: 2000, completion_tokens: 1000 } })}\n\n`);
        res.end("data: [DONE]\n\n");
        return;
      }
      send(200, { id: "1", object: "chat.completion", model: body.model, choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 4 } });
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
  db.inserts.length = 0;
  vi.stubEnv("AI_PRICES_USD_PER_MTOK", '{"deepseek-flash":{"in":0.25,"out":1.5}}');
});

const provider = (): ProviderConfig => envProvider({
  DEEPSEEK_API: DS_KEY, DEEPSEEK_BASE_URL: `${base}/ds/`, GEMINI_API_KEY: GM_KEY, GEMINI_BASE_URL: `${base}/gm/`, GEMINI_FALLBACK_MODEL: "none",
})!;
const meta = { institutionId: null, userId: null, purpose: "chat" };
const COLUMNS = ["institution_id", "user_id", "purpose", "model", "prompt_tokens", "completion_tokens", "provider", "ms_total", "ms_first_token", "ok", "fallback", "cost_usd_micros"];
const logged = () => db.inserts.map((i) => Object.fromEntries(COLUMNS.map((c, n) => [c, i.values[n]])));

describe("provider: personal details are cut before text leaves", () => {
  it("redacts every chat message, the memory block in the system message included", async () => {
    await complete(provider(), meta, [
      { role: "system", content: "Memory: the student wrote 0788123456 last time." },
      { role: "user", content: "My email is jb@gmail.com. Solve 6CO2 + 6H2O for 2026." },
    ]);
    const sent = JSON.stringify(seen[0].body.messages);
    expect(sent).not.toMatch(/0788123456|jb@gmail/);
    expect(sent).toContain("[phone]");
    expect(sent).toContain("My email is [email]. Solve 6CO2 + 6H2O for 2026.");
  });

  it("redacts streamed questions and embedded texts", async () => {
    for await (const piece of streamChat(provider(), meta, [{ role: "user", content: "call +250 788 123 456" }])) void piece;
    expect(JSON.stringify(seen[0].body.messages)).toContain("call [phone]");
    await embed(provider(), meta, ["ID 1199080012345012", "page 45"]);
    expect(seen.at(-1)!.body.input).toEqual(["ID [national ID]", "page 45"]);
  });
});

describe("provider: speed and cost are logged", () => {
  it("logs a stream with its provider, first-token time, total time and cost", async () => {
    let out = "";
    for await (const piece of streamChat(provider(), meta, [{ role: "user", content: "hi" }])) out += piece;
    expect(out).toBe("Hello");
    const [row] = logged();
    expect(row).toMatchObject({ purpose: "chat", model: "deepseek-flash", provider: "DeepSeek", prompt_tokens: 2000, completion_tokens: 1000, ok: true, fallback: false });
    // 2,000 × 0.25 + 1,000 × 1.5 micro-dollars.
    expect(row.cost_usd_micros).toBe(2000);
    expect(typeof row.ms_first_token).toBe("number");
    expect(row.ms_total as number).toBeGreaterThanOrEqual(row.ms_first_token as number);
    expect(db.inserts[0].query).not.toMatch(/content|messages/);
  });

  it("logs a failure with zero tokens, then the fallback's answer as a fallback", async () => {
    deepseekStatus = 401;
    expect(await complete(provider(), meta, [{ role: "user", content: "hi" }])).toBe("ok");
    const rows = logged();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ provider: "DeepSeek", ok: false, prompt_tokens: 0, completion_tokens: 0, fallback: false, cost_usd_micros: 0, ms_first_token: null });
    // Gemini has no price in the table, so its cost stays empty.
    expect(rows[1]).toMatchObject({ provider: "Google Gemini", ok: true, fallback: true, prompt_tokens: 10, completion_tokens: 4, cost_usd_micros: null });
  });

  it("logs a stream that falls back before any words", async () => {
    deepseekStatus = 401;
    for await (const piece of streamChat(provider(), meta, [{ role: "user", content: "hi" }])) void piece;
    expect(logged().map((r) => [r.provider, r.ok, r.fallback])).toEqual([["DeepSeek", false, false], ["Google Gemini", true, true]]);
  });

  it("logs embeddings, and keeps cost empty when the price setting is broken", async () => {
    vi.stubEnv("AI_PRICES_USD_PER_MTOK", "{not json");
    await embed(provider(), meta, ["a"]);
    expect(logged()[0]).toMatchObject({ provider: "Google Gemini", model: "gemini-embedding-001", prompt_tokens: 7, ok: true, cost_usd_micros: null, ms_first_token: null });
  });
});
