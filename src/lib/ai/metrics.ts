// Speed and cost of AI calls: migration 0015, the price table from server settings, and the maths behind the
// team console's AI usage page. Prices are never written in code: they come from AI_PRICES_USD_PER_MTOK, so a
// model without a price simply has no cost.
import { z } from "zod";
import { db } from "../db";

type Env = Record<string, string | undefined>;

// ---------------------------------------------------------------- migration 0015 at runtime

/** The SQL of migration 0015, kept equal to db/migrations/0015_ai_usage_metrics.sql (a test checks). */
export const AI_USAGE_METRICS_SQL = `-- Speed and cost of each AI call, so the team can see answer times, errors, fallbacks and cost per student.
-- All new columns are nullable: rows logged before this migration simply have no timing or cost.
alter table ai_usage
  add column if not exists provider text,
  add column if not exists ms_total int,
  add column if not exists ms_first_token int,
  add column if not exists ok boolean default true,
  add column if not exists fallback boolean,
  add column if not exists cost_usd_micros bigint;

-- The team console reads every institution's usage by date.
create index if not exists ai_usage_created_idx on ai_usage (created_at);
`;

/** After a failed check, AI calls skip it (and log without the new columns) for this long before trying again. */
export const SCHEMA_RETRY_AFTER_MS = 5 * 60_000;
/** The longest an AI call's usage log waits for the check before it logs without the new columns. */
export const SCHEMA_WAIT_MS = 3_000;

export class SchemaNotReady extends Error {
  constructor(reason: "failed-recently" | "slow") {
    super(reason === "slow" ? "Schema check is still running" : "Schema check failed recently");
    this.name = "SchemaNotReady";
  }
}

export interface SchemaGuard {
  /** Runs the check once per server; after a failure, refuses at once for retryAfterMs, then tries again. */
  ensure(): Promise<void>;
  /** The same, but never waits longer than ms; while a check that already ran too long is still going, refuses at once. */
  ensureWithin(ms?: number): Promise<void>;
}

/** Caches a schema check: one run at a time, success kept for good, failure remembered for a while. */
export function schemaGuard(apply: () => Promise<void>, opts: { retryAfterMs?: number; now?: () => number } = {}): SchemaGuard {
  const retryAfterMs = opts.retryAfterMs ?? SCHEMA_RETRY_AFTER_MS;
  const now = opts.now ?? Date.now;
  let ready: Promise<void> | null = null;
  let failedAt = -Infinity;
  let slow = false;

  function ensure(): Promise<void> {
    if (ready) return ready;
    if (now() - failedAt < retryAfterMs) return Promise.reject(new SchemaNotReady("failed-recently"));
    const run = apply()
      .catch((err) => {
        failedAt = now();
        ready = null;
        throw err;
      })
      .finally(() => {
        slow = false;
      });
    // Callers that stopped waiting (ensureWithin) must not leave an unhandled rejection behind.
    run.catch(() => {});
    ready = run;
    return run;
  }

  function ensureWithin(ms = SCHEMA_WAIT_MS): Promise<void> {
    const run = ensure();
    if (slow) return Promise.reject(new SchemaNotReady("slow"));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        slow = true;
        reject(new SchemaNotReady("slow"));
      }, ms);
      (timer as { unref?: () => void }).unref?.();
    });
    return Promise.race([run, timeout]).finally(() => clearTimeout(timer));
  }

  return { ensure, ensureWithin };
}

/** Applies migration 0015 when it hasn't run. Every statement in it is idempotent ("if not exists"). */
async function applyAiUsageMetrics(): Promise<void> {
  const sql = db();
  const [row] = await sql<{ idx: string | null; cost: boolean }[]>`
    select to_regclass('ai_usage_created_idx')::text as idx,
      exists (select 1 from information_schema.columns where table_name = 'ai_usage' and column_name = 'cost_usd_micros') as cost`;
  if (row?.idx && row.cost) return;
  await sql.begin(async (tx) => {
    // "alter table" needs a lock that every ai_usage insert would queue behind: wait 2 s at most, then give up.
    await tx`set local lock_timeout = '2s'`;
    await tx`set local statement_timeout = '10s'`;
    await tx`select pg_advisory_xact_lock(7310948261547015)`;
    await tx.unsafe(AI_USAGE_METRICS_SQL);
  });
}

const aiUsageSchema = schemaGuard(applyAiUsageMetrics);

/**
 * Applies migration 0015 once per server when it hasn't run, because Vercel doesn't run migrations.
 * After a failure it refuses at once for 5 minutes, then tries again.
 */
export function ensureAiUsageMetricsSchema(): Promise<void> {
  return aiUsageSchema.ensure();
}

/** For the usage log of an AI call: the same check, but waits at most SCHEMA_WAIT_MS. */
export function ensureAiUsageMetricsSchemaWithin(ms = SCHEMA_WAIT_MS): Promise<void> {
  return aiUsageSchema.ensureWithin(ms);
}

// ---------------------------------------------------------------- prices and exchange rate

export interface ModelPrice {
  /** US dollars per million prompt tokens. */
  in: number;
  /** US dollars per million completion tokens. */
  out: number;
}

const price = z.number().finite().nonnegative();
const PriceTable = z.record(z.string().trim().min(1), z.object({ in: price, out: price.default(0) }).strict());

export interface PriceSettings {
  prices: Map<string, ModelPrice>;
  /** True when AI_PRICES_USD_PER_MTOK is set but isn't valid JSON of the right shape; then no price is used. */
  invalid: boolean;
}

/** Reads AI_PRICES_USD_PER_MTOK, e.g. {"model-name":{"in":0.1,"out":0.4}} (US dollars per million tokens). */
export function parsePrices(raw: string | undefined | null): PriceSettings {
  const text = (raw ?? "").trim();
  if (!text) return { prices: new Map(), invalid: false };
  try {
    const parsed = PriceTable.parse(JSON.parse(text));
    return { prices: new Map(Object.entries(parsed).map(([k, v]) => [k.trim(), { in: v.in, out: v.out }])), invalid: false };
  } catch {
    return { prices: new Map(), invalid: true };
  }
}

let cached: { raw: string | undefined; settings: PriceSettings } | null = null;
let warned = false;

export function priceSettings(env: Env = process.env): PriceSettings {
  const raw = env.AI_PRICES_USD_PER_MTOK;
  if (cached && cached.raw === raw) return cached.settings;
  const settings = parsePrices(raw);
  cached = { raw, settings };
  if (settings.invalid && !warned) {
    warned = true;
    console.warn(JSON.stringify({ ai: "prices-invalid", setting: "AI_PRICES_USD_PER_MTOK" }));
  }
  return settings;
}

/**
 * Cost of one call in millionths of a US dollar, or null when the model has no price.
 * tokens × (USD per million tokens) is already in micro-dollars.
 */
export function costMicros(prices: Map<string, ModelPrice>, model: string, promptTokens: number, completionTokens: number): number | null {
  const p = prices.get(model);
  if (!p) return null;
  return Math.round(Math.max(0, promptTokens) * p.in + Math.max(0, completionTokens) * p.out);
}

/** USD_RWF: Rwandan francs per US dollar, or null when not set or not a positive number. */
export function parseRate(raw: string | undefined | null): number | null {
  const n = Number((raw ?? "").trim().replace(/,/g, ""));
  return (raw ?? "").trim() && Number.isFinite(n) && n > 0 ? n : null;
}

// ---------------------------------------------------------------- the maths behind the console page

export const RANGES = { "7d": 7, "30d": 30, term: 120 } as const;
export type RangeKey = keyof typeof RANGES;
/** A term or a semester, counted as 120 days. */
export const TERM_DAYS = 120;
/** Targets from the Algojua builder guide: AI cost per student per term (school) or semester (university), in RWF. */
export const TARGET_RWF = { school: 1200, university: 2400 } as const;

/** Percentile with linear interpolation between the nearest values (the same as Postgres percentile_cont). */
export function percentile(values: number[], p: number): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const pos = (v.length - 1) * Math.min(1, Math.max(0, p));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return Math.round(v[lo] + (v[hi] - v[lo]) * (pos - lo));
}

export const share = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

export interface UsageGroupRow {
  model: string;
  purpose: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  /** Sum of the priced rows, in micro-dollars. */
  costMicros: number | null;
  unpriced: number;
  errors: number;
  fallbacks: number;
}

export interface StudentGroupRow {
  /** "school", "university", "other" (training organisations, programmes, learners on their own), or null for the total. */
  kind: "school" | "university" | "other" | null;
  requests: number;
  costMicros: number | null;
  unpriced: number;
  students: number;
}

export interface Timing {
  msFirstToken: number | null;
  msTotal: number | null;
}

type Group = "school" | "university" | "other" | "all";

export interface PerStudent {
  group: Group;
  students: number;
  costUsd: number | null;
  /** Some requests in this group have no price, so the cost is too low. */
  partial: boolean;
  perStudentUsd: number | null;
  /** The same rate carried over a whole term or semester. */
  perTermUsd: number | null;
  perTermRwf: number | null;
  targetRwf: number | null;
  /** True when the per-term cost is at or under the target; null when it can't be compared. */
  onTarget: boolean | null;
}

export interface UsageReport {
  range: { key: RangeKey; days: number };
  prices: { configured: boolean; invalid: boolean };
  usdRwf: number | null;
  totals: {
    requests: number; promptTokens: number; completionTokens: number; costUsd: number | null; unpriced: number;
    errors: number; fallbacks: number; errorRate: number | null; fallbackRate: number | null;
  };
  rows: (Omit<UsageGroupRow, "costMicros"> & { costUsd: number | null })[];
  chatSpeed: {
    samples: number;
    firstToken: { median: number | null; p90: number | null };
    total: { median: number | null; p90: number | null };
  };
  perStudent: PerStudent[];
}

const usd = (micros: number | null) => (micros === null ? null : micros / 1e6);

function perStudentFor(group: Group, rows: StudentGroupRow[], days: number, usdRwf: number | null): PerStudent {
  const students = rows.reduce((a, r) => a + r.students, 0);
  const priced = rows.filter((r) => r.costMicros !== null);
  const costMicrosSum = priced.length ? priced.reduce((a, r) => a + (r.costMicros ?? 0), 0) : null;
  const partial = rows.some((r) => r.unpriced > 0);
  const costUsd = usd(costMicrosSum);
  const perStudentUsd = costUsd !== null && students > 0 ? costUsd / students : null;
  const perTermUsd = perStudentUsd !== null ? (perStudentUsd * TERM_DAYS) / days : null;
  const perTermRwf = perTermUsd !== null && usdRwf !== null ? perTermUsd * usdRwf : null;
  const targetRwf = group === "school" || group === "university" ? TARGET_RWF[group] : null;
  const onTarget = perTermRwf !== null && targetRwf !== null && !partial ? perTermRwf <= targetRwf : null;
  return { group, students, costUsd, partial, perStudentUsd, perTermUsd, perTermRwf, targetRwf, onTarget };
}

/** Turns the database totals into what the console shows. Pure, so the maths is unit-tested. */
export function buildReport(input: {
  range: RangeKey;
  groups: UsageGroupRow[];
  timings: Timing[];
  students: StudentGroupRow[];
  prices: PriceSettings;
  usdRwf: number | null;
}): UsageReport {
  const days = RANGES[input.range];
  const sum = (f: (r: UsageGroupRow) => number) => input.groups.reduce((a, r) => a + f(r), 0);
  const requests = sum((r) => r.requests);
  const errors = sum((r) => r.errors);
  const fallbacks = sum((r) => r.fallbacks);
  const priced = input.groups.filter((r) => r.costMicros !== null);
  const firsts = input.timings.map((t) => t.msFirstToken).filter((x): x is number => x !== null);
  const totals = input.timings.map((t) => t.msTotal).filter((x): x is number => x !== null);
  const byKind = (k: StudentGroupRow["kind"]) => input.students.filter((r) => r.kind === k);
  const total = input.students.find((r) => r.kind === null);
  return {
    range: { key: input.range, days },
    prices: { configured: input.prices.prices.size > 0, invalid: input.prices.invalid },
    usdRwf: input.usdRwf,
    totals: {
      requests,
      promptTokens: sum((r) => r.promptTokens),
      completionTokens: sum((r) => r.completionTokens),
      costUsd: priced.length ? usd(priced.reduce((a, r) => a + (r.costMicros ?? 0), 0)) : null,
      unpriced: sum((r) => r.unpriced),
      errors,
      fallbacks,
      errorRate: share(errors, requests),
      fallbackRate: share(fallbacks, requests),
    },
    rows: [...input.groups]
      .sort((a, b) => b.requests - a.requests || a.model.localeCompare(b.model) || a.purpose.localeCompare(b.purpose))
      .map(({ costMicros: c, ...r }) => ({ ...r, costUsd: usd(c) })),
    chatSpeed: {
      samples: Math.max(firsts.length, totals.length),
      firstToken: { median: percentile(firsts, 0.5), p90: percentile(firsts, 0.9) },
      total: { median: percentile(totals, 0.5), p90: percentile(totals, 0.9) },
    },
    perStudent: [
      perStudentFor("school", byKind("school"), days, input.usdRwf),
      perStudentFor("university", byKind("university"), days, input.usdRwf),
      perStudentFor("other", byKind("other"), days, input.usdRwf),
      perStudentFor("all", total ? [total] : [], days, input.usdRwf),
    ],
  };
}
