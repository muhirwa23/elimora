import { db } from "@/lib/db";

/**
 * Used by Docker and uptime checks: the app is up and can reach the database.
 * Also says where it ran (Vercel's VERCEL_REGION, e.g. "fra1") and how long one database round trip took,
 * so the server's region can be checked from outside. Nothing here is secret.
 */
export async function GET() {
  const region = process.env.VERCEL_REGION ?? null;
  const started = performance.now();
  try {
    await db()`select 1`;
    return Response.json({ ok: true, region, dbMs: Math.round(performance.now() - started) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ ok: false, region }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
