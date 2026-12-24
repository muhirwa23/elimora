/**
 * TLS for the database connection. DATABASE_SSL=disable|require overrides; otherwise local and
 * Docker-network hosts (no dot in the name, e.g. "db") connect without TLS and remote hosts require it.
 */
export function sslFor(url: string): false | "require" {
  const forced = (process.env.DATABASE_SSL || "").toLowerCase();
  if (forced === "disable" || forced === "false") return false;
  if (forced === "require" || forced === "true") return "require";
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return "require";
  }
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || !host.includes(".")) return false;
  return "require";
}
