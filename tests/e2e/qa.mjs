// Browser walk-through with screenshots. Data is set up through the API (same cookies as the page),
// then each screen is opened and photographed at desktop and phone sizes.
//   BASE=http://localhost:3000 OUT=/tmp/qa node tests/e2e/qa.mjs
import fs from "node:fs";
import { execFileSync, execSync } from "node:child_process";
const { chromium, devices } = await import(process.env.PW_MODULE || "playwright");
import path from "node:path";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp/qa";
const PDF = process.env.PDF || path.resolve("tests/fixtures/cells.pdf");
fs.mkdirSync(OUT, { recursive: true });
const stamp = Date.now();
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
function mailLink(to, kind = "verify_email") {
  return execSync(`psql "${DB}" -tAc "select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email='${to}' and kind='${kind}' order by created_at desc limit 1"`).toString().trim();
}
// Development database only: start with clean rate-limit counters so repeated runs from localhost aren't throttled.
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
async function registerAndVerify(req, body) {
  await json(req, "POST", "/api/register", body);
  await new Promise((r) => setTimeout(r, 600));
  const link = mailLink(body.email);
  if (!link) throw new Error("no verification mail");
  await req.get(BASE + link.replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0 });
}
const problems = [];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function watch(page, label) {
  // Expected refusals: wrong passwords and bad codes on the forms, and a learner opening the institution portal.
  const expected = (m) => (label === "forms" && /status of (401|400)/.test(m.text())) || (/status of 403/.test(m.text()) && /\/api\/institution\/overview/.test(m.location()?.url ?? ""))
    || (/status of 404/.test(m.text()) && /\/api\/platform\//.test(m.location()?.url ?? ""));
  page.on("console", (m) => m.type() === "error" && !expected(m) && problems.push(`[${label}] console: ${m.text().slice(0, 300)}`));
  page.on("pageerror", (e) => problems.push(`[${label}] pageerror: ${e.message.slice(0, 300)}`));
  page.on("response", (r) => r.status() >= 500 && problems.push(`[${label}] ${r.status()} ${r.url()}`));
}
async function shot(page, name, wait = 800) {
  await page.waitForTimeout(wait);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  await a11y(page, name);
  log("shot", name);
}
/** Basic accessibility checks on what is on screen: every field and button has a name, images have alt text, no horizontal scroll. */
async function a11y(page, name) {
  const issues = await page.evaluate(() => {
    const out = [];
    const visible = (el) => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none"; };
    const named = (el) => !!(el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.getAttribute("title")
      || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest("label"));
    for (const el of document.querySelectorAll("input:not([type=hidden]), select, textarea")) {
      if (visible(el) && !named(el) && el.type !== "file") out.push(`unlabelled ${el.tagName.toLowerCase()}${el.placeholder ? ` "${el.placeholder}"` : ""}`);
    }
    for (const el of document.querySelectorAll("button, a[href], [role=button]")) {
      if (visible(el) && !(el.textContent || "").trim() && !el.getAttribute("aria-label") && !el.getAttribute("title") && !el.querySelector("img[alt]:not([alt=''])")) out.push(`nameless ${el.tagName.toLowerCase()} ${el.className.toString().slice(0, 40)}`);
    }
    for (const el of document.querySelectorAll("img")) if (visible(el) && !el.hasAttribute("alt")) out.push(`img without alt ${el.src.slice(-40)}`);
    if (document.documentElement.scrollWidth > window.innerWidth + 2) out.push(`page scrolls sideways (${document.documentElement.scrollWidth}px > ${window.innerWidth}px)`);
    return [...new Set(out)];
  });
  for (const i of issues) problems.push(`[a11y ${name}] ${i}`);
}
async function step(name, fn) {
  try {
    await fn();
    log("ok", name);
  } catch (e) {
    problems.push(`STEP FAILED ${name}: ${e.message.split("\n")[0]}`);
    log("FAIL", name, e.message.split("\n")[0]);
  }
}
async function json(req, method, url, data) {
  const res = await req.fetch(BASE + url, { method, data, failOnStatusCode: false });
  const body = await res.json().catch(() => ({}));
  if (!res.ok()) throw new Error(`${method} ${url} -> ${res.status()} ${JSON.stringify(body).slice(0, 200)}`);
  return body;
}
async function waitFor(fn, ms = 60000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--disable-gpu"] } : {});
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
desk.setDefaultTimeout(8000);
const page = await desk.newPage();
watch(page, "desktop");
const req = desk.request;

let spaceId, docId, joinCode, examId;
const sets = {};

await step("setup via API", async () => {
  await registerAndVerify(req, { mode: "institution", institutionName: "Kigali QA Academy", kind: "school", name: "Ama Lecturer", email: `qa-l-${stamp}@example.com`, password: `QaPass-${stamp}` });
  spaceId = (await json(req, "POST", "/api/spaces", { name: "S5 Biology", subject: "Biology", level: "S5" })).id;
  joinCode = (await json(req, "GET", `/api/spaces/${spaceId}`)).space.joinCode;
  const up = await req.post(`${BASE}/api/spaces/${spaceId}/documents`, { multipart: { purpose: "material", file: { name: "cells.pdf", mimeType: "application/pdf", buffer: fs.readFileSync(PDF) } } });
  docId = (await up.json()).id;
  await waitFor(async () => (await json(req, "GET", `/api/documents/${docId}`)).document.status === "ready");
  for (const k of ["summary", "notes", "chapters", "flashcards", "quiz", "lesson_plan", "podcast", "whiteboard"]) {
    sets[k] = (await json(req, "POST", `/api/documents/${docId}/study-sets`, { kind: k })).id;
  }
  await waitFor(async () => {
    for (const id of Object.values(sets)) if ((await json(req, "GET", `/api/study-sets/${id}`)).set.status !== "ready") return false;
    return true;
  });
  examId = (await json(req, "POST", `/api/spaces/${spaceId}/exams`, { title: "Cells mock exam", sourceDocumentIds: [docId], settings: { count: 6, types: ["mcq", "fill", "tf"], timeLimitMinutes: 20 } })).id;
  await waitFor(async () => (await json(req, "GET", `/api/exams/${examId}`)).exam.status === "ready");
  // A class exam can only be shared once the lecturer has checked every question (Phase 1).
  const ready = (await json(req, "GET", `/api/exams/${examId}`)).exam;
  await json(req, "POST", `/api/exams/${examId}/check-all`, { count: ready.questions.length });
  await json(req, "PATCH", `/api/exams/${examId}`, { published: true });
  log("space", spaceId, "doc", docId, "code", joinCode);
});

await step("home", async () => {
  await page.goto(BASE + "/app");
  await shot(page, "03-home", 2000);
});
await step("space", async () => {
  await page.goto(`${BASE}/app/spaces/${spaceId}`);
  await shot(page, "05-space", 2000);
  await page.getByRole("button", { name: /add material/i }).first().click();
  await shot(page, "06-add-material");
  await page.keyboard.press("Escape");
});
await step("workspace", async () => {
  await page.goto(`${BASE}/app/docs/${docId}`);
  await shot(page, "08-workspace", 5000);
});
await step("chat", async () => {
  const box = page.locator("textarea").last();
  await box.fill("What do mitochondria do?");
  await box.press("Enter");
  await shot(page, "09-chat-answer", 6000);
  const chip = page.locator("button", { hasText: /^p\.\s?\d+$/ }).first();
  await chip.click();
  await page.locator(".cite-highlight").first().waitFor({ timeout: 4000 }).catch(() => {
    throw new Error("tapping a citation didn't highlight the cited passage");
  });
  await shot(page, "10-citation-jump", 1500);
});
await step("citation link from another document highlights the passage", async () => {
  const { chunks } = await json(req, "GET", `/api/documents/${docId}/pages`);
  const target = chunks.find((c) => c.pageNo === 2) ?? chunks[chunks.length - 1];
  await page.goto(`${BASE}/app/docs/${docId}?page=${target.pageNo}&chunk=${target.id}`);
  await page.locator(".cite-highlight").first().waitFor({ timeout: 10000 }).catch(() => {
    throw new Error("a ?chunk= link didn't highlight the cited passage");
  });
  await shot(page, "10a-citation-link", 800);
});
await step("remake keeps the old version, and the tools list follows the set's state", async () => {
  const psql = (q) => execFileSync("psql", [DB, "-tAc", q]).toString().trim();
  const made = await json(req, "POST", `/api/documents/${docId}/study-sets`, { kind: "podcast", fresh: true });
  for (let i = 0; i < 60 && (await json(req, "GET", `/api/study-sets/${made.id}`)).set.status !== "ready"; i++) await page.waitForTimeout(300);
  // A remake that failed: the old version stays on screen with a clear note.
  psql(`insert into jobs (kind, payload, status, attempts, last_error) values ('study_set', '{"setId":"${made.id}","remake":true}', 'failed', 1, 'The AI model is very busy right now. Please try again in a minute.')`);
  await page.goto(`${BASE}/app/docs/${docId}?set=${made.id}`);
  await page.locator("[data-remake=failed]").waitFor({ timeout: 10000 });
  const text = await page.locator("[data-remake=failed]").innerText();
  if (!/this one is kept/.test(text)) throw new Error(`remake note says: ${text}`);
  if (!(await page.getByText("Why do cells respire?").count()) && !(await page.locator("article, [data-podcast], main").first().innerText()).length) throw new Error("old version not shown");
  await shot(page, "10c-remake-failed", 500);
  // A set that fails while open: the tools list stops saying "Ready to open".
  const toolText = () => page.evaluate(() => [...document.querySelectorAll("button")].find((b) => /Audio recap\s*(Listen on the go|Ready to open)/.test(b.textContent || ""))?.textContent || "(tool not found)");
  // Other ready audio recaps of this document would rightly keep "Ready to open"; set them aside for this check.
  const others = psql(`select string_agg(id::text, ',') from study_sets where document_id = '${docId}' and kind = 'podcast' and status = 'ready' and id <> '${made.id}'`);
  if (others) psql(`update study_sets set status = 'queued' where id in ('${others.split(",").join("','")}')`);
  // The tools list is on an empty chat; the set stays open (and keeps checking) in its own tab.
  const openWithNewChat = async () => {
    await page.reload();
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "New chat", exact: true }).first().click();
    await page.waitForTimeout(800);
  };
  psql(`update study_sets set status = 'running', updated_at = now() where id = '${made.id}'`);
  await openWithNewChat();
  psql(`update study_sets set status = 'failed', error = 'test failure', updated_at = now() where id = '${made.id}'`);
  await page.waitForTimeout(6000);
  const t = await toolText();
  // And the other way: a set that finishes while open makes the list say "Ready to open" without a reload.
  psql(`update study_sets set status = 'running', error = null, updated_at = now() where id = '${made.id}'`);
  await openWithNewChat();
  const before = await toolText();
  psql(`update study_sets set status = 'ready', updated_at = now() where id = '${made.id}'`);
  await page.waitForTimeout(6000);
  const t2 = await toolText();
  if (others) psql(`update study_sets set status = 'ready' where id in ('${others.split(",").join("','")}')`);
  if (/Ready to open/.test(t)) throw new Error(`tools list still says ready after the set failed: ${t}`);
  if (/Ready to open/.test(before) || !/Ready to open/.test(t2)) throw new Error(`tools list didn't follow the set: before "${before}", after "${t2}"`);
});
await step("selection toolbar", async () => {
  const span = page.locator(".textLayer span", { hasText: "Mitochondria" }).first();
  await span.dblclick();
  await shot(page, "10b-selection-toolbar", 800);
});
const order = ["summary", "notes", "chapters", "flashcards", "quiz", "lesson_plan", "podcast", "whiteboard"];
for (const [i, k] of order.entries()) {
  await step(`set ${k}`, async () => {
    await page.goto(`${BASE}/app/docs/${docId}?set=${sets[k]}`);
    await shot(page, `${11 + i}-${k}`, 4500);
  });
}
await step("flashcard flip", async () => {
  await page.goto(`${BASE}/app/docs/${docId}?set=${sets.flashcards}`);
  await page.waitForTimeout(3500);
  const start = page.getByRole("button", { name: /start|study/i }).first();
  if (await start.count()) await start.click();
  await page.waitForTimeout(600);
  await page.keyboard.press("Space");
  await shot(page, "14b-flashcard-flipped", 1200);
});
await step("whiteboard play", async () => {
  await page.goto(`${BASE}/app/docs/${docId}?set=${sets.whiteboard}`);
  await page.waitForTimeout(3500);
  await page.getByRole("button", { name: /start lesson/i }).first().click();
  await shot(page, "19-whiteboard-playing", 6000);
  await shot(page, "19b-whiteboard-later", 9000);
});
await step("exam builder", async () => {
  await page.goto(`${BASE}/app/spaces/${spaceId}`);
  await page.waitForTimeout(2000);
  await page.getByRole("button", { name: /new exam|practice exam/i }).first().click();
  await shot(page, "20-exam-builder");
  await page.keyboard.press("Escape");
});
await step("exam page", async () => {
  await page.goto(`${BASE}/app/exams/${examId}`);
  await shot(page, "21-exam", 2500);
});
await step("teach + settings", async () => {
  await page.goto(`${BASE}/app/spaces/${spaceId}/teach`);
  await shot(page, "22-teach", 2500);
  await page.goto(`${BASE}/app/settings`);
  await shot(page, "23-settings", 2000);
});

// Student on a phone
const phone = await browser.newContext({ ...devices["Pixel 7"] });
phone.setDefaultTimeout(8000);
const sp = await phone.newPage();
watch(sp, "phone");
await step("student phone", async () => {
  await registerAndVerify(phone.request, { mode: "code", code: joinCode, name: "Keza Student", email: `qa-s-${stamp}@example.com`, password: `QaPass-${stamp}s`, birthYear: 2008 });
  await sp.goto(BASE + "/app/welcome");
  await shot(sp, "30-phone-welcome", 3000);
  await sp.goto(BASE + "/app");
  await shot(sp, "31-phone-home", 2500);
  await sp.goto(`${BASE}/app/docs/${docId}`);
  await shot(sp, "32-phone-doc", 5000);
  await sp.getByRole("button", { name: /^learn/i }).first().click();
  await shot(sp, "33-phone-learn", 1200);
  await sp.goto(`${BASE}/app/docs/${docId}?set=${sets.whiteboard}`);
  await sp.waitForTimeout(3000);
  await sp.getByRole("button", { name: /^learn/i }).first().click().catch(() => {});
  await sp.getByRole("button", { name: /start lesson/i }).first().click();
  await shot(sp, "34-phone-whiteboard", 7000);
});
await step("student exam on phone", async () => {
  const { attemptId } = await json(phone.request, "POST", `/api/exams/${examId}/start`);
  await sp.goto(`${BASE}/app/attempts/${attemptId}`);
  await shot(sp, "35-phone-exam", 3000);
  await sp.locator("label, button[role=radio], [role=radio]").first().click().catch(() => {});
  await shot(sp, "35b-phone-exam-answered", 800);
  await json(phone.request, "POST", `/api/attempts/${attemptId}/submit`, { answers: { 0: 0, 1: "nucleus", 2: true } });
  await sp.reload();
  await shot(sp, "36-phone-results", 3000);
});
await step("student review + progress", async () => {
  await sp.goto(BASE + "/app/review");
  await shot(sp, "37-phone-review", 2500);
  await sp.goto(BASE + "/app/progress");
  await shot(sp, "38-phone-progress", 2500);
});

// Sign-up, sign-in and password reset through the real forms.
const fresh = await browser.newContext({ viewport: { width: 1280, height: 860 } });
fresh.setDefaultTimeout(10000);
const fp = await fresh.newPage();
watch(fp, "forms");
const formEmail = `qa-f-${stamp}@example.com`;
await step("sign up through the form", async () => {
  await fp.goto(BASE + "/signup");
  await fp.getByLabel("Your name").fill("Form Person");
  await fp.getByLabel("Email").fill(formEmail);
  await fp.getByLabel(/password/i).first().fill("FormPass-123");
  await fp.getByRole("button", { name: /create my account/i }).click();
  await fp.waitForURL(/check-email/);
  await shot(fp, "40-check-email", 800);
  const link = mailLink(formEmail);
  await fp.goto(link);
  await fp.waitForURL(/\/app/);
  await shot(fp, "41-welcome", 2500);
});
await step("sign in, out and reset through the forms", async () => {
  await fp.goto(BASE + "/app");
  await fp.getByRole("button", { name: /sign out/i }).first().click().catch(async () => fresh.clearCookies());
  await fp.goto(BASE + "/login");
  await fp.getByLabel("Email").fill(formEmail);
  await fp.getByLabel("Password", { exact: true }).fill("wrong-password");
  await fp.getByRole("button", { name: /^sign in$/i }).click();
  await fp.getByText(/don't match/i).waitFor();
  await shot(fp, "42-login-error", 300);
  await fp.getByRole("link", { name: /forgot your password/i }).click();
  await fp.waitForURL(/forgot-password/);
  await fp.getByLabel("Email").fill(formEmail);
  await fp.getByRole("button", { name: /send reset link/i }).click();
  await fp.getByText(/on its way/i).waitFor();
  await new Promise((r) => setTimeout(r, 600));
  await fp.goto(mailLink(formEmail, "reset_password"));
  await fp.waitForURL(/reset-password\?token=/);
  await fp.getByLabel("New password").fill("FormPass-456");
  await fp.getByLabel("Type it again").fill("FormPass-456");
  await fp.getByRole("button", { name: /save password/i }).click();
  await fp.waitForURL(/\/login/);
  await fp.getByLabel("Email").fill(formEmail);
  await fp.getByLabel("Password", { exact: true }).fill("FormPass-456");
  await fp.getByRole("button", { name: /^sign in$/i }).click();
  await fp.waitForURL(/\/app/);
  await shot(fp, "43-signed-in-after-reset", 2000);
});
await step("join an institution later from the home page", async () => {
  await fp.goto(BASE + "/app");
  await fp.getByRole("button", { name: /join with a code/i }).first().click();
  await fp.getByLabel("Code", { exact: true }).fill(joinCode);
  await fp.getByRole("button", { name: /^join$/i }).click();
  // A school asks for a year of birth the first time.
  await fp.getByLabel(/year of birth/i).fill("2006");
  await shot(fp, "44a-join-asks-year", 300);
  await fp.getByRole("button", { name: /^join$/i }).click();
  await fp.waitForURL(/\/app\/spaces\//);
  await shot(fp, "44-joined-course", 2000);
  await fp.goto(BASE + "/app");
  await shot(fp, "45-home-grouped", 2000);
  await fp.goto(BASE + "/app/settings");
  await shot(fp, "46-account", 1500);
});
const codeCtx = await browser.newContext({ ...devices["Pixel 7"] });
codeCtx.setDefaultTimeout(10000);
const cp = await codeCtx.newPage();
watch(cp, "code-signup");
await step("sign up with an enrollment code on a phone", async () => {
  await cp.goto(`${BASE}/signup?code=${joinCode}`);
  await cp.getByText(/you'll join/i).waitFor();
  await shot(cp, "47-phone-signup-code", 500);
  const e = `qa-c-${stamp}@example.com`;
  await cp.getByLabel("Your name").fill("Code Learner");
  await cp.getByLabel("Email").fill(e);
  await cp.getByLabel(/password/i).first().fill("CodePass-123");
  await cp.getByLabel("Year of birth").fill("2007");
  await cp.getByRole("button", { name: /create my account/i }).click();
  await cp.waitForURL(/check-email/);
  await cp.goto(mailLink(e));
  await cp.getByText(/you've joined/i).waitFor();
  await shot(cp, "48-phone-welcome-joined", 800);
});

// Institution portal: the owner signs in through the institution login page.
const admin = await browser.newContext({ viewport: { width: 1440, height: 900 } });
admin.setDefaultTimeout(10000);
const ap = await admin.newPage();
watch(ap, "portal");
await step("institution portal", async () => {
  await ap.goto(BASE + "/institution");
  await ap.waitForURL(/institution\/login/);
  await shot(ap, "50-portal-login", 400);
  await ap.getByLabel("Work email").fill(`qa-l-${stamp}@example.com`);
  await ap.getByLabel("Password").fill(`QaPass-${stamp}`);
  await ap.getByRole("button", { name: /sign in to the portal/i }).click();
  await ap.waitForURL(/\/institution$/);
  await ap.getByText(/enrolled students/i).waitFor();
  await shot(ap, "51-portal-dashboard", 1500);
  await ap.getByRole("link", { name: "Students" }).first().click();
  await ap.getByRole("columnheader", { name: "Student", exact: true }).waitFor();
  await shot(ap, "52-portal-students", 800);
  await ap.getByRole("button", { name: "Keza Student" }).click();
  await ap.waitForURL(/students\/[0-9a-f-]{36}/);
  await ap.getByText(/learning actions per week/i).first().waitFor();
  await shot(ap, "53-portal-student-profile", 1000);
  await ap.goto(BASE + "/institution/codes");
  await ap.getByRole("button", { name: /^new code$/i }).click();
  await ap.getByLabel("Name").fill("Open day 2027");
  await ap.getByLabel(/use limit/i).fill("30");
  await ap.getByRole("button", { name: /create code/i }).click();
  await ap.getByText(/share this code/i).waitFor();
  await shot(ap, "54-portal-code-created", 300);
  await ap.getByRole("button", { name: "Done" }).click();
  await shot(ap, "55-portal-codes", 800);
  await ap.goto(BASE + "/institution/staff");
  await ap.getByRole("button", { name: /invite staff/i }).click();
  await ap.getByLabel(/email addresses/i).fill(`qa-t-${stamp}@example.com`);
  await ap.getByRole("button", { name: /send invitation/i }).click();
  await ap.getByText(/1 of 1 invitations sent/i).waitFor();
  await shot(ap, "56-portal-invite-sent", 300);
  await ap.getByRole("button", { name: "Done" }).click();
  await ap.goto(BASE + "/institution/invitations");
  await shot(ap, "57-portal-invitations", 1000);
  await ap.goto(BASE + "/institution/activity");
  await shot(ap, "58-portal-activity", 1000);
  await ap.goto(BASE + "/institution/settings");
  await shot(ap, "59-portal-settings", 1200);
});
await step("institution portal on a phone, and a learner is turned away", async () => {
  const pc = await browser.newContext({ ...devices["Pixel 7"], storageState: await admin.storageState() });
  const pp = await pc.newPage();
  watch(pp, "portal-phone");
  await pp.goto(BASE + "/institution");
  await pp.getByText(/enrolled students/i).waitFor();
  await shot(pp, "60-portal-phone", 1200);
  await pp.getByRole("button", { name: /open menu/i }).click();
  await shot(pp, "61-portal-phone-menu", 500);
  await sp.goto(BASE + "/institution");
  await sp.getByText(/no staff access/i).waitFor();
  await shot(sp, "62-learner-no-portal", 300);
});

await step("courses: create, add a draft, publish to a group, enrol", async () => {
  await ap.goto(BASE + "/institution/courses");
  await ap.getByRole("heading", { name: "Courses" }).waitFor();
  await shot(ap, "63-portal-courses", 800);
  await ap.getByRole("button", { name: /^new course$/i }).click();
  await ap.getByLabel("Course name").fill("Cell Biology");
  await ap.getByLabel(/course code/i).fill("BIO110");
  await ap.getByLabel(/department/i).fill("Natural Sciences");
  await shot(ap, "64-portal-new-course", 300);
  await ap.getByRole("button", { name: /create course/i }).click();
  await ap.getByRole("link", { name: "Cell Biology" }).click();
  await ap.waitForURL(/institution\/courses\/[0-9a-f-]{36}$/);
  const courseId = ap.url().split("/").pop();
  await ap.getByText("Course join code").waitFor();
  await ap.getByRole("button", { name: /add material/i }).click();
  await ap.getByRole("button", { name: /paste text/i }).click();
  await ap.getByLabel("Title").fill("Mitosis notes");
  await ap.getByPlaceholder("Paste your notes here").fill("Mitosis is how one cell divides into two identical cells. ".repeat(20));
  await ap.getByRole("dialog").getByRole("button", { name: /^add/i }).last().click();
  await ap.getByRole("link", { name: "Mitosis notes" }).waitFor();
  await ap.locator("table").getByText("Draft", { exact: true }).waitFor();
  await shot(ap, "65-portal-course-draft", 800);
  // The phone student from earlier joins with the code: the draft is hidden.
  const code = (await json(admin.request, "GET", `/api/institution/courses/${courseId}`)).joinCode;
  await json(phone.request, "POST", "/api/spaces/join", { code });
  await sp.goto(`${BASE}/app/spaces/${courseId}`);
  await sp.getByRole("heading", { name: /cell biology/i }).first().waitFor();
  if (await sp.getByText("Mitosis notes").count()) problems.push("[courses] student saw a draft");
  await shot(sp, "66-student-sees-no-draft", 800);
  await ap.reload();
  await ap.getByRole("button", { name: "Students (1)" }).click();
  await shot(ap, "67-portal-course-students", 800);
  await ap.getByRole("button", { name: /groups/i }).click();
  await ap.getByLabel("Group name").fill("Lab group A");
  await ap.getByRole("button", { name: /add group/i }).click();
  await ap.getByRole("button", { name: /choose students/i }).click();
  await ap.getByRole("dialog").getByRole("checkbox").first().check();
  await ap.getByRole("button", { name: /save \(1\)/i }).click();
  await shot(ap, "68-portal-course-groups", 600);
  await ap.getByRole("button", { name: /materials/i }).click();
  await ap.getByRole("button", { name: "Audience" }).click();
  await ap.getByRole("dialog").getByRole("checkbox").first().check();
  await ap.getByRole("button", { name: /publish to these/i }).click();
  await ap.locator("table").getByText("Lab group A", { exact: false }).first().waitFor();
  await shot(ap, "69-portal-course-published", 800);
  await sp.reload();
  await sp.getByRole("link", { name: /mitosis notes/i }).first().waitFor();
  await shot(sp, "70-student-sees-published", 800);
  await ap.getByRole("button", { name: "Staff" }).click();
  await shot(ap, "71-portal-course-staff", 600);
});

await step("licence, reports and the Algojua team console", async () => {
  await ap.goto(BASE + "/institution/reports");
  await ap.getByRole("heading", { name: "Reports" }).waitFor();
  await ap.getByText("Cell Biology").first().waitFor();
  await shot(ap, "72-portal-reports", 1200);
  await ap.goto(BASE + "/institution/licence");
  await ap.getByRole("heading", { name: /licence and places/i }).waitFor();
  await ap.getByLabel(/student places needed/i).fill("120");
  await ap.getByLabel(/note for algojua/i).fill("Second intake in January");
  await ap.getByRole("button", { name: /send request/i }).click();
  await ap.getByText(/your request is with/i).waitFor();
  await shot(ap, "73-portal-licence", 1000);
  // An Algojua team member (granted on the server, never over the web) answers it.
  const teamEmail = `qa-team-${stamp}@example.com`;
  const team = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  team.setDefaultTimeout(10000);
  await registerAndVerify(team.request, { mode: "personal", name: "Team Member", email: teamEmail, password: `QaPass-${stamp}t` });
  execFileSync("psql", [DB, "-qc", `update users set platform_role = 'platform_admin' where email = '${teamEmail}'`]);
  await team.clearCookies();
  const tp = await team.newPage();
  watch(tp, "console");
  await tp.goto(BASE + "/platform");
  await tp.waitForURL(/platform\/login/);
  await tp.getByLabel("Email").fill(teamEmail);
  await tp.getByLabel("Password").fill(`QaPass-${stamp}t`);
  await tp.getByRole("button", { name: /sign in to the console/i }).click();
  await tp.waitForURL(/\/platform$/);
  await tp.getByRole("heading", { name: "Institutions" }).waitFor();
  await shot(tp, "74-console-institutions", 800);
  const instId = (await json(admin.request, "GET", "/api/institution/overview")).institution.id;
  await tp.locator(`a[href="/platform/institutions/${instId}"]`).click();
  await tp.getByText("Second intake in January").waitFor();
  await shot(tp, "75-console-institution", 800);
  await tp.getByRole("button", { name: /issue licence/i }).nth(1).click();
  await tp.getByRole("dialog").getByRole("button", { name: /issue licence/i }).click();
  await tp.getByText("Answered").waitFor();
  await shot(tp, "76-console-licence-issued", 600);
  await ap.reload();
  await ap.getByText("Answered").waitFor();
  await shot(ap, "77-portal-licence-answered", 600);
  // A learner is turned away from the console.
  await sp.goto(BASE + "/platform");
  await sp.getByText(/for the algojua team/i).waitFor();
  await team.close();
});

await step("portal pages on a phone", async () => {
  const pc = await browser.newContext({ ...devices["Pixel 7"], storageState: await admin.storageState() });
  pc.setDefaultTimeout(10000);
  const pp = await pc.newPage();
  watch(pp, "portal-phone-2");
  for (const [url, name, text] of [["/institution/courses", "80-phone-courses", "Courses"], ["/institution/reports", "82-phone-reports", "Reports"], ["/institution/licence", "83-phone-licence", "Licence and places"], ["/institution/students", "84-phone-students", "Students"], ["/institution/codes", "85-phone-codes", "Enrollment codes"]]) {
    await pp.goto(BASE + url);
    await pp.getByRole("heading", { name: text, exact: true }).first().waitFor();
    await shot(pp, name, 1000);
    if (name === "80-phone-courses") {
      await pp.getByRole("link", { name: "Cell Biology" }).first().click();
      await pp.getByText("Course join code").waitFor();
      await shot(pp, "81-phone-course", 1000);
    }
  }
  await pc.close();
});

fs.writeFileSync(path.join(OUT, "problems.txt"), problems.join("\n") + "\n");
console.log("\nPROBLEMS:\n" + (problems.join("\n") || "none"));
await browser.close();
