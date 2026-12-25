import net from "node:net";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

process.env.DATABASE_URL ||= "postgres://elimora:elimora@localhost/elimora";
const SMTP_KEYS = ["SMTP_URL", "SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD"] as const;
const clearSmtp = () => SMTP_KEYS.forEach((k) => delete process.env[k]);

// A mail server that either accepts (records the message) or refuses the login and echoes back whatever the client
// sent, credentials included: the worst case for leaking secrets.
let mode: "accept" | "hostile" = "hostile";
let received = "";
let server: net.Server;
let port = 0;
beforeAll(async () => {
  server = net.createServer((s) => {
    s.write("220 test ESMTP\r\n");
    let data = false;
    s.on("data", (b) => {
      const t = b.toString();
      if (data) { received += t; if (t.includes("\r\n.\r\n")) { data = false; s.write("250 queued\r\n"); } return; }
      for (const line of t.split("\r\n").filter(Boolean)) {
        if (/^EHLO|^HELO/i.test(line)) s.write("250-test\r\n250 AUTH PLAIN LOGIN\r\n");
        else if (/^AUTH/i.test(line)) s.write(mode === "accept" ? "235 2.7.0 Accepted\r\n" : `535 5.7.8 Authentication failed for: ${line}\r\n`);
        else if (/^DATA/i.test(line)) { data = true; s.write("354 go\r\n"); }
        else if (/^QUIT/i.test(line)) { s.write("221 bye\r\n"); s.end(); }
        else s.write("250 OK\r\n");
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterEach(async () => { clearSmtp(); (await import("@/lib/mail")).resetMailTransport(); });
afterAll(async () => { server.close(); await (await import("@/lib/db")).db().end(); });

const USER = "mailer@algojua.example";
const PASS = "abcd efgh ijkl mnop"; // shaped like a Gmail app password, spaces included

async function sendAndCapture() {
  const logged: string[] = [];
  const capture = (...a: unknown[]) => logged.push(a.map((x) => (x instanceof Error ? `${x.stack} ${JSON.stringify(x)}` : typeof x === "string" ? x : JSON.stringify(x))).join(" "));
  const spies = (["log", "warn", "error", "info", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation(capture));
  const { sendMail } = await import("@/lib/mail");
  const { db } = await import("@/lib/db");
  const to = `mail-check-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  let thrown: unknown = null;
  try { await sendMail(to, "Check", "Hello from Algojua", "notice"); } catch (e) { thrown = e; }
  spies.forEach((s) => s.mockRestore());
  const [row] = await db()<{ status: string; error: string | null }[]>`select status, error from mail_outbox where to_email = ${to}`;
  const err = thrown as (Error & Record<string, unknown>) | null;
  const everything = [err?.message ?? "", err?.stack ?? "", err ? JSON.stringify(err) : "", row.error ?? "", ...logged].join("\n");
  return { thrown: err, row, everything };
}
const forbiddenFor = (...secrets: string[]) => secrets.flatMap((s) => [s, s.replace(/\s+/g, ""), encodeURIComponent(s), Buffer.from(s).toString("base64")])
  .concat([Buffer.from(`\0${USER}\0${PASS}`).toString("base64")]);

describe("choosing the mail settings", () => {
  it("uses SMTP_URL when it is a valid smtp address, and the separate settings otherwise", async () => {
    const { smtpConfig } = await import("@/lib/mail");
    expect(smtpConfig()).toBeNull();
    process.env.SMTP_URL = "smtps://a%40b.rw:pw@smtp.example.com:465";
    process.env.SMTP_HOST = "ignored.example.com"; process.env.SMTP_USER = "u"; process.env.SMTP_PASSWORD = "p";
    expect(smtpConfig()).toEqual({ url: "smtps://a%40b.rw:pw@smtp.example.com:465" });
    // A bare app password pasted into SMTP_URL is not an address: the separate settings are used.
    process.env.SMTP_URL = PASS;
    process.env.SMTP_HOST = "smtp.gmail.com";
    expect(smtpConfig()).toEqual({ host: "smtp.gmail.com", port: 587, secure: false, auth: { user: "u", pass: "p" } });
    process.env.SMTP_PORT = "465";
    expect(smtpConfig()).toMatchObject({ port: 465, secure: true });
    process.env.SMTP_SECURE = "false";
    expect(smtpConfig()).toMatchObject({ port: 465, secure: false });
    delete process.env.SMTP_PORT; process.env.SMTP_SECURE = "true";
    expect(smtpConfig()).toMatchObject({ port: 465, secure: true });
    delete process.env.SMTP_PASSWORD;
    expect(smtpConfig()).toBeNull();
  });
});

describe("sending with the separate settings", () => {
  it("delivers the message", async () => {
    mode = "accept"; received = "";
    Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_PORT: String(port), SMTP_SECURE: "false", SMTP_USER: USER, SMTP_PASSWORD: PASS });
    const { thrown, row } = await sendAndCapture();
    expect(thrown).toBeNull();
    expect(row.status).toBe("sent");
    expect(received).toContain("Hello from Algojua");
  });
});

describe("mail failures never expose SMTP credentials", () => {
  it("with SMTP_URL: keeps the password out of the thrown error, the logs and the outbox", async () => {
    mode = "hostile";
    const secret = "S3cret-Pa55word-xyz";
    process.env.SMTP_URL = `smtp://${encodeURIComponent(USER)}:${encodeURIComponent(secret)}@127.0.0.1:${port}?ignoreTLS=true`;
    const { thrown, row, everything } = await sendAndCapture();
    expect(thrown?.message).toMatch(/could not be sent \(EAUTH, SMTP 535\)/);
    expect(row.status).toBe("failed");
    for (const f of [...forbiddenFor(secret), process.env.SMTP_URL]) expect(everything).not.toContain(f);
  });

  it("with separate settings and a password pasted into SMTP_URL by mistake: nothing secret appears anywhere", async () => {
    mode = "hostile";
    Object.assign(process.env, { SMTP_URL: PASS, SMTP_HOST: "127.0.0.1", SMTP_PORT: String(port), SMTP_SECURE: "false", SMTP_USER: USER, SMTP_PASSWORD: PASS });
    const { thrown, row, everything } = await sendAndCapture();
    expect(thrown?.message).toMatch(/could not be sent \(EAUTH, SMTP 535\)/);
    expect(row.status).toBe("failed");
    for (const f of forbiddenFor(PASS)) expect(everything).not.toContain(f);
  });

  it("when email isn't set up, the warning names the settings but no values", async () => {
    process.env.SMTP_URL = PASS; // invalid and no separate settings
    const { thrown, row, everything } = await sendAndCapture();
    expect(thrown).toBeNull();
    expect(row.status).toBe("kept");
    for (const f of forbiddenFor(PASS)) expect(everything).not.toContain(f);
  });
});
