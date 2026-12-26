import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, email, lastMail, linkIn, newInstitution, registerVerified, sql } from "./helpers";

afterAll(() => sql.end());

let inst: Awaited<ReturnType<typeof newInstitution>>;
beforeAll(async () => {
  inst = await newInstitution("university");
});

const invite = (c: Client, role: string, e = email(role)) => c.post("/api/institution/members", { emails: [e], role });

describe("roles and invitations", () => {
  it("lets the owner add an admin, but an admin cannot add admins", async () => {
    const admin = await addPerson(inst.owner, "admin");
    const r = await invite(admin.client, "admin");
    expect(r.body.results[0].ok).toBe(false);
    expect(r.body.results[0].error).toMatch(/Only the owner/);
    const t = await invite(admin.client, "teacher");
    expect(t.body.results[0].ok).toBe(true);
  });

  it("never lets anyone invite an owner", async () => {
    const r = await invite(inst.owner, "owner");
    expect(r.body.results[0].ok).toBe(false);
  });

  it("lets a coordinator invite students but not staff", async () => {
    const co = await addPerson(inst.owner, "coordinator");
    expect((await invite(co.client, "student")).body.results[0].ok).toBe(true);
    expect((await invite(co.client, "teacher")).body.results[0].ok).toBe(false);
  });

  it("gives teachers and students no member management", async () => {
    const t = await addPerson(inst.owner, "teacher");
    expect((await invite(t.client, "student")).body.results[0].ok).toBe(false);
    expect((await t.client.get("/api/institution/members?group=students")).status).toBe(403);
    expect((await t.client.get("/api/institution/codes")).status).toBe(403);
    const s = await addPerson(inst.owner, "student");
    expect((await s.client.get("/api/institution/overview")).status).toBe(403);
    expect((await s.client.get("/api/institution/members")).status).toBe(403);
    expect((await s.client.post("/api/institution/codes", { label: "x" })).status).toBe(403);
  });

  it("lets course admins create courses but not teachers; teachers only see courses they are assigned to", async () => {
    const ca = await addPerson(inst.owner, "course_admin");
    const course = await ca.client.post("/api/spaces", { name: "Anatomy 101" });
    expect(course.status).toBe(200);
    const t = await addPerson(inst.owner, "teacher");
    expect((await t.client.post("/api/spaces", { name: "Not allowed" })).status).toBe(400);
    expect((await t.client.get(`/api/spaces/${course.body.id}`)).status).toBe(403);
    const list = await t.client.get("/api/spaces");
    expect(list.body.spaces.find((s: { id: string }) => s.id === course.body.id)).toBeUndefined();
  });

  it("accepts an invitation only for the invited, verified address, once, before it expires", async () => {
    const e = email("invitee");
    await invite(inst.owner, "teacher", e);
    const id = linkIn(await lastMail(e, "invitation")).split("/invite/")[1];
    const stranger = new Client();
    await registerVerified(stranger, { mode: "personal" });
    const wrong = await stranger.post(`/api/invitations/${id}`);
    expect(wrong.status).toBe(403);
    const info = await stranger.get(`/api/invitations/${id}`);
    expect(info.body.email).not.toBe(e); // masked for others
    const right = new Client();
    await registerVerified(right, { mode: "personal", email: e });
    expect((await right.post(`/api/invitations/${id}`)).status).toBe(200);
    expect((await right.post(`/api/invitations/${id}`)).status).toBe(400);
    expect((await right.get("/api/institution/overview")).body.role).toBe("teacher");

    const e2 = email("late");
    await invite(inst.owner, "teacher", e2);
    const id2 = linkIn(await lastMail(e2, "invitation")).split("/invite/")[1];
    await sql`update invitations set expires_at = now() - interval '1 minute' where id = ${id2}`;
    const late = new Client();
    await registerVerified(late, { mode: "personal", email: e2 });
    const r = await late.post(`/api/invitations/${id2}`);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/expired/);
  });

  it("cancels a pending invitation", async () => {
    const e = email("cancel");
    await invite(inst.owner, "teacher", e);
    const id = linkIn(await lastMail(e, "invitation")).split("/invite/")[1];
    expect((await inst.owner.del(`/api/institution/invitations/${id}`)).status).toBe(200);
    const c = new Client();
    await registerVerified(c, { mode: "personal", email: e });
    expect((await c.post(`/api/invitations/${id}`)).status).toBe(400);
  });
});

describe("account states", () => {
  it("suspending a student removes access at once; re-activating restores it", async () => {
    const course = await inst.owner.post("/api/spaces", { name: "Physiology" });
    const s = await addPerson(inst.owner, "student");
    await sql`insert into space_members (space_id, user_id, role) select ${course.body.id}, u.id, 'student' from users u where lower(u.email) = ${s.email}`;
    expect((await s.client.get(`/api/spaces/${course.body.id}`)).status).toBe(200);
    const [mb] = await sql<{ id: string }[]>`select m.id from memberships m join users u on u.id = m.user_id where lower(u.email) = ${s.email}`;
    expect((await inst.owner.patch(`/api/institution/members/${mb.id}`, { status: "suspended" })).status).toBe(200);
    expect((await s.client.get(`/api/spaces/${course.body.id}`)).status).toBe(404);
    expect((await s.client.get("/api/me")).body.memberships[0].status).toBe("suspended");
    expect((await inst.owner.patch(`/api/institution/members/${mb.id}`, { status: "active" })).status).toBe(200);
    expect((await s.client.get(`/api/spaces/${course.body.id}`)).status).toBe(200);
  });

  it("protects the owner and the actor's own account", async () => {
    const admin = await addPerson(inst.owner, "admin");
    const [own] = await sql<{ id: string }[]>`select m.id from memberships m where m.institution_id = ${inst.institutionId} and m.role = 'owner'`;
    expect((await admin.client.patch(`/api/institution/members/${own.id}`, { status: "suspended" })).status).toBe(403);
    expect((await inst.owner.patch(`/api/institution/members/${own.id}`, { role: "admin" })).status).toBe(403);
    const [adm] = await sql<{ id: string }[]>`select m.id from memberships m join users u on u.id = m.user_id where lower(u.email) = ${admin.email}`;
    expect((await admin.client.patch(`/api/institution/members/${adm.id}`, { status: "deactivated" })).status).toBe(403);
  });

  it("does not turn a student into staff by role change", async () => {
    const s = await addPerson(inst.owner, "student");
    const [mb] = await sql<{ id: string }[]>`select m.id from memberships m join users u on u.id = m.user_id where lower(u.email) = ${s.email}`;
    expect((await inst.owner.patch(`/api/institution/members/${mb.id}`, { role: "teacher" })).status).toBe(400);
  });
});

describe("enrollment codes and seats", () => {
  it("enforces use limits, revocation and expiry", async () => {
    const code = await inst.owner.post("/api/institution/codes", { label: "Year 1 intake", maxUses: 1 });
    expect(code.status).toBe(200);
    const a = new Client();
    await registerVerified(a, { mode: "personal" });
    expect((await a.post("/api/enroll", { code: code.body.code })).status).toBe(200);
    const b = new Client();
    await registerVerified(b, { mode: "personal" });
    const used = await b.post("/api/enroll", { code: code.body.code });
    expect(used.status).toBe(400);
    expect(used.body.error).toMatch(/code is full/);

    const c2 = await inst.owner.post("/api/institution/codes", { label: "Revoked" });
    expect((await inst.owner.del(`/api/institution/codes/${c2.body.id}`)).status).toBe(200);
    expect((await b.post("/api/enroll", { code: c2.body.code })).body.error).toMatch(/switched off/);

    const c3 = await inst.owner.post("/api/institution/codes", { label: "Old" });
    await sql`update enrollment_codes set expires_at = now() - interval '1 day' where id = ${c3.body.id}`;
    expect((await b.post("/api/enroll", { code: c3.body.code })).body.error).toMatch(/expired/);

    const who = await inst.owner.get(`/api/institution/codes/${code.body.id}`);
    expect(who.body.redemptions).toHaveLength(1);
  });

  it("joins via a code at sign-up after the email is confirmed, and records the source", async () => {
    const code = await inst.owner.post("/api/institution/codes", { label: "Open day" });
    const c = new Client();
    await registerVerified(c, { mode: "code", code: code.body.code.toLowerCase() });
    const me = await c.get("/api/me");
    expect(me.body.user.pendingCode).toBe(code.body.code);
    expect(me.body.memberships).toHaveLength(0); // not joined before confirmation
    const r = await c.post("/api/enroll", { code: me.body.user.pendingCode });
    expect(r.status).toBe(200);
    const after = await c.get("/api/me");
    expect(after.body.memberships[0].accessSource).toBe("org_code");
    expect(after.body.user.pendingCode).toBeNull();
  });

  it("rejects an unknown code at registration", async () => {
    const r = await new Client().post("/api/register", { mode: "code", code: "ZZZZ9999", name: "A B", email: email("x"), password: "long enough 1" });
    expect(r.status).toBe(400);
  });

  it("stops joins when the licence has no seats left, and when it has expired", async () => {
    const small = await newInstitution("university");
    const code = await small.owner.post("/api/institution/codes", { label: "All" });
    const used = (await small.owner.get("/api/institution/overview")).body.seats.used;
    await sql`update licences set seats = ${used + 1} where institution_id = ${small.institutionId}`;
    const a = new Client();
    await registerVerified(a, { mode: "personal" });
    expect((await a.post("/api/enroll", { code: code.body.code })).status).toBe(200);
    const b = new Client();
    await registerVerified(b, { mode: "personal" });
    const full = await b.post("/api/enroll", { code: code.body.code });
    expect(full.status).toBe(409);
    expect(full.body.code).toBe("no_seats");
    expect((await small.owner.post("/api/institution/members", { emails: [email("s")], role: "student" })).body.results[0].ok).toBe(false);
    // Uses are not consumed by a refused join.
    const [row] = await sql<{ uses: number }[]>`select uses from enrollment_codes where id = ${code.body.id}`;
    expect(row.uses).toBe(1);
    await sql`update licences set seats = 1000, ends_on = current_date - 1, starts_on = current_date - 30 where institution_id = ${small.institutionId}`;
    const expired = await b.post("/api/enroll", { code: code.body.code });
    expect(expired.status).toBe(409);
    expect(expired.body.error).toMatch(/no active licence/);
  });

  it("asks school students for a birth year and holds the AI tutor until guardian consent", async () => {
    const school = await newInstitution("school");
    const course = await school.owner.post("/api/spaces", { name: "S5 Biology" });
    const sp = await school.owner.get(`/api/spaces/${course.body.id}`);
    const c = new Client();
    await registerVerified(c, { mode: "personal" });
    expect((await c.post("/api/spaces/join", { code: sp.body.space.joinCode })).status).toBe(400);
    const y = new Date().getFullYear() - 15;
    const j = await c.post("/api/spaces/join", { code: sp.body.space.joinCode, birthYear: y });
    expect(j.status).toBe(200);
    expect(j.body.id).toBe(course.body.id);
    const me = await c.get("/api/me");
    expect(me.body.user.needsGuardianConsent).toBe(true);
    const chat = await c.post("/api/chats", { spaceId: course.body.id });
    const blocked = await c.post(`/api/chats/${chat.body.chat.id}/messages`, { content: "hello" });
    expect(blocked.status).toBe(403);
    const consent = await school.owner.post("/api/admin/consent", { userId: me.body.user.id, guardianName: "Parent A", guardianContact: "+250700000000", method: "Signed paper form" });
    expect(consent.status).toBe(200);
    expect((await c.get("/api/me")).body.user.needsGuardianConsent).toBe(false);
  });
});
