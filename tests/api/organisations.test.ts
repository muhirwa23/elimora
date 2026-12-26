// Organisations that buy Algojua: a request from the website, set-up by the Algojua team once a purchase is agreed,
// and the administrator creating their own login from the emailed invitation, then running the organisation portal.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, email, lastMail, linkIn, registerVerified, sql } from "./helpers";

afterAll(() => sql.end());

let platform: Client;
let platformEmail: string;
let outsider: Client;
const today = () => new Date().toISOString().slice(0, 10);
const inAYear = () => new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10);

beforeAll(async () => {
  platform = new Client();
  platformEmail = await registerVerified(platform, { mode: "personal" });
  await sql`update users set platform_role = 'platform_admin' where lower(email) = ${platformEmail}`;
  outsider = new Client();
  await registerVerified(outsider, { mode: "personal" });
});

const request = (over: Record<string, unknown> = {}) => ({
  organisationName: "Hillside Academy",
  kind: "school",
  contactName: "Jeanne Uwase",
  email: email("buyer"),
  students: 400,
  message: "We'd like to start in January.",
  ...over,
});

describe("a request from the website", () => {
  it("is stored, the team is emailed, and the person who asked gets a receipt", async () => {
    const body = request();
    const r = await new Client().post("/api/organisation-requests", body);
    expect(r.status).toBe(200);
    const [row] = await sql`select * from organisation_requests where email = ${body.email}`;
    expect(row).toMatchObject({ organisationName: "Hillside Academy", kind: "school", students: 400, status: "open" });
    expect(await lastMail(platformEmail, "notice")).toContain("Hillside Academy");
    const receipt = await lastMail(body.email as string, "notice");
    expect(receipt).toContain("create your administrator login");
    // The receipt repeats nothing the sender typed, so the form can't send someone else a message in Algojua's name.
    expect(receipt).not.toContain("Hillside");
    expect(receipt).not.toContain("Jeanne");
  });

  it("refuses links, bad names and bad numbers", async () => {
    const c = new Client();
    expect((await c.post("/api/organisation-requests", request({ message: "see https://spam.example" }))).status).toBe(400);
    expect((await c.post("/api/organisation-requests", request({ organisationName: "<script>" }))).status).toBe(400);
    expect((await c.post("/api/organisation-requests", request({ students: 0 }))).status).toBe(400);
    expect((await c.post("/api/organisation-requests", request({ phone: "call me" }))).status).toBe(400);
  });

  it("can't be used to flood one email address", async () => {
    const e = email("flood");
    const c = new Client();
    expect((await c.post("/api/organisation-requests", request({ email: e }))).status).toBe(200);
    expect((await c.post("/api/organisation-requests", request({ email: e }))).status).toBe(200);
    expect((await c.post("/api/organisation-requests", request({ email: e }))).status).toBe(429);
  });

  it("counts address variants that reach the same inbox as one", async () => {
    const [local, domain] = email("variant").split("@");
    const c = new Client();
    expect((await c.post("/api/organisation-requests", request({ email: `${local}+a@${domain}` }))).status).toBe(200);
    expect((await c.post("/api/organisation-requests", request({ email: `${local}+b@${domain}` }))).status).toBe(200);
    expect((await c.post("/api/organisation-requests", request({ email: `${local}+c@${domain}` }))).status).toBe(429);
  });
});

describe("set-up by the Algojua team", () => {
  it("is for the team only", async () => {
    expect((await outsider.get("/api/platform/organisation-requests")).status).toBe(404);
    expect((await outsider.post("/api/platform/organisations", { name: "X Y", kind: "school", adminEmail: email("x"), plan: "standard", seats: 5, startsOn: today(), endsOn: inAYear() })).status).toBe(404);
    expect((await new Client().get("/api/platform/organisation-requests")).status).toBe(401);
  });

  it("creates the organisation, its licence and the administrator's invitation, and closes the request", async () => {
    const body = request({ organisationName: "Kigali Business School", kind: "university", email: email("kbs") });
    await new Client().post("/api/organisation-requests", body);
    const list = await platform.get("/api/platform/organisation-requests");
    const req = list.body.requests.find((x: { email: string }) => x.email === body.email);
    expect(req).toBeTruthy();
    const admin = email("kbs-admin");
    const r = await platform.post("/api/platform/organisations", { name: "Kigali Business School", kind: "university", adminEmail: admin, plan: "standard", seats: 250, startsOn: today(), endsOn: inAYear(), notes: "Invoice 0042", requestId: req.id });
    expect(r.status).toBe(200);
    const inst = r.body.institutionId;
    const [i] = await sql`select name, kind from institutions where id = ${inst}`;
    expect(i).toMatchObject({ name: "Kigali Business School", kind: "university" });
    const [l] = await sql`select plan, seats, ends_on::text as ends from licences where institution_id = ${inst}`;
    expect(l).toMatchObject({ plan: "standard", seats: 250, ends: inAYear() });
    // Nobody owns it until the administrator accepts: no member was created on their behalf.
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from memberships where institution_id = ${inst}`;
    expect(n).toBe(0);
    const [inv] = await sql`select role, status, lower(email) as email from invitations where institution_id = ${inst}`;
    expect(inv).toMatchObject({ role: "owner", status: "pending", email: admin });
    const [rq] = await sql`select status, institution_id from organisation_requests where id = ${req.id}`;
    expect(rq).toMatchObject({ status: "done", institutionId: inst });
    // The request can't be set up twice.
    const again = await platform.post("/api/platform/organisations", { name: "Kigali Business School", kind: "university", adminEmail: admin, plan: "standard", seats: 250, startsOn: today(), endsOn: inAYear(), requestId: req.id });
    expect(again.status).toBe(400);
    // The email asks them to create their own login: no password in it.
    const mail = await lastMail(admin, "invitation");
    expect(mail).toMatch(/you choose your own password/i);
    expect(mail).not.toMatch(/password:\s*\S+/i);
  });

  it("the administrator creates their login from the email, becomes the owner and runs the portal", async () => {
    const admin = email("owner");
    const r = await platform.post("/api/platform/organisations", { name: "Nyamata Secondary", kind: "school", adminEmail: admin, plan: "pilot", seats: 60, startsOn: today(), endsOn: inAYear() });
    const inst = r.body.institutionId;
    const link = linkIn(await lastMail(admin, "invitation"));
    const id = link.split("/invite/")[1];
    // Someone else, signed in, can't take it.
    const wrong = await outsider.post(`/api/invitations/${id}`, {});
    expect(wrong.status).toBe(403);
    const c = new Client();
    await registerVerified(c, { mode: "personal", email: admin });
    const acc = await c.post(`/api/invitations/${id}`, {});
    expect(acc.status).toBe(200);
    const me = await c.get("/api/me");
    expect(me.body.memberships.find((m: { institutionId: string }) => m.institutionId === inst)).toMatchObject({ role: "owner" });
    // The portal works for them: overview, and making an enrollment code for students.
    const overview = await c.get("/api/institution/overview");
    expect(overview.status).toBe(200);
    expect(overview.body.institution.id).toBe(inst);
    const code = await c.post("/api/institution/codes", { label: "Senior 4" });
    expect(code.status).toBe(200);
    // A student who signs up and enters that code joins this organisation's plan and uses a place.
    const s = new Client();
    await registerVerified(s, { mode: "personal" });
    expect((await s.post("/api/enroll", { code: code.body.code, birthYear: 2008 })).status).toBe(200);
    const [{ used }] = await sql<{ used: number }[]>`select count(*)::int as used from memberships where institution_id = ${inst} and role = 'student' and status = 'active'`;
    expect(used).toBe(1);
    // With an administrator in place, the team can't send another owner invitation.
    expect((await platform.post(`/api/platform/institutions/${inst}/owner`, {})).status).toBe(400);
    const status = await platform.get(`/api/platform/institutions/${inst}/owner`);
    expect(status.body.owner.email.toLowerCase()).toBe(admin);
  });

  it("the team can send the invitation again, to a corrected address; the old link stops working", async () => {
    const first = email("typo");
    const r = await platform.post("/api/platform/organisations", { name: "Rubavu College", kind: "organisation", adminEmail: first, plan: "standard", seats: 20, startsOn: today(), endsOn: inAYear() });
    const inst = r.body.institutionId;
    const oldId = linkIn(await lastMail(first, "invitation")).split("/invite/")[1];
    const fixed = email("fixed");
    expect((await platform.post(`/api/platform/institutions/${inst}/owner`, { adminEmail: fixed })).status).toBe(200);
    const status = await platform.get(`/api/platform/institutions/${inst}/owner`);
    expect(status.body.invitation).toMatchObject({ status: "pending", expired: false });
    expect(status.body.invitation.email.toLowerCase()).toBe(fixed);
    const c = new Client();
    await registerVerified(c, { mode: "personal", email: first });
    expect((await c.post(`/api/invitations/${oldId}`, {})).status).toBe(400);
  });

  it("an owner invitation can't make a second administrator", async () => {
    const admin = email("owner1");
    const r = await platform.post("/api/platform/organisations", { name: "Musanze Polytechnic", kind: "university", adminEmail: admin, plan: "pilot", seats: 10, startsOn: today(), endsOn: inAYear() });
    expect(r.status).toBe(200);
    expect(r.body.invitationSent).toBe(true);
    const inst = r.body.institutionId;
    const a = new Client();
    await registerVerified(a, { mode: "personal", email: admin });
    expect((await a.post(`/api/invitations/${r.body.invitationId}`, {})).status).toBe(200);
    // A second owner invitation left over (for example from two resends at once) is refused on accept.
    const other = email("owner2");
    const [inv] = await sql<{ id: string }[]>`
      insert into invitations (institution_id, email, role, status, expires_at, inviter_id)
      values (${inst}, ${other}, 'owner', 'pending', now() + interval '1 day', (select id from users where lower(email) = ${platformEmail})) returning id`;
    const b = new Client();
    await registerVerified(b, { mode: "personal", email: other });
    const accept = await b.post(`/api/invitations/${inv.id}`, {});
    expect(accept.status).toBe(400);
    expect(accept.body.error).toMatch(/already has an administrator/);
  });

  it("the team can delete a test organisation after typing its name; people keep their accounts", async () => {
    const admin = email("deladmin");
    const r = await platform.post("/api/platform/organisations", { name: "Test Org To Delete", kind: "school", adminEmail: admin, plan: "pilot", seats: 5, startsOn: today(), endsOn: inAYear() });
    const inst = r.body.institutionId;
    const a = new Client();
    await registerVerified(a, { mode: "personal", email: admin });
    expect((await a.post(`/api/invitations/${r.body.invitationId}`, {})).status).toBe(200);
    // Outsiders can't, and a wrong name is refused.
    expect((await outsider.req("DELETE", `/api/platform/institutions/${inst}`, { confirmName: "Test Org To Delete" })).status).toBe(404);
    expect((await platform.req("DELETE", `/api/platform/institutions/${inst}`, { confirmName: "Test Org" })).status).toBe(400);
    const del = await platform.req("DELETE", `/api/platform/institutions/${inst}`, { confirmName: "test org to delete" });
    expect(del.status).toBe(200);
    expect(del.body.removed).toMatchObject({ staff: 1 });
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from institutions where id = ${inst}`;
    expect(n).toBe(0);
    // The administrator's own account remains and still signs in; the deletion is on record.
    expect((await a.get("/api/me")).status).toBe(200);
    const [log] = await sql`select detail from audit_log where action = 'platform.institution_delete' and detail->>'institutionId' = ${inst}`;
    expect(log.detail).toMatchObject({ name: "Test Org To Delete" });
  });

  it("refuses an end date before the start", async () => {
    const r = await platform.post("/api/platform/organisations", { name: "Bad Dates", kind: "school", adminEmail: email("d"), plan: "standard", seats: 5, startsOn: inAYear(), endsOn: today() });
    expect(r.status).toBe(400);
  });

  it("closing a request leaves nothing set up", async () => {
    const body = request({ organisationName: "Not Yet Academy", email: email("later") });
    await new Client().post("/api/organisation-requests", body);
    const req = (await platform.get("/api/platform/organisation-requests")).body.requests.find((x: { email: string }) => x.email === body.email);
    expect((await platform.patch(`/api/platform/organisation-requests/${req.id}`, { status: "declined" })).status).toBe(200);
    const [rq] = await sql`select status, institution_id from organisation_requests where id = ${req.id}`;
    expect(rq).toMatchObject({ status: "declined", institutionId: null });
    expect((await platform.patch(`/api/platform/organisation-requests/${req.id}`, { status: "declined" })).status).toBe(404);
  });
});
