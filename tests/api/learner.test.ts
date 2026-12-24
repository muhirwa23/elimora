import { afterAll, describe, expect, it } from "vitest";
import { Client, email, lastMail, linkIn, newInstitution, registerVerified, signIn, sql } from "./helpers";

afterAll(() => sql.end());

describe("individual learner journey", () => {
  it("has one sign-up entry point: the raw Better Auth sign-up endpoint is closed", async () => {
    const r = await new Client().post("/api/auth/sign-up/email", { name: "Direct", email: email("direct"), password: "long enough 1" });
    expect(r.status).toBe(404);
  });

  it("previews a code before the account exists, and explains bad codes", async () => {
    const u = await newInstitution("university", "Preview University");
    const code = (await u.owner.post("/api/institution/codes", { label: "Preview" })).body.code;
    const ok = await new Client().get(`/api/codes/${code.toLowerCase()}`);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ institutionName: "Preview University", purpose: "student", needsBirthYear: false });
    const bad = await new Client().get("/api/codes/NOPE1234");
    expect(bad.status).toBe(400);
  });

  it("registers a sponsored learner with a programme's code and records the sponsorship", async () => {
    const prog = await newInstitution("programme", "Girls in Tech Bursary");
    const uni = await newInstitution("university");
    expect((await uni.owner.post("/api/institution/codes", { label: "x", purpose: "sponsored" })).status).toBe(400);
    const code = (await prog.owner.post("/api/institution/codes", { label: "Cohort 1", purpose: "sponsored" })).body.code;
    const wrongPath = await new Client().post("/api/register", { mode: "code", expect: "institution", code, name: "A B", email: email("x"), password: "long enough 1" });
    expect(wrongPath.status).toBe(400);
    expect(wrongPath.body.error).toMatch(/sponsored programme/);
    const c = new Client();
    await registerVerified(c, { mode: "code", expect: "sponsored", code });
    expect((await c.post("/api/enroll", { code })).status).toBe(200);
    const me = await c.get("/api/me");
    expect(me.body.memberships[0]).toMatchObject({ institutionName: "Girls in Tech Bursary", accessSource: "sponsored_code", role: "student" });
  });

  it("returns to an invitation after the email is confirmed, and refuses outside redirects", async () => {
    const e = email("next");
    const r = await new Client().post("/api/register", { mode: "personal", name: "Next Person", email: e, password: "long enough 1", next: "/invite/abc" });
    expect(r.status).toBe(200);
    expect(decodeURIComponent(linkIn(await lastMail(e, "verify_email")))).toContain("callbackURL=/invite/abc");
    for (const next of ["//evil.example", "https://evil.example", "/\\evil"]) {
      const bad = await new Client().post("/api/register", { mode: "personal", name: "Next Person", email: email("bad"), password: "long enough 1", next });
      expect(bad.status, next).toBe(400);
    }
  });

  it("joins a second institution later and lists its courses under that institution", async () => {
    const first = await newInstitution("university", "First College");
    const second = await newInstitution("university", "Second College");
    const c1 = await first.owner.post("/api/spaces", { name: "Algebra" });
    const c2 = await second.owner.post("/api/spaces", { name: "Statistics" });
    const code1 = (await first.owner.get(`/api/spaces/${c1.body.id}`)).body.space.joinCode;
    const code2 = (await second.owner.get(`/api/spaces/${c2.body.id}`)).body.space.joinCode;
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    await c.post("/api/spaces", { name: "My notes", kind: "personal" });
    expect((await c.post("/api/spaces/join", { code: code1 })).body.id).toBe(c1.body.id);
    const instOnly = (await second.owner.post("/api/institution/codes", { label: "Whole college" })).body.code;
    const j = await c.post("/api/spaces/join", { code: instOnly });
    expect(j.body).toMatchObject({ id: null, institutionName: "Second College" });
    expect((await c.post("/api/spaces/join", { code: code2 })).body.id).toBe(c2.body.id);
    const spaces = (await c.get("/api/spaces")).body.spaces as { name: string; institutionName: string | null; kind: string }[];
    expect(spaces.find((s) => s.name === "Algebra")?.institutionName).toBe("First College");
    expect(spaces.find((s) => s.name === "Statistics")?.institutionName).toBe("Second College");
    expect(spaces.filter((s) => s.kind === "personal").every((s) => s.institutionName === null)).toBe(true);
    // Joining the same code twice is harmless.
    expect((await c.post("/api/spaces/join", { code: code1 })).status).toBe(200);
  });

  it("lets learners change their name and password, but not their plan", async () => {
    const c = new Client();
    const e = await registerVerified(c, { mode: "personal" });
    expect((await c.post("/api/auth/update-user", { name: "  New Name  " })).status).toBe(200);
    expect((await c.get("/api/me")).body.user.name).toBe("New Name");
    expect((await c.post("/api/auth/update-user", { name: "x".repeat(200) })).status).toBe(400);
    await c.post("/api/auth/update-user", { plan: "self_funded", needsGuardianConsent: true });
    const me = (await c.get("/api/me")).body.user;
    expect(me.plan).toBe("free");
    const other = new Client();
    await signIn(other, e);
    expect((await c.post("/api/auth/change-password", { currentPassword: "nope nope", newPassword: "changed pass 9" })).status).toBe(400);
    expect((await c.post("/api/auth/change-password", { currentPassword: "correct horse 1", newPassword: "changed pass 9", revokeOtherSessions: true })).status).toBe(200);
    expect((await other.get("/api/me")).status).toBe(401);
    expect((await c.get("/api/me")).status).toBe(200);
    expect((await signIn(new Client(), e, "changed pass 9")).status).toBe(200);
  });

  it("refuses names that carry web addresses, which would end up inside emails to other people", async () => {
    const r = await new Client().post("/api/register", { mode: "personal", name: "Click https://evil.example now", email: email("x"), password: "long enough 1" });
    expect(r.status).toBe(400);
    const r2 = await new Client().post("/api/register", { mode: "institution", kind: "school", institutionName: "Visit www.evil.example", name: "Ok Name", email: email("x"), password: "long enough 1" });
    expect(r2.status).toBe(400);
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    expect((await c.post("/api/auth/update-user", { name: "see evil.com" })).status).toBe(400);
    expect((await c.post("/api/auth/update-user", { name: "Jean-Baptiste O'Neil Uwase" })).status).toBe(200);
  });

  it("keeps a personal space private to its owner", async () => {
    const a = new Client();
    await registerVerified(a, { mode: "personal" });
    const sp = (await a.post("/api/spaces", { name: "Diary of notes", kind: "personal" })).body.id;
    const b = new Client();
    await registerVerified(b, { mode: "personal" });
    expect((await b.get(`/api/spaces/${sp}`)).status).toBe(404);
    expect((await a.get(`/api/spaces/${sp}`)).status).toBe(200);
  });
});
