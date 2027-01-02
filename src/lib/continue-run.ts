// Keeps background work going on a serverless host after one function's time runs out.
//
// On Vercel a run of the job runner lives inside one function (about 5 minutes). A big upload can still have passages
// waiting to be made searchable by meaning when that time is up (the embeddings model allows about 100 a minute on
// Google's free tier), and before this they waited until someone opened the document or the daily cron came round.
// Now the run that ends asks the app to start one more run, with a short-lived signed token, so the work finishes by
// itself. A chain stops as soon as nothing is left or a run makes no progress, and only one chain runs at a time.
import { checkSignature, signValue } from "./crypto";
import { db } from "./db";
import { appUrl } from "./mail";

/** A continuation token is good for this long after it is made. */
export const CONTINUE_TOKEN_TTL_MS = 120_000;
/** Two runs can't be chained closer together than this (keeps one chain going, never a swarm). */
export const CONTINUE_GAP_MS = 20_000;
const CHAIN_KEY = "app:continue-chain";

/** On by default on Vercel, where nothing else would pick the work up; the Docker set-up has its own worker. */
export function continuationEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.ELIMORA_SELF_CONTINUE === "off" || env.ELIMORA_INLINE_JOBS === "off") return false;
  return env.VERCEL === "1" || env.ELIMORA_SELF_CONTINUE === "1";
}

export function continueToken(nowMs = Date.now()): string {
  return `${nowMs}.${signValue(`continue:${nowMs}`)}`;
}

/** Checks the signature and age. Replays are refused separately, in `claimContinueToken`. */
export function continueTokenValid(token: unknown, nowMs = Date.now()): boolean {
  if (typeof token !== "string" || token.length > 200) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const ts = Number(token.slice(0, dot));
  if (!Number.isSafeInteger(ts) || ts > nowMs + 5_000 || nowMs - ts > CONTINUE_TOKEN_TTL_MS) return false;
  return checkSignature(`continue:${ts}`, token.slice(dot + 1));
}

/** Each token starts one run at most. */
export async function claimContinueToken(token: string, nowMs = Date.now()): Promise<boolean> {
  const sql = db();
  const rows = await sql`
    insert into rate_limits (key, count, last_request) values (${`app:continue-token:${token.slice(0, token.indexOf("."))}`}, 1, ${nowMs}::bigint)
    on conflict (key) do nothing returning key`;
  // Old token rows are cleared now and then so the table doesn't grow.
  if (Math.random() < 0.05) await sql`delete from rate_limits where key like 'app:continue-token:%' and last_request < ${nowMs - 3600_000}::bigint`;
  return rows.length === 1;
}

/** Takes the chain's slot when no other run has chained in the last `CONTINUE_GAP_MS`. */
async function takeChainSlot(nowMs: number): Promise<boolean> {
  const rows = await db()`
    insert into rate_limits (key, count, last_request) values (${CHAIN_KEY}, 1, ${nowMs}::bigint)
    on conflict (key) do update set count = rate_limits.count + 1, last_request = excluded.last_request
      where rate_limits.last_request < ${nowMs - CONTINUE_GAP_MS}::bigint
    returning key`;
  return rows.length === 1;
}

/**
 * Asks the app to start one more run of the job runner. Call it at the end of a run that made progress and left work
 * behind. Never throws; returns whether a run was asked for.
 */
export async function requestContinuation(opts: { fetchImpl?: typeof fetch; nowMs?: number } = {}): Promise<boolean> {
  if (!continuationEnabled()) return false;
  const now = opts.nowMs ?? Date.now();
  try {
    if (!(await takeChainSlot(now))) return false;
    const res = await (opts.fetchImpl ?? fetch)(appUrl("/api/internal/continue"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: continueToken(now) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.warn("[continue] the next run was refused", res.status);
    else console.info("[continue] started the next run for material still being indexed");
    return res.ok;
  } catch (err) {
    console.warn("[continue] couldn't start the next run", err instanceof Error ? err.message : err);
    return false;
  }
}
