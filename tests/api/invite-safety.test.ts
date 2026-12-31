import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPerson, Client, email, lastMail, linkIn, newInstitution, registerVerified, sql } from "./helpers";

// Invitations can't be used to undo someone else's invitation, lose a class list's birth year, flood the mail
// sender or promise more student places than the licence has (security review, Dec 31).

afterAll(async () => {
  await sql.end();
});

type Inst = Awaited<ReturnType<typeof newInstitution>>;
let A: Inst;
let wide: Client, head: Client;
let headUserId: string;
const C = {} as Record<"sci" | "hum", string>;

const invite = (c: Client, e: string, role: string, extra: Record<string, unknown> = {}) =>
  c.post("/api/institution/members", { emails: [e], role, ...extra });
const pending = (inst: string, e: string) =>
  sql<{ id: string; role: string; courseId: string | null; statedBirthYear: number | null; inviterId: string }[]>`
    select id, role, course_id, stated_birth_year, inviter_id from invitations
    where institution_id = ${inst} and lower(email) = ${e.toLowerCase()} and status = 'pending' order by created_at`;
const uidOf = async (c: Client) => (await c.get("/api/me")).body.user.id as string;

beforeAll(async () => {
  await sql`delete from rate_limits`;
  A = await newInstitution("university", "Invite Safety University");
  C.sci = (await A.owner.post("/api/institution/courses", { name: "Physics", department: "Sciences" })).body.id;
  C.hum = (await A.owner.post("/api/institution/courses", { name: "Literature", department: "Humanities" })).body.id;
  wide = (await addPerson(A.owner, "coordinator")).client;
  head = (await addPerson(A.owner, "coordinator", { department: "Sciences" })).client;
  headUserId = await uidOf(head);
});

describe("an invitation waiting for the same address", () => {
  it("can't be swapped for one with another role", async () => {
    const e = email("staff");
    expect((await invite(A.owner, e, "teacher")).body.results[0].ok).toBe(true);
    const r = await invite(wide, e, "student");
    expect(r.status).toBe(200);
    expect(r.body.results[0].ok).toBe(false);
    expect(r.body.results[0].error).toMatch(/already invited as Teacher/);
    expect((await pending(A.institutionId, e)).map((i) => i.role)).toEqual(["teacher"]);
    // The owner can't swap it either without cancelling it first.
    expect((await invite(A.owner, e, "admin")).body.results[0].ok).toBe(false);
    const [inv] = await pending(A.institutionId, e);
    expect((await A.owner.del(`/api/institution/invitations/${inv.id}`)).status).toBe(200);
    expect((await invite(A.owner, e, "admin")).body.results[0].ok).toBe(true);
    expect((await pending(A.institutionId, e)).map((i) => i.role)).toEqual(["admin"]);
  });

  it("can't be replaced by a head of department it isn't theirs", async () => {
    const e = email("hum");
    expect((await invite(A.owner, e, "student", { courseId: C.hum })).body.results[0].ok).toBe(true);
    const r = await invite(head, e, "student", { courseId: C.sci });
    expect(r.body.results[0].ok).toBe(false);
    expect(r.body.results[0].error).toMatch(/by someone else/);
    const [still] = await pending(A.institutionId, e);
    expect(still.courseId).toBe(C.hum);
    // Whoever may reach it sends a fresh one, and the old link stops working.
    expect((await invite(wide, e, "student", { courseId: C.hum })).body.results[0].ok).toBe(true);
    const now = await pending(A.institutionId, e);
    expect(now).toHaveLength(1);
    expect(now[0].id).not.toBe(still.id);
  });

  it("a head replaces their own, or one to their department's course", async () => {
    const e = email("sci");
    expect((await invite(A.owner, e, "student", { courseId: C.sci })).body.results[0].ok).toBe(true);
    expect((await invite(head, e, "student", { courseId: C.sci })).body.results[0].ok).toBe(true);
    const [inv] = await pending(A.institutionId, e);
    expect(inv.inviterId).toBe(headUserId);
  });

  it("an expired one doesn't block a new one", async () => {
    const e = email("old");
    expect((await invite(A.owner, e, "teacher")).body.results[0].ok).toBe(true);
    await sql`update invitations set expires_at = now() - interval '1 day' where institution_id = ${A.institutionId} and lower(email) = ${e}`;
    expect((await invite(wide, e, "student", { courseId: C.sci })).body.results[0].ok).toBe(true);
    expect((await pending(A.institutionId, e)).map((i) => i.role)).toEqual(["student"]);
  });
});

describe("the birth year from a class list", () => {
  it("is saved with the invitation and carried to a later one, so the under-16 consent check isn't lost", async () => {
    const young = new Date().getFullYear() - 13;
    const e = email("minor");
    const sent = await A.owner.post("/api/institution/roster-import", {
      mode: "send", rows: [{ line: 2, name: "Young One", email: e, birthYear: String(young), course: "Physics" }],
    });
    expect(sent.body.summary.sent).toBe(1);
    expect((await pending(A.institutionId, e))[0].statedBirthYear).toBe(young);
    // A later invitation without a year keeps it; one with an older year keeps the younger one.
    expect((await invite(A.owner, e, "student", { courseId: C.sci })).body.results[0].ok).toBe(true);
    expect((await pending(A.institutionId, e))[0].statedBirthYear).toBe(young);
    const again = await A.owner.post("/api/institution/roster-import", {
      mode: "send", resendInvited: true, rows: [{ line: 2, name: "Young One", email: e, birthYear: String(young - 10), course: "Physics" }],
    });
    expect(again.body.summary.sent).toBe(1);
    const [inv] = await pending(A.institutionId, e);
    expect(inv.statedBirthYear).toBe(young);
    // Accepting without giving a birth year still asks for a guardian's consent.
    const c = new Client();
    await registerVerified(c, { mode: "personal", email: e });
    const id = linkIn(await lastMail(e, "invitation")).split("/invite/")[1];
    expect(id).toBe(inv.id);
    expect((await c.post(`/api/invitations/${id}`, {})).status).toBe(200);
    const [u] = await sql<{ needsGuardianConsent: boolean }[]>`select needs_guardian_consent from users where lower(email) = ${e}`;
    expect(u.needsGuardianConsent).toBe(true);
  });
});

describe("student places", () => {
  it("invitations still waiting hold places, so no more go out than the licence has", async () => {
    const B = await newInstitution("university");
    await sql`update licences set seats = 2 where institution_id = ${B.institutionId}`;
    const e = [email("p1"), email("p2"), email("p3")];
    expect((await invite(B.owner, e[0], "student")).body.results[0].ok).toBe(true);
    expect((await invite(B.owner, e[1], "student")).body.results[0].ok).toBe(true);
    const full = await invite(B.owner, e[2], "student");
    expect(full.body.results[0].ok).toBe(false);
    expect(full.body.results[0].error).toMatch(/held by invitations still waiting/);
    // Sending one again uses its own place; staff need none.
    expect((await invite(B.owner, e[1], "student")).body.results[0].ok).toBe(true);
    expect((await invite(B.owner, email("t"), "teacher")).body.results[0].ok).toBe(true);
    // The class list says so before anything is sent.
    const pre = await B.owner.post("/api/institution/roster-import", { mode: "preview", rows: [{ line: 2, name: "X", email: e[2], birthYear: "", course: "" }] });
    expect(pre.body.seats).toMatchObject({ available: 2, pendingInvitations: 2, free: 0, needed: 1, enough: false });
    // Cancelling one frees its place.
    const [inv] = await pending(B.institutionId, e[0]);
    expect((await B.owner.del(`/api/institution/invitations/${inv.id}`)).status).toBe(200);
    expect((await invite(B.owner, e[2], "student")).body.results[0].ok).toBe(true);
  });
});

describe("daily invitation limits", () => {
  it("stop one person, on every route, once they've sent the day's most", async () => {
    const B = await newInstitution("university");
    const ownerId = await uidOf(B.owner);
    await sql`insert into rate_limits (key, count, last_request) values (${`app:invite-user:${ownerId}`}, 600, ${Date.now()})
      on conflict (key) do update set count = 600, last_request = excluded.last_request`;
    try {
      const many = await B.owner.post("/api/institution/members", { emails: [email("l1"), email("l2"), email("l3")], role: "student" });
      expect(many.status).toBe(200);
      expect(many.body.results).toHaveLength(1); // the rest aren't tried: the answer is the same for every address
      expect(many.body.results[0].ok).toBe(false);
      expect(many.body.results[0].error).toMatch(/most invitations that can go out today/);
      const rows = [email("r1"), email("r2"), email("r3"), email("r4")].map((x, i) => ({ line: i + 2, name: "R", email: x, birthYear: "", course: "" }));
      const list = await B.owner.post("/api/institution/roster-import", { mode: "send", rows });
      expect(list.status).toBe(200);
      expect(list.body.summary).toMatchObject({ sent: 0, failed: 4 });
      const [n] = await sql<{ n: number }[]>`select count(*)::int as n from invitations where institution_id = ${B.institutionId}`;
      expect(n.n).toBe(0);
    } finally {
      await sql`delete from rate_limits where key = ${`app:invite-user:${ownerId}`}`;
    }
  });

  it("stop a whole institution too, whoever sends", async () => {
    const B = await newInstitution("university");
    const co = (await addPerson(B.owner, "coordinator")).client;
    await sql`insert into rate_limits (key, count, last_request) values (${`app:invite-inst:${B.institutionId}`}, 2000, ${Date.now()})
      on conflict (key) do update set count = 2000, last_request = excluded.last_request`;
    try {
      for (const c of [B.owner, co]) {
        const r = await invite(c, email("i"), "student");
        expect(r.body.results[0].ok).toBe(false);
        expect(r.body.results[0].error).toMatch(/today/);
      }
    } finally {
      await sql`delete from rate_limits where key = ${`app:invite-inst:${B.institutionId}`}`;
    }
  });
});
