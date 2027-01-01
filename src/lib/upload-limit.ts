/**
 * The largest upload the server takes, in MB. Vercel refuses request bodies over about 4.5 MB, so a deployment there
 * takes 4 MB unless MAX_UPLOAD_MB says otherwise; the Docker set-up takes 50 MB. The upload screens show this same
 * number (it reaches them through /api/me), so a file is refused before it is sent rather than after.
 */
export function uploadLimitMb(env: Record<string, string | undefined> = process.env): number {
  const set = Number(env.MAX_UPLOAD_MB);
  if (env.MAX_UPLOAD_MB && Number.isFinite(set) && set > 0) return set;
  return env.VERCEL === "1" ? 4 : 50;
}
