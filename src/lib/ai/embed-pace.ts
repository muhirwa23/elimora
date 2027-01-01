import { createHash } from "node:crypto";
import { db } from "../db";
import type { ProviderConfig } from "./provider";

/**
 * Keeps embedding requests inside the provider's per-minute limit, shared by every app instance (the count is kept
 * in Postgres). Gemini's free tier allows 100 embedded passages a minute and counts each passage of a batch as one
 * request, so one upload of a long document, or two at once, used to run past it and fall back to word search.
 *
 * Uploads may use up to `uploadShare` of the limit; a student's question (one passage) may use all of it, so
 * questions still get meaning-based search while a long upload is being saved.
 */
const WINDOW_MS = 60_000;
/** Gemini's free-tier limit is 100 a minute; a little is kept back for timing differences between us and Google. */
const GEMINI_DEFAULT_PER_MINUTE = 95;
const UPLOAD_SHARE = 0.75;

export interface EmbedPace {
  key: string;
  perMinute: number;
  forUploads: number;
}

/** The pace for a provider, or null when it has no known limit. EMBED_REQUESTS_PER_MINUTE sets it (0 turns it off). */
export function embedPace(provider: ProviderConfig, env: Record<string, string | undefined> = process.env): EmbedPace | null {
  const p = provider.embedWith ?? provider;
  if (!p.embeddingModel) return null;
  const raw = env.EMBED_REQUESTS_PER_MINUTE?.trim();
  const set = raw ? Number(raw) : NaN;
  const perMinute = Number.isFinite(set) && set >= 0 ? Math.floor(set) : p.gemini ? GEMINI_DEFAULT_PER_MINUTE : 0;
  if (perMinute <= 0) return null;
  // Limits belong to an API key: a short one-way hash tells keys apart without keeping the key.
  const keyId = createHash("sha256").update(`${p.baseUrl}\n${p.apiKey}`).digest("hex").slice(0, 12);
  return { key: `app:embed-pace:${keyId}:${p.embeddingModel}`, perMinute, forUploads: Math.max(1, Math.floor(perMinute * UPLOAD_SHARE)) };
}

/** Passages per request for uploads, so a request never needs more than a part of the minute's share. */
export function embedBatchSize(pace: EmbedPace | null, max: number): number {
  return pace ? Math.max(1, Math.min(max, Math.floor(pace.forUploads / 3))) : max;
}

/**
 * Takes `n` passages from this minute's allowance, counting a sliding minute (this window plus the part of the last
 * one still inside the past 60 s). Returns 0 when taken, or how long to wait before asking again.
 */
export async function takeEmbedSlots(pace: EmbedPace, n: number, cap: number, nowMs = Date.now()): Promise<number> {
  const win = Math.floor(nowMs / WINDOW_MS);
  const elapsed = nowMs - win * WINDOW_MS;
  const weight = 1 - elapsed / WINDOW_MS;
  const cur = `${pace.key}:${win}`;
  const prev = `${pace.key}:${win - 1}`;
  const sql = db();
  const rows = await sql<{ count: number }[]>`
    insert into rate_limits (key, count, last_request)
    select ${cur}, ${n}, ${nowMs}::bigint
    where ${n} + coalesce((select count from rate_limits where key = ${prev}), 0) * ${weight}::float8 <= ${cap}
    on conflict (key) do update set count = rate_limits.count + excluded.count, last_request = excluded.last_request
      where rate_limits.count + excluded.count + coalesce((select r.count from rate_limits r where r.key = ${prev}), 0) * ${weight}::float8 <= ${cap}
    returning count`;
  if (rows.length) return 0;
  const [c] = await sql<{ cur: number | null; prev: number | null }[]>`
    select (select count from rate_limits where key = ${cur}) as cur, (select count from rate_limits where key = ${prev}) as prev`;
  const curCount = c?.cur ?? 0;
  const prevCount = c?.prev ?? 0;
  // This window alone is full: wait for the next one. Otherwise wait for enough of the last window to slide out.
  if (curCount + n > cap || prevCount <= 0) return WINDOW_MS - elapsed + 250;
  const needWeight = (cap - curCount - n) / prevCount;
  const ms = Math.ceil((1 - Math.max(0, needWeight)) * WINDOW_MS) - elapsed + 250;
  return Math.min(WINDOW_MS - elapsed + 250, Math.max(1000, ms));
}
