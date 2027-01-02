import { kickJobs } from "@/lib/background";
import { claimContinueToken, continuationEnabled, continueTokenValid } from "@/lib/continue-run";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Starts one more run of the background job runner when the run before it ran out of time with work left
 * (see lib/continue-run.ts). Only the app itself can call it: the body carries a token signed with the app's
 * secret, good for two minutes and for one run.
 */
export async function POST(req: Request) {
  const noStore = { "cache-control": "no-store" };
  if (!continuationEnabled()) return Response.json({ ok: false }, { status: 404, headers: noStore });
  const body = (await req.json().catch(() => null)) as { token?: unknown } | null;
  const token = body?.token;
  if (!continueTokenValid(token) || !(await claimContinueToken(token as string))) {
    return Response.json({ ok: false }, { status: 401, headers: noStore });
  }
  kickJobs();
  return Response.json({ ok: true }, { status: 202, headers: noStore });
}
