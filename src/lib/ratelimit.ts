import { db } from "./db";
import { HttpError } from "./http";

/** Fixed-window limiter stored in Postgres (shared by all app instances, survives restarts). */
export async function rateLimit(key: string, limit: number, windowMs: number): Promise<void> {
  const now = Date.now();
  const k = `app:${key}`;
  const [row] = await db()<{ count: number; lastRequest: string }[]>`
    insert into rate_limits (key, count, last_request) values (${k}, 1, ${now})
    on conflict (key) do update set
      count = case when rate_limits.last_request < ${now - windowMs} then 1 else rate_limits.count + 1 end,
      last_request = case when rate_limits.last_request < ${now - windowMs} then ${now} else rate_limits.last_request end
    returning count, last_request`;
  if (row.count > limit) {
    const secs = Math.max(1, Math.ceil((Number(row.lastRequest) + windowMs - now) / 1000));
    throw new HttpError(429, `Too many attempts. Try again in ${secs} seconds.`, "rate_limited");
  }
}

/** The rightmost X-Forwarded-For entry is the one our own proxy (Caddy) added; earlier entries can be forged by the client. */
export function clientIp(req: Request): string {
  const hops = (req.headers.get("x-forwarded-for") || "").split(",").map((s) => s.trim()).filter(Boolean);
  return hops[hops.length - 1] || req.headers.get("x-real-ip") || "local";
}
