import { db } from "./db";

export type MailKind = "verify_email" | "reset_password" | "invitation" | "notice";

let transport: { sendMail: (m: { from: string; to: string; subject: string; text: string }) => Promise<unknown> } | null | undefined;

/** Secrets that must never reach a log, the database or an error: the SMTP URL and the credentials inside it. */
function smtpSecrets(): string[] {
  const url = process.env.SMTP_URL;
  if (!url) return [];
  const out = [url];
  try {
    const u = new URL(url);
    for (const part of [u.username, u.password]) {
      if (!part) continue;
      out.push(part, decodeURIComponent(part));
    }
    const user = decodeURIComponent(u.username), pass = decodeURIComponent(u.password);
    // What AUTH PLAIN and AUTH LOGIN send on the wire, in case a server or library echoes it back.
    for (const raw of [`\0${user}\0${pass}`, `${user}\0${user}\0${pass}`, user, pass]) if (raw) out.push(Buffer.from(raw).toString("base64"));
  } catch {
    /* not a parseable URL: the whole value is still redacted */
  }
  return [...new Set(out.filter((x) => x.length >= 3))].sort((a, b) => b.length - a.length);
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
  const url = process.env.SMTP_URL;
  if (!url) return (transport = null);
  const nodemailer = await import("nodemailer");
  try {
    // Never turn on nodemailer's logger/debug: it prints the AUTH exchange.
    transport = nodemailer.createTransport(url, { logger: false, debug: false } as never);
  } catch (err) {
    throw new MailSendError(err);
  }
  return transport;
}

export function mailConfigured(): boolean {
  return !!process.env.SMTP_URL;
}

/**
 * Every message is written to mail_outbox first. With SMTP_URL set it is sent and marked sent/failed;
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
    else console.warn(`[mail] SMTP_URL not set; message ${row.id} (${kind}) kept in mail_outbox`);
    return;
  }
  try {
    await t.sendMail({ from: process.env.MAIL_FROM || "Algojua <no-reply@algojua.local>", to, subject, text });
    await sql`update mail_outbox set status = 'sent', sent_at = now() where id = ${row.id}`;
  } catch (err) {
    // The original error can carry the SMTP command and reply; only a redacted copy leaves this function.
    const safe = new MailSendError(err);
    await sql`update mail_outbox set status = 'failed', error = ${safe.message.slice(0, 500)} where id = ${row.id}`;
    throw safe;
  }
}

export function appUrl(path = ""): string {
  const base = (process.env.BETTER_AUTH_URL || process.env.APP_URL || (process.env.DOMAIN ? `https://${process.env.DOMAIN}` : "http://localhost:3000")).replace(/\/$/, "");
  return `${base}${path}`;
}
