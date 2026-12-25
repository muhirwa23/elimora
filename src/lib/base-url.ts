/**
 * The app's public address, for links in emails and page metadata. Set BETTER_AUTH_URL (or APP_URL, or DOMAIN);
 * on Vercel the production address Vercel provides is used if none is set. localhost is only a development default.
 */
export function appBaseUrl(): string {
  const env = process.env;
  const vercel = env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL;
  const url =
    env.BETTER_AUTH_URL ||
    env.APP_URL ||
    (env.DOMAIN ? `https://${env.DOMAIN}` : "") ||
    (vercel ? `https://${vercel}` : "") ||
    "http://localhost:3000";
  return url.replace(/\/$/, "");
}
