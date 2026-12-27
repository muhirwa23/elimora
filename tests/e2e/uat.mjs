// User acceptance test: the 10 flows of the release-readiness spec (§6), driven through the real screens,
// plus edge cases. Each flow passes or fails on its own; evidence screenshots go to $OUT.
// Run against a dev server with the development database (it reads verification mail from mail_outbox):
//   PW_MODULE=... CHROMIUM_PATH=... BASE=http://localhost:3100 node tests/e2e/uat.mjs
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const { chromium, devices } = await import(process.env.PW_MODULE || "playwright");
const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp/uat";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
fs.mkdirSync(OUT, { recursive: true });
const S = Date.now().toString(36);
const psql = (q) => execFileSync("psql", [DB, "-tAc", q]).toString().trim();
psql("delete from rate_limits");
const mailLink = (to, kind = "verify_email") => psql(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email='${to}' and kind='${kind}' order by created_at desc limit 1`);
const waitMail = async (to, kind) => { for (let i = 0; i < 30; i++) { const l = mailLink(to, kind); if (l) return l; await new Promise((r) => setTimeout(r, 300)); } throw new Error(`no ${kind} mail for ${to}`); };

const results = [];
const bugs = [];
async function flow(n, title, fn) {
  const t = Date.now();
  try { await fn(); results.push({ n, title, ok: true, ms: Date.now() - t }); console.log(`PASS ${n}. ${title}`); }
  catch (e) { results.push({ n, title, ok: false, error: e.message.split("\n")[0] }); console.log(`FAIL ${n}. ${title}: ${e.message.split("\n")[0]}`); }
}
const shot = (p, name) => p.screenshot({ path: path.join(OUT, `${name}.png`) });
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--disable-gpu"] } : {});
async function ctx(phone = false) {
  const c = await browser.newContext(phone ? { ...devices["Pixel 7"] } : { viewport: { width: 1366, height: 860 } });
  c.setDefaultTimeout(12000);
  const p = await c.newPage();
  p.on("pageerror", (e) => bugs.push(`pageerror ${e.message.slice(0, 200)}`));
  p.on("response", (r) => r.status() >= 500 && bugs.push(`${r.status()} ${r.url()}`));
  return { c, p };
}
async function signUpSelf(p, name, email, password, next) {
  await p.goto(`${BASE}/signup${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  await p.getByLabel("Your name").fill(name);
  await p.getByLabel("Email").fill(email);
  await p.getByLabel(/password/i).first().fill(password);
  await p.getByRole("button", { name: /create my account/i }).click();
  await p.waitForURL(/check-email/);
  await p.goto(await waitMail(email));
}

const pw = `Uat-${S}-pass`;
const people = {
  learner: { name: "Aline Uwase", email: `uat-learner-${S}@example.com` },
  learner2: { name: "Brian Mugisha", email: `uat-learner2-${S}@example.com` },
  admin: { name: "Claude Admin", email: `uat-admin-${S}@example.com` },
  teacher: { name: "Diane Teacher", email: `uat-teacher-${S}@example.com` },
  adminB: { name: "Eric OtherAdmin", email: `uat-adminb-${S}@example.com` },
  team: { name: "Algojua Team", email: `uat-team-${S}@example.com` },
};
const instA = `UAT University ${S}`;
const instB = `Other College ${S}`;
const L = await ctx(true);       // learner, on a phone
const L2 = await ctx(true);      // second learner, on a phone
const A = await ctx();           // institution A admin
const T = await ctx();           // teacher
let orgCode, courseId, docId;

await flow(1, "An individual registers, signs in and studies their own material", async () => {
  await signUpSelf(L.p, people.learner.name, people.learner.email, pw);
  await L.p.waitForURL(/\/app/);
  await L.c.clearCookies();
  await L.p.goto(`${BASE}/login`);
  await L.p.getByLabel("Email").fill(people.learner.email);
  await L.p.getByLabel("Password", { exact: true }).fill(pw);
  await L.p.getByRole("button", { name: /^sign in$/i }).click();
  await L.p.waitForURL(/\/app/);
  await L.p.goto(`${BASE}/app`);
  await L.p.getByRole("button", { name: /paste text/i }).first().click();
  await L.p.getByPlaceholder("Paste your notes here").fill("My photosynthesis notes\n" + "Photosynthesis turns light, water and carbon dioxide into glucose and oxygen in the chloroplast. ".repeat(10));
  await L.p.getByRole("dialog").getByRole("button", { name: /^add/i }).last().click();
  await L.p.getByRole("dialog").waitFor({ state: "hidden" });
  // The pasted notes are staged in the home omnibox; the arrow creates the study set and opens it.
  await L.p.getByTestId("staged-material").waitFor();
  await L.p.getByRole("button", { name: "Start learning" }).click();
  await L.p.waitForURL(/\/app\/docs\//);
  await L.p.goto(`${BASE}/app`);
  await L.p.getByRole("link", { name: /my photosynthesis notes/i }).first().click();
  await L.p.waitForURL(/\/app\/docs\//);
  await L.p.getByText(/chloroplast/i).first().waitFor({ timeout: 30000 });
  await shot(L.p, "01-learner-own-material");
});

await flow(3, "An institution admin creates the institution and signs in through the separate institution portal", async () => {
  await A.p.goto(`${BASE}/institution/signup`);
  await A.p.getByLabel("Institution name").fill(instA);
  await A.p.getByLabel("Your name").fill(people.admin.name);
  await A.p.getByLabel("Work email").fill(people.admin.email);
  await A.p.getByLabel("Password").fill(pw);
  await A.p.getByRole("button", { name: /create institution account/i }).click();
  await A.p.waitForURL(/check-email/);
  await A.p.goto(await waitMail(people.admin.email));
  await A.p.waitForURL(/\/institution/);
  await A.c.clearCookies();
  await A.p.goto(`${BASE}/institution`);
  await A.p.waitForURL(/institution\/login/);
  await A.p.getByLabel("Work email").fill(people.admin.email);
  await A.p.getByLabel("Password").fill(pw);
  await A.p.getByRole("button", { name: /sign in to the portal/i }).click();
  await A.p.waitForURL(/\/institution$/);
  await A.p.getByText(/enrolled students/i).waitFor();
  await shot(A.p, "03-portal-dashboard");
  // The learner login page is a different product: the learner app has no admin navigation.
  if (await A.p.getByRole("link", { name: "Staff" }).count() === 0) throw new Error("portal navigation missing");
});

await flow(2, "A learner joins the institution with an organisation code", async () => {
  await A.p.goto(`${BASE}/institution/codes`);
  await A.p.getByRole("button", { name: /^new code$/i }).click();
  await A.p.getByLabel("Name").fill("2027 intake");
  await A.p.getByRole("button", { name: /create code/i }).click();
  await A.p.getByText(/share this code/i).waitFor();
  orgCode = (await (await A.c.request.get(`${BASE}/api/institution/codes`)).json()).codes.find((c) => c.label === "2027 intake").code;
  await A.p.getByRole("button", { name: "Done" }).click();
  await L.p.goto(`${BASE}/app`);
  await L.p.getByRole("button", { name: /join with a code/i }).first().click();
  await L.p.getByLabel("Code", { exact: true }).fill(orgCode);
  await L.p.getByRole("dialog").getByRole("button", { name: /^join$/i }).click();
  await L.p.getByText(new RegExp(`joined ${instA}`, "i")).waitFor();
  await shot(L.p, "02-learner-joined");
  await L.p.getByRole("button", { name: "Done" }).click();
});

await flow(4, "The admin creates a teacher account (invitation, sign-up, acceptance)", async () => {
  await A.p.goto(`${BASE}/institution/staff`);
  await A.p.getByRole("button", { name: /invite staff/i }).click();
  await A.p.getByLabel("Role").selectOption({ label: "Teacher / lecturer" });
  await A.p.getByLabel(/email addresses/i).fill(people.teacher.email);
  await A.p.getByRole("button", { name: /send invitation/i }).click();
  await A.p.getByText(/1 of 1 invitations sent/i).waitFor();
  await A.p.getByRole("button", { name: "Done" }).click();
  const invite = await waitMail(people.teacher.email, "invitation");
  await T.p.goto(invite);
  await T.p.getByRole("button", { name: /create an account/i }).click();
  await T.p.waitForURL(/signup/);
  await T.p.getByLabel("Your name").fill(people.teacher.name);
  await T.p.getByLabel("Email").fill(people.teacher.email);
  await T.p.getByLabel(/password/i).first().fill(pw);
  await T.p.getByRole("button", { name: /create my account/i }).click();
  await T.p.waitForURL(/check-email/);
  await T.p.goto(await waitMail(people.teacher.email));
  await T.p.waitForURL(/\/invite\//);
  await T.p.getByRole("button", { name: /accept invitation/i }).click();
  // Staff go straight to the organisation portal after accepting.
  await T.p.waitForURL(/\/institution/);
  await A.p.goto(`${BASE}/institution/staff`);
  await A.p.getByText(people.teacher.name).first().waitFor();
  await shot(A.p, "04-staff-list");
});

await flow(5, "The teacher uploads material to their course (it starts as a draft)", async () => {
  await A.p.goto(`${BASE}/institution/courses`);
  await A.p.getByRole("button", { name: /^new course$/i }).click();
  await A.p.getByLabel("Course name").fill("Plant Biology");
  await A.p.getByLabel(/course code/i).fill("BIO201");
  await A.p.getByRole("dialog").getByLabel(people.teacher.name).check();
  await A.p.getByRole("button", { name: /create course/i }).click();
  await A.p.getByRole("link", { name: "Plant Biology" }).waitFor();
  await T.p.goto(`${BASE}/institution`);
  await T.p.getByRole("link", { name: "Courses" }).first().click();
  await T.p.getByRole("link", { name: "Plant Biology" }).click();
  await T.p.waitForURL(/institution\/courses\/[0-9a-f-]{36}$/);
  courseId = T.p.url().split("/").pop();
  await T.p.getByRole("button", { name: /add material/i }).click();
  await T.p.getByRole("button", { name: /paste text/i }).click();
  await T.p.getByLabel("Title").fill("Leaf structure");
  await T.p.getByPlaceholder("Paste your notes here").fill("The leaf has a waxy cuticle, an upper epidermis, palisade mesophyll and stomata for gas exchange. ".repeat(10));
  await T.p.getByRole("dialog").getByRole("button", { name: /^add/i }).last().click();
  await T.p.locator("table").getByText("Draft", { exact: true }).waitFor();
  docId = psql(`select id from documents where space_id = '${courseId}' and title = 'Leaf structure'`);
  await shot(T.p, "05-teacher-draft");
});

await flow(6, "The teacher publishes the material to a student group", async () => {
  // Students: the org-code learner is enrolled by the teacher; a second learner joins with the course code.
  const courseCode = (await (await T.c.request.get(`${BASE}/api/institution/courses/${courseId}`)).json()).joinCode;
  await signUpSelf(L2.p, people.learner2.name, people.learner2.email, pw);
  await L2.p.goto(`${BASE}/app`);
  await L2.p.getByRole("button", { name: /join with a code/i }).first().click();
  await L2.p.getByLabel("Code", { exact: true }).fill(courseCode);
  await L2.p.getByRole("dialog").getByRole("button", { name: /^join$/i }).click();
  await L2.p.waitForURL(/\/app\/spaces\//);
  await T.p.reload();
  await T.p.getByRole("button", { name: /^students/i }).click();
  await T.p.getByRole("button", { name: /enrol students/i }).click();
  await T.p.getByRole("dialog").getByLabel(new RegExp(people.learner.name)).check();
  await T.p.getByRole("button", { name: /^enrol \(1\)/i }).click();
  await T.p.getByRole("link", { name: people.learner.name }).waitFor();
  await T.p.getByRole("button", { name: /^groups/i }).click();
  await T.p.getByLabel("Group name").fill("Lab group A");
  await T.p.getByRole("button", { name: /add group/i }).click();
  await T.p.getByRole("button", { name: /choose students/i }).click();
  await T.p.getByRole("dialog").getByLabel(people.learner.name).check();
  await T.p.getByRole("button", { name: /save \(1\)/i }).click();
  await T.p.getByRole("button", { name: /^materials/i }).click();
  await T.p.getByRole("button", { name: "Audience" }).click();
  await T.p.getByRole("dialog").getByLabel(/lab group a/i).check();
  await T.p.getByRole("button", { name: /publish to these/i }).click();
  await T.p.locator("table").getByText(/lab group a/i).first().waitFor();
  await shot(T.p, "06-published-to-group");
});

await flow(7, "Students see and open what was published to them, and only that", async () => {
  await L.p.goto(`${BASE}/app/spaces/${courseId}`);
  await L.p.getByRole("link", { name: /leaf structure/i }).first().click();
  await L.p.waitForURL(/\/app\/docs\//);
  await L.p.getByText(/palisade mesophyll/i).first().waitFor({ timeout: 30000 });
  await shot(L.p, "07-student-opens-material");
  await L2.p.goto(`${BASE}/app/spaces/${courseId}`);
  await L2.p.getByRole("heading", { name: /plant biology/i }).first().waitFor();
  if (await L2.p.getByRole("link", { name: /leaf structure/i }).count()) throw new Error("student outside the group can see the material");
  const direct = await L2.c.request.get(`${BASE}/api/documents/${docId}`);
  if (direct.status() !== 404) throw new Error(`direct document request by outsider gave ${direct.status()}`);
  await shot(L2.p, "07b-other-student-does-not-see-it");
});

await flow(8, "The admin monitors enrolment and progress", async () => {
  await A.p.goto(`${BASE}/institution/students`);
  await A.p.getByRole("button", { name: people.learner.name }).click();
  await A.p.waitForURL(/students\/[0-9a-f-]{36}/);
  await A.p.getByText("Plant Biology").first().waitFor();
  await shot(A.p, "08-student-profile");
  await A.p.goto(`${BASE}/institution/reports`);
  const row = A.p.locator("table", { has: A.p.getByRole("columnheader", { name: "Opened everything" }) }).locator("tr", { hasText: "Plant Biology" });
  await row.waitFor();
  const text = await row.innerText();
  // Two students; the material was published to Lab group A only, so only Aline had something to open, and she opened it:
  // completion counts each student against what was published to them, so it is 100% with one student who opened everything.
  const cells = text.split(/\t|\n/).map((x) => x.trim()).filter(Boolean);
  if (cells[2] !== "2" || cells[3] !== "100%" || cells[4] !== "1") throw new Error(`course row should show 2 students, 100% completion, 1 opened everything: ${cells.join(" | ")}`);
  await shot(A.p, "08b-reports");
});

await flow(9, "The institution manages licences and enrolment capacity", async () => {
  // A code with a use limit of 1 is used up by one learner; the next is refused with a clear message.
  await A.p.goto(`${BASE}/institution/codes`);
  await A.p.getByRole("button", { name: /^new code$/i }).click();
  await A.p.getByLabel("Name").fill("One seat");
  await A.p.getByLabel(/use limit/i).fill("1");
  await A.p.getByRole("button", { name: /create code/i }).click();
  await A.p.getByText(/share this code/i).waitFor();
  const oneSeat = (await (await A.c.request.get(`${BASE}/api/institution/codes`)).json()).codes.find((c) => c.label === "One seat").code;
  const X = await ctx(true);
  await signUpSelf(X.p, "Fred Firstcome", `uat-x-${S}@example.com`, pw);
  await X.p.goto(`${BASE}/app`);
  await X.p.getByRole("button", { name: /join with a code/i }).first().click();
  await X.p.getByLabel("Code", { exact: true }).fill(oneSeat);
  await X.p.getByRole("dialog").getByRole("button", { name: /^join$/i }).click();
  await X.p.getByText(/you've joined/i).waitFor();
  const Y = await ctx(true);
  await signUpSelf(Y.p, "Grace Late", `uat-y-${S}@example.com`, pw);
  await Y.p.goto(`${BASE}/app`);
  await Y.p.getByRole("button", { name: /join with a code/i }).first().click();
  await Y.p.getByLabel("Code", { exact: true }).fill(oneSeat);
  await Y.p.getByRole("dialog").getByRole("button", { name: /^join$/i }).click();
  await Y.p.getByText(/code is full|no longer|limit/i).first().waitFor();
  await shot(Y.p, "09-code-limit-reached");
  // The admin asks for more places; the Algojua team (granted on the server) answers with a licence.
  await A.p.goto(`${BASE}/institution/licence`);
  await A.p.getByLabel(/student places needed/i).fill("300");
  await A.p.getByRole("button", { name: /send request/i }).click();
  await A.p.getByText(/your request is with/i).waitFor();
  const team = await ctx();
  await signUpSelf(team.p, people.team.name, people.team.email, pw);
  execFileSync("npx", ["tsx", "scripts/platform-admin.ts", "grant", people.team.email], { env: { ...process.env, DATABASE_URL: DB }, stdio: "pipe" });
  await team.c.clearCookies();
  await team.p.goto(`${BASE}/platform/login`);
  await team.p.getByLabel("Email").fill(people.team.email);
  await team.p.getByLabel("Password").fill(pw);
  await team.p.getByRole("button", { name: /sign in to the console/i }).click();
  await team.p.waitForURL(/\/platform$/);
  await team.p.getByRole("link", { name: instA }).click();
  await team.p.getByRole("button", { name: /issue licence/i }).nth(1).click();
  await team.p.getByRole("dialog").getByRole("button", { name: /issue licence/i }).click();
  await team.p.getByText("Answered").waitFor();
  await A.p.reload();
  await A.p.getByText(/\/ 300/).first().waitFor();
  await shot(A.p, "09b-licence-renewed");
  // With every place taken, a new student is refused; the institution sees why.
  const used = Number(psql(`select count(*) from memberships m join institutions i on i.id = m.institution_id where i.name = '${instA}' and m.role = 'student' and m.status = 'active'`));
  psql(`update licences set seats = 0 where institution_id = (select id from institutions where name = '${instA}')`);
  psql(`update licences set seats = ${used} where institution_id = (select id from institutions where name = '${instA}') and plan = 'trial'`);
  await Y.p.goto(`${BASE}/app`);
  await Y.p.getByRole("button", { name: /join with a code/i }).first().click();
  await Y.p.getByLabel("Code", { exact: true }).fill(orgCode);
  await Y.p.getByRole("dialog").getByRole("button", { name: /^join$/i }).click();
  await Y.p.getByText(/used all its student places/i).waitFor();
  await shot(Y.p, "09c-no-places-left");
  await A.p.reload();
  await A.p.getByText(/every place is taken/i).waitFor();
  await team.c.close(); await X.c.close(); await Y.c.close();
});

await flow(10, "Two institutions cannot reach each other's students, materials or analytics", async () => {
  const B = await ctx();
  await B.p.goto(`${BASE}/institution/signup`);
  await B.p.getByLabel("Institution name").fill(instB);
  await B.p.getByLabel("Your name").fill(people.adminB.name);
  await B.p.getByLabel("Work email").fill(people.adminB.email);
  await B.p.getByLabel("Password").fill(pw);
  await B.p.getByRole("button", { name: /create institution account/i }).click();
  await B.p.waitForURL(/check-email/);
  await B.p.goto(await waitMail(people.adminB.email));
  await B.p.waitForURL(/\/institution/);
  await B.p.goto(`${BASE}/institution/courses/${courseId}`);
  await B.p.getByText(/isn't part of your institution/i).waitFor();
  const learnerId = psql(`select id from users where email = '${people.learner.email}'`);
  await B.p.goto(`${BASE}/institution/students/${learnerId}`);
  await B.p.getByText(/not found|isn't|no student/i).first().waitFor();
  await shot(B.p, "10-other-institution-blocked");
  for (const url of [`/api/documents/${docId}`, `/api/institution/students/${learnerId}`, `/api/institution/courses/${courseId}`, `/api/spaces/${courseId}`, `/api/spaces/${courseId}/dashboard`]) {
    const r = await B.c.request.get(BASE + url);
    if (r.status() !== 404 && r.status() !== 403) throw new Error(`${url} gave ${r.status()} to another institution`);
  }
  const rep = await (await B.c.request.get(`${BASE}/api/institution/reports`)).json();
  if (rep.courses.length || rep.status.active) throw new Error("other institution's reports include data");
  const students = await (await B.c.request.get(`${BASE}/api/institution/members?group=students`)).json();
  if (students.members.length) throw new Error("other institution sees students");
  const patch = await B.c.request.patch(`${BASE}/api/documents/${docId}`, { data: { visibility: "draft" }, headers: { origin: BASE } });
  if (patch.status() !== 404) throw new Error(`other institution could change a document: ${patch.status()}`);
  await B.c.close();
});

await flow(11, "Edge cases: duplicate sign-up, bad and expired codes, invalid input, failed requests", async () => {
  const E = await ctx();
  // Duplicate registration does not create a second account or reveal anything more than a normal sign-up.
  await E.p.goto(`${BASE}/signup`);
  await E.p.getByLabel("Your name").fill("Someone Else");
  await E.p.getByLabel("Email").fill(people.learner.email);
  await E.p.getByLabel(/password/i).first().fill("another-pass-123");
  await E.p.getByRole("button", { name: /create my account/i }).click();
  await E.p.waitForURL(/check-email/).catch(async () => { await E.p.getByText(/already|exists/i).first().waitFor(); });
  if (psql(`select count(*) from users where lower(email) = '${people.learner.email}'`) !== "1") throw new Error("duplicate account created");
  await shot(E.p, "11a-duplicate-signup");
  // Wrong password.
  await E.p.goto(`${BASE}/login`);
  await E.p.getByLabel("Email").fill(people.learner.email);
  await E.p.getByLabel("Password", { exact: true }).fill("wrong");
  await E.p.getByRole("button", { name: /^sign in$/i }).click();
  await E.p.getByText(/don't match/i).waitFor();
  // Unknown and expired codes on the sign-up page.
  await E.p.goto(`${BASE}/signup?code=NOSUCH99`);
  await E.p.getByText(/couldn't find that code/i).first().waitFor();
  psql(`update enrollment_codes set expires_at = now() - interval '1 day' where code = '${orgCode}'`);
  await E.p.goto(`${BASE}/signup?code=${orgCode}`);
  await E.p.getByText(/expired/i).first().waitFor();
  await shot(E.p, "11b-expired-code");
  psql(`update enrollment_codes set expires_at = null where code = '${orgCode}'`);
  // Invalid input: a course needs a name; the server refuses a blank one too.
  const blank = await A.c.request.post(`${BASE}/api/institution/courses`, { data: { name: " " }, headers: { origin: BASE } });
  if (blank.status() !== 400) throw new Error(`blank course name gave ${blank.status()}`);
  // A failed request shows an error, not a broken page.
  await A.p.route("**/api/institution/courses", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The server had a problem. Try again." }) }));
  await A.p.goto(`${BASE}/institution/courses`);
  await A.p.getByText(/the server had a problem/i).waitFor();
  await shot(A.p, "11c-api-failure");
  await A.p.unroute("**/api/institution/courses");
  await E.c.close();
});

const failed = results.filter((r) => !r.ok);
const report = { when: new Date().toISOString(), base: BASE, results, unexpectedServerErrors: bugs.filter((b) => !/\/api\/institution\/courses$/.test(b)) };
fs.writeFileSync(path.join(OUT, "uat-results.json"), JSON.stringify(report, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} flows passed`);
console.log("Unexpected 5xx / page errors:", report.unexpectedServerErrors.length ? report.unexpectedServerErrors : "none");
await browser.close();
process.exit(failed.length || report.unexpectedServerErrors.length ? 1 : 0);
