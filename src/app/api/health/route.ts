import { db } from "@/lib/db";

/** Used by Docker and uptime checks: the app is up and can reach the database. */
export async function GET() {
  try {
    await db()`select 1`;
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
