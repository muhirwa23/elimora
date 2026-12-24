import { afterAll, describe, expect, it } from "vitest";
import { Client, email, lastMail, linkIn, openLink, registerVerified, signIn, sql } from "./helpers";

afterAll(() => sql.end());

describe("individual registration and sign-in", () => {
  it("requires a confirmed email before sign-in, then signs in", async () => {
    const c = new Client();
    const e = email("learner");
    const r = await c.post("/api/register", { mode: "personal", name: "Aline Uwase", email: e, password: "correct horse 1" });
    expect(r.status).toBe(200);
    expect(r.body.verifyEmail).toBe(true);
    expect(c.cookies.size).toBe(0); // no session before verification

    const early = await signIn(c, e);
    expect(early.status).toBe(403);
    expect(early.body.code).toBe("EMAIL_NOT_VERIFIED");

    const link = linkIn(await lastMail(e, "verify_email"));
    const v = await openLink(c, link);
    expect([200, 302, 307]).toContain(v.status);
    const me = await c.get("/api/me");
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(e);
    expect(me.body.memberships).toEqual([]);
    expect(me.body.institution.kind).toBe("personal");
  });

  it("rejects a duplicate email, a short password and a bad email", async () => {
    const c = new Client();
    const e = await registerVerified(c, { mode: "personal" });
    const dup = await new Client().post("/api/register", { mode: "personal", name: "Someone Else", email: e.toUpperCase(), password: "another pass 1" });
    // Same answer as a new account, so the form doesn't reveal who is registered; the owner gets a note instead.
    expect(dup.status).toBe(200);
    expect(dup.body).toMatchObject({ ok: true, verifyEmail: true });
    expect(await lastMail(e, "notice")).toMatch(/already have one/);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from users where lower(email) = ${e.toLowerCase()}`;
    expect(n).toBe(1);
    // The existing password still works and the duplicate's doesn't.
    expect((await new Client().post("/api/auth/sign-in/email", { email: e, password: "another pass 1" })).status).toBe(401);
    expect((await new Client().post("/api/register", { mode: "personal", name: "Ab Cd", email: email("x"), password: "short" })).status).toBe(400);
    expect((await new Client().post("/api/register", { mode: "personal", name: "Ab Cd", email: "not-an-email", password: "long enough 1" })).status).toBe(400);
  });

  it("refuses a wrong password and signs out", async () => {
    const c = new Client();
    const e = await registerVerified(c, { mode: "personal" });
    const other = new Client();
    expect((await signIn(other, e, "wrong password")).status).toBe(401);
    expect((await signIn(other, e)).status).toBe(200);
    expect((await other.get("/api/me")).status).toBe(200);
    expect((await other.post("/api/auth/sign-out", {})).status).toBe(200);
    expect((await other.get("/api/me")).status).toBe(401);
  });

  it("resets a password with a single-use emailed link and revokes other sessions", async () => {
    const a = new Client();
    const e = await registerVerified(a, { mode: "personal" });
    expect((await a.get("/api/me")).status).toBe(200);
    const b = new Client();
    const req = await b.post("/api/auth/request-password-reset", { email: e, redirectTo: "/reset-password" });
    expect(req.status).toBe(200);
    const link = linkIn(await lastMail(e, "reset_password"));
    const hop = await openLink(b, link);
    expect([302, 307]).toContain(hop.status);
    const token = new URL(hop.headers.get("location")!, "http://x").searchParams.get("token");
    expect(token).toBeTruthy();
    expect((await b.post("/api/auth/reset-password", { newPassword: "brand new pass 2", token })).status).toBe(200);
    expect((await b.post("/api/auth/reset-password", { newPassword: "again new pass 3", token })).status).toBe(400); // single use
    expect((await a.get("/api/me")).status).toBe(401); // old session revoked
    expect((await signIn(new Client(), e)).status).toBe(401);
    expect((await signIn(new Client(), e, "brand new pass 2")).status).toBe(200);
  });

  it("answers a reset request for an unknown email the same way and sends nothing", async () => {
    const e = email("nobody");
    const r = await new Client().post("/api/auth/request-password-reset", { email: e, redirectTo: "/reset-password" });
    expect(r.status).toBe(200);
    const [m] = await sql`select 1 from mail_outbox where lower(to_email) = ${e}`;
    expect(m).toBeUndefined();
  });

  it("creates an institution with its owner and a trial licence", async () => {
    const c = new Client();
    await registerVerified(c, { mode: "institution", institutionName: "Lakeside University", kind: "university" });
    const o = await c.get("/api/institution/overview");
    expect(o.status).toBe(200);
    expect(o.body.role).toBe("owner");
    expect(o.body.institution.name).toBe("Lakeside University");
    expect(o.body.seats.seats).toBe(50);
    expect(o.body.permissions.manageStaff).toBe(true);
  });

  it("rejects requests without a trusted Origin on auth endpoints", async () => {
    const c = new Client();
    const e = await registerVerified(c, { mode: "personal" });
    const r = await new Client().req("POST", "/api/auth/sign-in/email", { email: e, password: "correct horse 1" }, { origin: "https://evil.example" });
    expect(r.status).toBe(403);
  });
});
