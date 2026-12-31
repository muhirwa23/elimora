import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, email as freshEmail, newInstitution, registerVerified, signIn, sql } from "./helpers";

// The race test calls deleteAccount here against the same database as the server (src code imported with relative paths).
process.env.DATABASE_URL ||= "postgres://elimora:elimora@localhost/elimora";

afterAll(async () => {
  await sql.end();
  const { db } = await import("../../src/lib/db");
  await db().end();
});

const idOf = async (e: string) => (await sql<{ id: string }[]>`select id from users where lower(email) = ${e.toLowerCase()}`)[0]?.id;

const QUESTION = "What does the mitochondrion do in a cell?";
let inst: Awaited<ReturnType<typeof newInstitution>>;
let course: string;
let student: Client;
let studentEmail: string;
let studentId: string;

const seatsUsed = async () => (await inst.owner.get("/api/institution/overview")).body.seats.used as number;

beforeAll(async () => {
  inst = await newInstitution("university", "Privacy University");
  course = (await inst.owner.post("/api/spaces", { name: "Biology 101" })).body.id;
  const code = (await inst.owner.get(`/api/spaces/${course}`)).body.space.joinCode;
  student = new Client();
  studentEmail = await registerVerified(student, { mode: "personal", name: "Privacy Student" });
  expect((await student.post("/api/spaces/join", { code })).body.id).toBe(course);
  [{ id: studentId }] = await sql<{ id: string }[]>`select id from users where lower(email) = ${studentEmail.toLowerCase()}`;
  await sql`update users set needs_guardian_consent = false where id = ${studentId}`;
  const chat = await student.post("/api/chats", { spaceId: course });
  expect(chat.status).toBe(200);
  await student.post(`/api/chats/${chat.body.chat.id}/messages`, { content: QUESTION, scope: "space" });
});

describe("download my data", () => {
  it("exports every section as a dated JSON attachment, with no secrets or other people's data", async () => {
    const r = await student.get("/api/me/export");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toMatch(/^attachment; filename="algojua-my-data-\d{4}-\d{2}-\d{2}\.json"$/);
    const b = r.body;
    expect(b.profile).toMatchObject({ email: studentEmail, name: "Privacy Student" });
    expect(b.memberships).toEqual([expect.objectContaining({ organisation: "Privacy University", role: "student" })]);
    expect(b.courses.map((c: { course: string }) => c.course)).toContain("Biology 101");
    const said = b.chats.items.flatMap((c: { messages: { role: string; content: string }[] }) => c.messages);
    expect(said).toContainEqual(expect.objectContaining({ role: "you", content: QUESTION }));
    for (const k of ["guardianConsents", "attempts", "memory", "recommendations", "mistakeFixExercises", "highlights", "documents", "activityDays", "limits"]) {
      expect(b, k).toHaveProperty(k);
    }
    expect(b.memory).toHaveProperty("concepts");
    expect(b.limits.note).toMatch(/at most/);

    const text = JSON.stringify(b);
    const [acc] = await sql<{ password: string }[]>`select password from accounts where user_id = ${studentId} and password is not null`;
    const sessions = await sql<{ token: string }[]>`select token from auth_sessions where user_id = ${studentId}`;
    expect(acc.password.length).toBeGreaterThan(10);
    expect(text).not.toContain(acc.password);
    for (const s of sessions) expect(text).not.toContain(s.token);
    expect(text).not.toMatch(/"(password|token|accessToken|refreshToken|idToken)"\s*:/);
    expect(text).not.toContain(inst.ownerEmail);

    const [log] = await sql`select 1 from audit_log where user_id = ${studentId} and action = 'privacy.export'`;
    expect(log).toBeTruthy();
  });

  it("allows 3 downloads an hour", async () => {
    expect((await student.get("/api/me/export")).status).toBe(200);
    expect((await student.get("/api/me/export")).status).toBe(200);
    expect((await student.get("/api/me/export")).status).toBe(429);
  });

  it("needs a signed-in person", async () => {
    expect((await new Client().get("/api/me/export")).status).toBe(401);
  });
});

describe("delete my account", () => {
  it("refuses the wrong email", async () => {
    const r = await student.post("/api/me/account/delete", { confirm: "someone@else.rw" });
    expect(r.status).toBe(400);
    expect((await student.post("/api/me/account/delete", {})).status).toBe(400);
    expect((await student.get("/api/me")).status).toBe(200);
  });

  it("asks for a fresh sign-in when the session is older than 30 minutes", async () => {
    await sql`update auth_sessions set created_at = now() - interval '2 hours' where user_id = ${studentId}`;
    const r = await student.post("/api/me/account/delete", { confirm: studentEmail });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("reauth_required");
    await sql`update auth_sessions set created_at = now() where user_id = ${studentId}`;
  });

  it("refuses the only owner of an organisation", async () => {
    const r = await inst.owner.post("/api/me/account/delete", { confirm: inst.ownerEmail });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("sole_owner");
    expect(r.body.error).toMatch(/Hand the organisation to another administrator first/);
    expect((await inst.owner.get("/api/me")).status).toBe(200);
  });

  it("refuses a platform admin", async () => {
    const c = new Client();
    const e = await registerVerified(c, { mode: "personal" });
    await sql`update users set platform_role = 'platform_admin' where lower(email) = ${e.toLowerCase()}`;
    const r = await c.post("/api/me/account/delete", { confirm: e });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("platform_admin");
    await sql`delete from users where lower(email) = ${e.toLowerCase()}`;
  });

  it("deletes the account, scrubs what has no link to it, frees the seat and signs them out", async () => {
    // Something addressed to them that has no foreign key: an invitation (and its email) and an audit line naming them.
    const [owner] = await sql<{ id: string }[]>`select id from users where lower(email) = ${inst.ownerEmail.toLowerCase()}`;
    await sql`insert into invitations (institution_id, email, role, expires_at, inviter_id)
      values (${inst.institutionId}, ${studentEmail}, 'teacher', now() + interval '7 days', ${owner.id})`;
    await sql`insert into audit_log (institution_id, user_id, action, detail)
      values (${inst.institutionId}, ${studentId}, 'test.privacy', ${sql.json({ courseId: course, email: studentEmail, name: "Privacy Student" })})`;
    const [{ n: mailBefore }] = await sql<{ n: number }[]>`select count(*)::int as n from mail_outbox where lower(to_email) = ${studentEmail.toLowerCase()}`;
    expect(mailBefore).toBeGreaterThan(0);
    const usedBefore = await seatsUsed();

    const r = await student.post("/api/me/account/delete", { confirm: studentEmail.toUpperCase() });
    expect(r.status).toBe(200);
    expect(r.headers.getSetCookie().some((c) => /^elimora\.session_token=;.*Max-Age=0/i.test(c))).toBe(true);

    expect(await sql`select 1 from users where id = ${studentId}`).toHaveLength(0);
    expect(await sql`select 1 from memberships where user_id = ${studentId}`).toHaveLength(0);
    expect(await sql`select 1 from space_members where user_id = ${studentId}`).toHaveLength(0);
    expect(await sql`select 1 from chats where user_id = ${studentId}`).toHaveLength(0);
    expect(await sql`select 1 from auth_sessions where user_id = ${studentId}`).toHaveLength(0);
    expect(await sql`select 1 from mail_outbox where lower(to_email) = ${studentEmail.toLowerCase()}`).toHaveLength(0);
    expect(await sql`select 1 from invitations where lower(email) = ${studentEmail.toLowerCase()}`).toHaveLength(0);
    expect(await sql`select 1 from rate_limits where position(${studentId} in key) > 0`).toHaveLength(0);
    expect(await sql`select 1 from audit_log where user_id = ${studentId}`).toHaveLength(0);
    expect(await sql`select 1 from audit_log where position(${studentId} in detail::text) > 0 or position(${studentEmail.toLowerCase()} in lower(detail::text)) > 0`).toHaveLength(0);

    const [kept] = await sql<{ userId: string | null; detail: Record<string, unknown> }[]>`
      select user_id, detail from audit_log where institution_id = ${inst.institutionId} and action = 'test.privacy'`;
    expect(kept).toEqual({ userId: null, detail: { courseId: course } });
    const [exported] = await sql`select 1 from audit_log where action = 'privacy.export' and user_id is null`;
    expect(exported).toBeTruthy();
    const [gone] = await sql<{ detail: Record<string, unknown> }[]>`
      select detail from audit_log where institution_id = ${inst.institutionId} and action = 'privacy.account_delete'`;
    expect(gone.detail).toEqual({ role: "student" });

    expect(await seatsUsed()).toBe(usedBefore - 1);
    expect((await student.get("/api/me")).status).toBe(401);
    expect((await signIn(new Client(), studentEmail)).status).not.toBe(200);
    // The organisation keeps its course.
    expect((await inst.owner.get(`/api/spaces/${course}`)).status).toBe(200);
  });
});

describe("deleting an account matches only that person's email", () => {
  it("deleting a@… leaves the rows of aa@… alone", async () => {
    const mine = freshEmail("p");
    const other = `a${mine}`;
    const c = new Client();
    await registerVerified(c, { mode: "personal", email: mine });
    const uid = await idOf(mine);
    const [owner] = await sql<{ id: string }[]>`select id from users where lower(email) = ${inst.ownerEmail.toLowerCase()}`;
    for (const to of [mine, other]) {
      await sql`insert into mail_outbox (to_email, subject, body_text, kind, status) values (${to}, 'Hi', 'Hello', 'test', 'sent')`;
      await sql`insert into invitations (institution_id, email, role, expires_at, inviter_id)
        values (${inst.institutionId}, ${to}, 'teacher', now() + interval '7 days', ${owner.id})`;
      await sql`insert into organisation_requests (organisation_name, kind, contact_name, email) values ('Test School', 'school', 'Test Person', ${to})`;
      await sql`insert into rate_limits (key, count, last_request) values (${`app:signup-exists:${to}`}, 1, ${Date.now()}) on conflict do nothing`;
      await sql`insert into verifications (identifier, value, expires_at) values (${to}, 'x', now() + interval '1 hour')`;
      await sql`insert into audit_log (institution_id, user_id, action, detail)
        values (${inst.institutionId}, ${owner.id}, 'test.exact', ${sql.json({ email: to, courseId: course })})`;
    }
    expect((await c.post("/api/me/account/delete", { confirm: mine })).status).toBe(200);
    expect(await idOf(mine)).toBeUndefined();

    const left = async (e: string) => ({
      mail: (await sql`select 1 from mail_outbox where lower(to_email) = ${e}`).length,
      invitations: (await sql`select 1 from invitations where lower(email) = ${e}`).length,
      requests: (await sql`select 1 from organisation_requests where lower(email) = ${e}`).length,
      limits: (await sql`select 1 from rate_limits where key = ${`app:signup-exists:${e}`}`).length,
      verifications: (await sql`select 1 from verifications where identifier = ${e}`).length,
      audit: (await sql`select 1 from audit_log where action = 'test.exact' and detail->>'email' = ${e}`).length,
    });
    expect(await left(mine)).toEqual({ mail: 0, invitations: 0, requests: 0, limits: 0, verifications: 0, audit: 0 });
    expect(await left(other)).toEqual({ mail: 1, invitations: 1, requests: 1, limits: 1, verifications: 1, audit: 1 });
    // The owner's line about them stays, without their email, and keeps who wrote it.
    const kept = await sql<{ userId: string; detail: Record<string, unknown> }[]>`
      select user_id, detail from audit_log where action = 'test.exact' and institution_id = ${inst.institutionId} and not (detail ? 'email')`;
    expect(kept).toEqual([{ userId: owner.id, detail: { courseId: course } }]);
    expect(uid).toBeTruthy();

    await sql`delete from mail_outbox where lower(to_email) = ${other}`;
    await sql`delete from invitations where lower(email) = ${other}`;
    await sql`delete from organisation_requests where lower(email) = ${other}`;
    await sql`delete from rate_limits where key = ${`app:signup-exists:${other}`}`;
    await sql`delete from verifications where identifier = ${other}`;
    await sql`delete from audit_log where action = 'test.exact'`;
  });
});

describe("a deleted staff member's actions on students stay accountable", () => {
  it("keeps who looked (as a former staff member) and anonymises their own use", async () => {
    const org = await newInstitution("school", "Accountable School");
    const cls = (await org.owner.post("/api/spaces", { name: "Chemistry S5" })).body.id;
    const t = await addPerson(org.owner, "teacher");
    const tid = await idOf(t.email);
    await sql`insert into space_members (space_id, user_id, role) values (${cls}, ${tid}, 'lecturer')`;
    expect((await t.client.get(`/api/spaces/${cls}/dashboard`)).status).toBe(200);
    expect((await t.client.get("/api/me/export")).status).toBe(200);
    const [sent] = await sql<{ id: string }[]>`insert into invitations (institution_id, email, role, expires_at, inviter_id)
      values (${org.institutionId}, ${freshEmail("invitee")}, 'student', now() + interval '7 days', ${tid}) returning id`;

    expect((await t.client.post("/api/me/account/delete", { confirm: t.email })).status).toBe(200);
    // The invitation they sent stays with the school, with who sent it cleared.
    expect(await sql`select inviter_id from invitations where id = ${sent.id}`).toEqual([{ inviterId: null }]);
    expect(await idOf(t.email)).toBeUndefined();

    const [view] = await sql<{ userId: string | null; detail: Record<string, unknown> }[]>`
      select user_id, detail from audit_log where institution_id = ${org.institutionId} and action = 'student.view'`;
    expect(view).toEqual({ userId: tid, detail: { what: "course questions", spaceId: cls, actorRole: "teacher" } });
    expect(await sql`select 1 from audit_log where action = 'privacy.export' and user_id = ${tid}`).toHaveLength(0);

    const log = await org.owner.get("/api/institution/audit");
    const line = log.body.entries.find((e: { action: string }) => e.action === "student.view");
    expect(line).toMatchObject({ actor: null, detail: { actorRole: "teacher" } });
  });
});

describe("two co-owners deleting at once", () => {
  it("exactly one succeeds, and the organisation keeps an owner", async () => {
    const org = await newInstitution("university", "Two Owner University");
    const second = await addPerson(org.owner, "admin");
    const firstId = await idOf(org.ownerEmail);
    const secondId = await idOf(second.email);
    await sql`update memberships set role = 'owner' where user_id = ${secondId} and institution_id = ${org.institutionId}`;
    // A pending invitation the first owner sent to someone else.
    const [pending] = await sql<{ id: string }[]>`insert into invitations (institution_id, email, role, expires_at, inviter_id)
      values (${org.institutionId}, ${freshEmail("pending")}, 'teacher', now() + interval '7 days', ${firstId}) returning id`;

    // Straight to deleteAccount, past the route's early check, so the check inside the transaction is what decides.
    const { deleteAccount } = await import("../../src/lib/privacy/rights");
    const viewer = (id: string, e: string) => ({ id, email: e, platformRole: null }) as never;
    const out = await Promise.allSettled([deleteAccount(viewer(firstId, org.ownerEmail)), deleteAccount(viewer(secondId, second.email))]);
    expect(out.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const failed = out.find((o) => o.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({ status: 403, code: "sole_owner" });

    const owners = await sql`select 1 from memberships where institution_id = ${org.institutionId} and role = 'owner' and status = 'active'`;
    expect(owners).toHaveLength(1);
    // An invitation stays with the organisation, with who sent it cleared if they were the one deleted.
    const firstGone = (await idOf(org.ownerEmail)) === undefined;
    const [inv] = await sql<{ inviterId: string | null }[]>`select inviter_id from invitations where id = ${pending.id}`;
    expect(inv).toEqual({ inviterId: firstGone ? null : firstId });
  });

  it("through the route too: one 200, one 403", async () => {
    const org = await newInstitution("university", "Two Owner College");
    const second = await addPerson(org.owner, "admin");
    await sql`update memberships set role = 'owner' where user_id = ${await idOf(second.email)} and institution_id = ${org.institutionId}`;
    const rs = await Promise.all([
      org.owner.post("/api/me/account/delete", { confirm: org.ownerEmail }),
      second.client.post("/api/me/account/delete", { confirm: second.email }),
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(rs.find((r) => r.status === 403)!.body.code).toBe("sole_owner");
    expect(await sql`select 1 from memberships where institution_id = ${org.institutionId} and role = 'owner'`).toHaveLength(1);
  });
});
