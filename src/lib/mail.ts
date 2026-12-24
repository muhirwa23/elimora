import { db } from "./db";

export type MailKind = "verify_email" | "reset_password" | "invitation" | "notice";

let transport: { sendMail: (m: { from: string; to: string; subject: string; text: string }) => Promise<unknown> } | null | undefined;

async function smtp() {
  if (transport !== undefined) return transport;
  const url = process.env.SMTP_URL;
  if (!url) return (transport = null);
  const nodemailer = await import("nodemailer");
  transport = nodemailer.createTransport(url);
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
  const t = await smtp();
  if (!t) {
    await sql`update mail_outbox set status = 'kept' where id = ${row.id}`;
    if (process.env.NODE_ENV !== "production") console.log(`[mail:${kind}] to ${to}: ${subject}\n${text}\n`);
    else console.warn(`[mail] SMTP_URL not set; message ${row.id} (${kind}) kept in mail_outbox`);
    return;
  }
  try {
    await t.sendMail({ from: process.env.MAIL_FROM || "Elimora <no-reply@elimora.local>", to, subject, text });
    await sql`update mail_outbox set status = 'sent', sent_at = now() where id = ${row.id}`;
  } catch (err) {
    await sql`update mail_outbox set status = 'failed', error = ${String((err as Error).message).slice(0, 500)} where id = ${row.id}`;
    throw err;
  }
}

export function appUrl(path = ""): string {
  const base = (process.env.BETTER_AUTH_URL || process.env.APP_URL || (process.env.DOMAIN ? `https://${process.env.DOMAIN}` : "http://localhost:3000")).replace(/\/$/, "");
  return `${base}${path}`;
}
