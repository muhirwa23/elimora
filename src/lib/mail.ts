import { db } from "./db";
import { appBaseUrl } from "./base-url";

export type MailKind = "verify_email" | "reset_password" | "invitation" | "notice";

let transport: { sendMail: (m: { from: string; to: string; subject: string; text: string }) => Promise<unknown> } | null | undefined;

/** A usable smtp:// or smtps:// address in SMTP_URL, or null (missing, or something else pasted there). */
function smtpUrl(): URL | null {
  const raw = process.env.SMTP_URL?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return (u.protocol === "smtp:" || u.protocol === "smtps:") && u.hostname ? u : null;
  } catch {
    return null;
  }
}

/**
 * How to reach the mail server. SMTP_URL wins when it is a valid smtp:// or smtps:// address; otherwise the separate
 * settings SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER and SMTP_PASSWORD are used (host, user and password required).
 * Returns null when neither is complete.
 */
export function smtpConfig(): { url: string } | { host: string; port: number; secure: boolean; auth: { user: string; pass: string } } | null {
  const url = smtpUrl();
  if (url) return { url: url.toString() };
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASSWORD;
  if (!host || !user || !pass) return null;
  const portRaw = Number(process.env.SMTP_PORT);
  const secureRaw = process.env.SMTP_SECURE?.trim().toLowerCase();
  const secure = secureRaw ? ["1", "true", "yes", "on"].includes(secureRaw) : portRaw === 465;
  const port = Number.isInteger(portRaw) && portRaw > 0 ? portRaw : secure ? 465 : 587;
  return { host, port, secure, auth: { user, pass } };
}

/**
 * The sender: MAIL_FROM, or else "Algojua <the SMTP sign-in address>", since most mail servers only send from it.
 * There is no made-up default address.
 */
export function mailFrom(): string {
  const set = process.env.MAIL_FROM?.trim();
  if (set) return set;
  let user = process.env.SMTP_USER?.trim() ?? "";
  const url = smtpUrl();
  if (url) user = decodeURIComponent(url.username);
  return user.includes("@") ? `Algojua <${user}>` : "Algojua";
}

/** Secrets that must never reach a log, the database or an error: every SMTP setting that can hold a credential. */
function smtpSecrets(): string[] {
  const out: string[] = [];
  const add = (user: string, pass: string) => {
    for (const v of [user, pass]) if (v) out.push(v, encodeURIComponent(v), v.replace(/\s+/g, ""));
    // What AUTH PLAIN and AUTH LOGIN send on the wire, in case a server or library echoes it back.
    for (const raw of [`\0${user}\0${pass}`, `${user}\0${user}\0${pass}`, user, pass]) if (raw) out.push(Buffer.from(raw).toString("base64"));
  };
  const rawUrl = process.env.SMTP_URL;
  if (rawUrl) {
    out.push(rawUrl, rawUrl.trim(), rawUrl.replace(/\s+/g, "")); // whatever was pasted there, valid or not
    try {
      const u = new URL(rawUrl.trim());
      add(decodeURIComponent(u.username), decodeURIComponent(u.password));
      out.push(u.username, u.password);
    } catch {
      /* not a parseable URL: the whole value is still redacted */
    }
  }
  const pass = process.env.SMTP_PASSWORD ?? "";
  add(process.env.SMTP_USER?.trim() ?? "", pass);
  if (pass) out.push(pass.trim());
  return [...new Set(out.filter((x) => x && x.length >= 3))].sort((a, b) => b.length - a.length);
}

/** Removes SMTP credentials, any URL with a userinfo part and long base64 tokens from text that may be logged or stored. */
export function redactSecrets(text: string): string {
  let t = text;
  for (const secret of smtpSecrets()) t = t.split(secret).join("[redacted]");
  return t
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/\b(AUTH\s+(?:PLAIN|LOGIN|XOAUTH2|CRAM-MD5))\s+\S+/gi, "$1 [redacted]")
    .replace(/[A-Za-z0-9+/]{24,}={0,2}/g, "[redacted]");
}

/** A send failure that is safe to log: no credentials, no SMTP command text, only the code and a redacted reply. */
export class MailSendError extends Error {
  constructor(cause: unknown) {
    const e = cause as { code?: string; responseCode?: number; response?: string; message?: string };
    const detail = [e?.code, e?.responseCode ? `SMTP ${e.responseCode}` : null].filter(Boolean).join(", ");
    const reply = redactSecrets(String(e?.response ?? e?.message ?? "")).slice(0, 200);
    super(`The email could not be sent${detail ? ` (${detail})` : ""}${reply ? `: ${reply}` : ""}`);
    this.name = "MailSendError";
  }
}

async function smtp() {
  if (transport !== undefined) return transport;
  const config = smtpConfig();
  if (!config) return (transport = null);
  const nodemailer = await import("nodemailer");
  try {
    // Never turn on nodemailer's logger/debug: it prints the AUTH exchange.
    transport = "url" in config
      ? nodemailer.createTransport(config.url, { logger: false, debug: false } as never)
      : nodemailer.createTransport({ ...config, logger: false, debug: false } as never);
  } catch (err) {
    throw new MailSendError(err);
  }
  return transport;
}

/** Forgets the cached connection settings (tests change them between cases). */
export function resetMailTransport(): void {
  transport = undefined;
}

export function mailConfigured(): boolean {
  return smtpConfig() !== null;
}

/**
 * Every message is written to mail_outbox first. With email set up (see smtpConfig) it is sent and marked sent/failed;
 * without SMTP (development, tests) it is kept and the link is printed to the server log.
 */
export async function sendMail(to: string, subject: string, text: string, kind: MailKind): Promise<void> {
  const sql = db();
  const [row] = await sql<{ id: string }[]>`
    insert into mail_outbox (to_email, subject, body_text, kind) values (${to}, ${subject}, ${text}, ${kind}) returning id`;
  let t: Awaited<ReturnType<typeof smtp>>;
  try {
    t = await smtp();
  } catch (err) {
    const safe = err instanceof MailSendError ? err : new MailSendError(err);
    await sql`update mail_outbox set status = 'failed', error = ${safe.message.slice(0, 500)} where id = ${row.id}`;
    throw safe;
  }
  if (!t) {
    await sql`update mail_outbox set status = 'kept' where id = ${row.id}`;
    if (process.env.NODE_ENV !== "production") console.log(`[mail:${kind}] to ${to}: ${subject}\n${text}\n`);
    else console.warn(`[mail] email is not set up (no valid SMTP_URL, and SMTP_HOST, SMTP_USER and SMTP_PASSWORD are not all set); message ${row.id} (${kind}) kept in mail_outbox`);
    return;
  }
  try {
    await t.sendMail({ from: mailFrom(), to, subject, text });
    await sql`update mail_outbox set status = 'sent', sent_at = now() where id = ${row.id}`;
  } catch (err) {
    // The original error can carry the SMTP command and reply; only a redacted copy leaves this function.
    const safe = new MailSendError(err);
    await sql`update mail_outbox set status = 'failed', error = ${safe.message.slice(0, 500)} where id = ${row.id}`;
    throw safe;
  }
}

export function appUrl(path = ""): string {
  const base = appBaseUrl();
  return `${base}${path}`;
}
