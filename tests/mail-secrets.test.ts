import net from "node:net";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// A hostile SMTP server: it refuses the login and echoes back whatever the client sent, credentials included.
let server: net.Server;
let port = 0;
beforeAll(async () => {
  server = net.createServer((s) => {
    s.write("220 test ESMTP\r\n");
    s.on("data", (b) => {
      for (const line of b.toString().split("\r\n").filter(Boolean)) {
        if (/^EHLO|^HELO/i.test(line)) s.write("250-test\r\n250 AUTH PLAIN LOGIN\r\n");
        else if (/^AUTH/i.test(line)) s.write(`535 5.7.8 Authentication failed for: ${line}\r\n`);
        else if (/^QUIT/i.test(line)) { s.write("221 bye\r\n"); s.end(); }
        else s.write("250 OK\r\n");
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => server.close());

const USER = "mailer@algojua.example";
const PASS = "S3cret-Pa55word-xyz";

describe("mail failures never expose SMTP credentials", () => {
  it("keeps the password out of the thrown error, the logs and the outbox", async () => {
    process.env.DATABASE_URL ||= "postgres://elimora:elimora@localhost/elimora";
    process.env.SMTP_URL = `smtp://${encodeURIComponent(USER)}:${encodeURIComponent(PASS)}@127.0.0.1:${port}?ignoreTLS=true`;
    const logged: string[] = [];
    const capture = (...a: unknown[]) => logged.push(a.map((x) => (x instanceof Error ? `${x.stack} ${JSON.stringify(x)}` : typeof x === "string" ? x : JSON.stringify(x))).join(" "));
    const spies = (["log", "warn", "error", "info", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation(capture));
    const { sendMail } = await import("@/lib/mail");
    const { db } = await import("@/lib/db");
    const to = `secret-check-${Date.now()}@example.com`;
    let thrown: unknown;
    try { await sendMail(to, "Check", "Body", "notice"); } catch (e) { thrown = e; }
    spies.forEach((s) => s.mockRestore());

    expect(thrown).toBeInstanceOf(Error);
    const err = thrown as Error & Record<string, unknown>;
    const [row] = await db()<{ status: string; error: string }[]>`select status, error from mail_outbox where to_email = ${to}`;
    const everything = [err.message, err.stack ?? "", JSON.stringify(err), String(err.cause ?? ""), row.error, ...logged].join("\n");
    const forbidden = [PASS, encodeURIComponent(PASS), process.env.SMTP_URL!, Buffer.from(`\0${USER}\0${PASS}`).toString("base64"), Buffer.from(PASS).toString("base64")];
    for (const f of forbidden) expect(everything).not.toContain(f);
    expect(row.status).toBe("failed");
    expect(err.message).toMatch(/could not be sent \(EAUTH, SMTP 535\)/);
    delete process.env.SMTP_URL;
    await db().end();
  });
});
