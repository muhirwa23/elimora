// Browser test: the Phase 0 screens. The public privacy notice, a student's own data (download and delete), how much
// the tutor may help during a test (course default, exam banner, the tutor refusing while a test is open, class
// attempts), the team console's AI usage and answer-check pages, and the institution's activity log recording a look
// at students' work. Phone (390x844) and laptop (1280x800).
//   PW_MODULE=.../playwright-core/index.mjs CHROMIUM_PATH=/tmp/chromium BASE=http://localhost:3100 \
//   DATABASE_URL=postgres://elimora:elimora@localhost/elimora node tests/e2e/phase0.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/phase0";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const stamp = Date.now().toString(36);
const PASS = `Phase0-${stamp}-ok`;
fs.mkdirSync(OUT, { recursive: true });
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const problems = [];
const check = (name, ok, detail = "") => {
  const line = `${ok ? "✓" : "✗"} ${name}${detail ? ` (${detail})` : ""}`;
  results.push(line);
  console.log(line);
  if (!ok) problems.push(name);
};
const q = (s) => execSync(`psql "${DB}" -tAc "${s.replace(/"/g, '\\"')}"`).toString().trim();
const shot = (page, name, fullPage = false) => page.screenshot({ path: path.join(OUT, name), fullPage }).catch(() => {});
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
async function mailLink(to) {
  for (let i = 0; i < 40; i++) {
    const link = q(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where lower(to_email)=lower('${to}') and kind='verify_email' order by created_at desc limit 1`);
    if (link) return link.replace(/^https?:\/\/[^/]+/, BASE);
    await sleep(250);
  }
  throw new Error(`no verify_email mail for ${to}`);
}

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const LAPTOP = { viewport: { width: 1280, height: 800 } };
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
let ipSeq = 10 + Math.floor(Math.random() * 150);
const nextIp = () => `203.0.113.${ipSeq++}`;

/** A browser context, optionally with a verified, signed-in account (registered through the API). */
async function person({ phone = false, register = null } = {}) {
  const ctx = await browser.newContext({ ...(phone ? PHONE : LAPTOP), acceptDownloads: true, extraHTTPHeaders: { "x-forwarded-for": nextIp() } });
  ctx.setDefaultTimeout(15000);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/i.test(m.text()) && errors.push(m.text()));
  const post = (p, data) => ctx.request.post(BASE + p, { data, headers: { origin: BASE } });
  let em = null;
  if (register) {
    em = register.email ?? `p0-${register.tag ?? register.mode}-${stamp}@example.com`;
    const r = await post("/api/register", { name: "Phase Person", password: PASS, ...register, email: em, tag: undefined });
    if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
    await ctx.request.get(await mailLink(em), { maxRedirects: 0 });
    const s = await post("/api/auth/sign-in/email", { email: em, password: PASS });
    if (!s.ok()) throw new Error(`sign in ${s.status()} ${await s.text()}`);
  }
  return { ctx, page, errors, em, post };
}
const fits = (page) => page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1);
const visible = (loc, ms = 10000) => loc.first().waitFor({ state: "visible", timeout: ms }).then(() => true, () => false);

async function step(name, fn) {
  try {
    await fn();
  } catch (e) {
    check(`${name}: finished without an exception`, false, String(e.message || e).split("\n")[0].slice(0, 300));
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 1. The privacy notice, signed out, phone and laptop.
await step("privacy", async () => {
  for (const [label, phone] of [["phone", true], ["laptop", false]]) {
    const { ctx, page, errors } = await person({ phone });
    const res = await page.goto(`${BASE}/privacy`);
    check(`${label}: /privacy answers 200 signed out`, res?.status() === 200, String(res?.status()));
    check(`${label}: the draft notice is visible`, await visible(page.getByText("Draft for review by a lawyer")));
    const text = await page.locator("body").innerText();
    check(`${label}: the notice names DeepSeek and Google`, /DeepSeek/.test(text) && /Google/.test(text));
    check(`${label}: /privacy has no sideways scroll`, await fits(page), String(await page.evaluate(() => `${document.scrollingElement.scrollWidth} > ${innerWidth}`)));
    await shot(page, `01-${label}-privacy.png`, true);

    await page.goto(`${BASE}/`);
    const landingLink = page.locator('footer a[href="/privacy"]').first();
    check(`${label}: the landing page footer has a Privacy link`, await visible(landingLink));
    await landingLink.scrollIntoViewIfNeeded();
    await landingLink.click();
    await page.waitForURL((u) => u.pathname === "/privacy", { timeout: 10000 }).catch(() => {});
    check(`${label}: the landing footer link opens /privacy`, new URL(page.url()).pathname === "/privacy", page.url());

    await page.goto(`${BASE}/login`);
    const loginLink = page.locator('a[href="/privacy"]').first();
    check(`${label}: /login has a Privacy link`, await visible(loginLink));
    await loginLink.scrollIntoViewIfNeeded();
    await shot(page, `02-${label}-login-footer.png`);
    await loginLink.click();
    await page.waitForURL((u) => u.pathname === "/privacy", { timeout: 10000 }).catch(() => {});
    check(`${label}: the /login Privacy link opens /privacy`, new URL(page.url()).pathname === "/privacy", page.url());
    check(`${label}: no page errors on the privacy screens`, errors.length === 0, errors.slice(0, 2).join(" | "));
    await ctx.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// 2. A throwaway student downloads their data and deletes their account (phone).
await step("student data", async () => {
  const s = await person({ phone: true, register: { mode: "personal", tag: "throwaway", name: "Throwaway Student" } });
  const { page, errors, em } = s;
  await page.goto(`${BASE}/app/settings`);
  check("settings shows a Data and privacy card", await visible(page.getByText("Data and privacy", { exact: true }), 20000));
  check("it says the lecturer can read the questions asked in their course", await visible(page.getByText("The lecturer of a course can read the questions you ask the tutor in that course.")));
  const notice = page.getByRole("link", { name: "Read the full privacy notice" });
  check("it links to the privacy notice", (await visible(notice)) && (await notice.getAttribute("href")) === "/privacy");
  check("phone: settings has no sideways scroll", await fits(page));
  await page.getByRole("button", { name: "Download my data" }).scrollIntoViewIfNeeded();
  await shot(page, "03-phone-settings-privacy.png", true);

  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 20000 }), page.getByRole("button", { name: "Download my data" }).click()]);
  const file = path.join(OUT, `my-data-${stamp}.json`);
  await download.saveAs(file);
  const raw = fs.readFileSync(file, "utf8");
  let data = null;
  try { data = JSON.parse(raw); } catch { /* checked below */ }
  check("Download my data saves a JSON file", !!data && /\.json$/.test(download.suggestedFilename()), download.suggestedFilename());
  check("the file has a profile with the student's email", String(data?.profile?.email ?? "").toLowerCase() === em.toLowerCase(), JSON.stringify(Object.keys(data ?? {})).slice(0, 200));
  const badKeys = [];
  const walk = (v, at) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (/password|token$/i.test(k)) badKeys.push(`${at}.${k}`); walk(x, `${at}.${k}`); }
  };
  walk(data, "$");
  check('the file has no "password" or "token" keys', badKeys.length === 0, badKeys.slice(0, 5).join(", "));
  check("the file does not contain the password itself", !raw.includes(PASS));
  check("no error shows after the download", (await page.getByRole("alert").count()) === 0 || !(await page.getByText(/download didn't work|sign in again/i).count()));

  await page.getByRole("button", { name: "Delete my account" }).click();
  const dialog = page.getByRole("dialog");
  check("Delete my account opens a dialog", await visible(dialog.getByText("Delete your account?")));
  const del = dialog.getByRole("button", { name: "Delete my account for good" });
  check("the delete button is off before the email is typed", await del.isDisabled());
  const box = dialog.getByRole("textbox");
  await box.fill(`not-${em}`);
  check("the delete button stays off with a wrong email", await del.isDisabled());
  await box.press("Enter");
  await sleep(800);
  check("a wrong email (Enter pressed) deletes nothing", q(`select count(*) from users where lower(email)=lower('${em}')`) === "1");
  // The server refuses a wrong email too, whatever the browser does.
  const wrong = await s.post("/api/me/account/delete", { confirm: `not-${em}` });
  check("the server refuses a wrong email", wrong.status() === 400, `${wrong.status()} ${(await wrong.text()).slice(0, 120)}`);
  check("phone: the delete dialog fits the screen", await fits(page));
  await shot(page, "04-phone-delete-wrong.png");
  await box.fill(em.toUpperCase());
  check("the delete button turns on once the email is typed (any case)", await del.isEnabled());
  await shot(page, "05-phone-delete-ready.png");
  await del.click();
  await page.waitForURL((u) => u.pathname === "/", { timeout: 20000 }).catch(() => {});
  check("deleting goes back to the home page", new URL(page.url()).pathname === "/", page.url());
  check("the account is gone from the database", q(`select count(*) from users where lower(email)=lower('${em}')`) === "0");
  const again = await s.post("/api/auth/sign-in/email", { email: em, password: PASS });
  check("signing in with the deleted account fails", !again.ok(), String(again.status()));
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(em);
  await page.locator('input[type="password"]').fill(PASS);
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await sleep(2500);
  check("the sign-in screen refuses the deleted account", new URL(page.url()).pathname === "/login" && (await page.getByRole("alert").count()) > 0, page.url());
  await shot(page, "06-phone-login-after-delete.png");
  check("phone: no page errors on settings", errors.filter((e) => !/401|Unauthorized/i.test(e)).length === 0, errors.slice(0, 2).join(" | "));
  await s.ctx.close();
});

// ---------------------------------------------------------------------------------------------------------------
// 3. Help levels during a test.
let lecturer = null;
let spaceId = null;
let courseName = `Phase0 Biology ${stamp}`;
let examId = null;
const studentName = `Keza Tester ${stamp}`;
await step("help levels", async () => {
  lecturer = await person({ register: { mode: "institution", tag: "lecturer", name: `Ama Lecturer ${stamp}`, institutionName: `Phase0 University ${stamp}`, kind: "university" } });
  const space = await (await lecturer.post("/api/spaces", { name: courseName })).json();
  spaceId = space.id;
  const code = (await (await lecturer.ctx.request.get(`${BASE}/api/spaces/${spaceId}`)).json()).space.joinCode;
  const { page } = lecturer;
  await page.goto(`${BASE}/app/spaces/${spaceId}`);
  await page.getByRole("button", { name: "Settings" }).click();
  const group = page.getByRole("radiogroup", { name: "Tutor during tests (course default)" });
  check('course settings show the "Tutor during tests (course default)" picker', await visible(group));
  await group.getByRole("radio", { name: /^Off/ }).click();
  check("picking Off marks it chosen", (await group.getByRole("radio", { name: /^Off/ }).getAttribute("aria-checked")) === "true");
  await shot(page, "07-laptop-course-settings.png");
  await page.getByRole("dialog", { name: "Space settings" }).getByRole("button", { name: "Save", exact: true }).click();
  let saved = "";
  for (let i = 0; i < 20 && saved !== "off"; i++) { await sleep(250); saved = q(`select settings->>'helpLevel' from spaces where id='${spaceId}'`); }
  check("the course default saves", saved === "off", saved);
  await page.reload();
  await page.getByRole("button", { name: "Settings" }).click();
  check("and shows as Off when settings open again", (await page.getByRole("radiogroup", { name: "Tutor during tests (course default)" }).getByRole("radio", { name: /^Off/ }).getAttribute("aria-checked")) === "true");
  await page.keyboard.press("Escape");

  // A published, timed exam with the tutor off: one multiple choice and one written question.
  const lecturerId = q(`select id from users where lower(email)=lower('${lecturer.em}')`);
  const questions = JSON.stringify([
    { type: "mcq", prompt: "Which part of the cell makes energy?", options: ["Mitochondria", "Nucleus", "Cell wall", "Ribosome"], answer: 0, explanation: "Mitochondria release energy.", concept: "Cells", pages: [], difficulty: "easy" },
    { type: "free", prompt: "Explain why plants need sunlight.", modelAnswer: "Plants use light energy for photosynthesis to make glucose from carbon dioxide and water.", keyPoints: ["photosynthesis", "light energy makes glucose"], marks: 4, explanation: "Photosynthesis needs light.", concept: "Plants", pages: [], difficulty: "medium" },
  ]).replace(/'/g, "''");
  examId = q(`insert into exams (space_id, title, settings, status, questions, published, created_by) values ('${spaceId}', 'Phase0 cell test', '{"timeLimitMinutes":10,"helpLevel":"off"}'::jsonb, 'ready', '${questions}'::jsonb, true, '${lecturerId}') returning id`).split("\n")[0];
  check("a published exam is made in the database", UUID_RE.test(examId), examId);

  const st = await person({ phone: true, register: { mode: "personal", tag: "examstudent", name: studentName } });
  const joined = await st.post("/api/spaces/join", { code });
  check("the student joins the course with its code", joined.ok(), String(joined.status()));
  const sp = st.page;
  await sp.goto(`${BASE}/app/exams/${examId}`);
  check("the student sees the help badge on the exam", await visible(sp.getByText("Tutor: off during this test"), 20000));
  check("phone: the exam page has no sideways scroll", await fits(sp));
  await shot(sp, "08-phone-exam.png", true);
  await sp.getByRole("button", { name: "Start exam" }).click();
  await sp.waitForURL(/\/app\/attempts\//, { timeout: 20000 });
  const attemptId = sp.url().split("/app/attempts/")[1]?.split(/[?#]/)[0];
  check('the attempt page shows the banner "Tutor: off during this test"', await visible(sp.getByRole("note").filter({ hasText: "Tutor: off during this test" }), 20000));
  check("and a timer", await visible(sp.getByRole("timer")), (await sp.getByRole("timer").first().innerText().catch(() => "")).trim());
  check("phone: the attempt page has no sideways scroll", await fits(sp));
  await shot(sp, "09-phone-attempt.png");

  // The tutor refuses while the test is open.
  const chat = await st.post("/api/chats", { spaceId });
  const chatBody = await chat.json().catch(() => ({}));
  check("making a chat during the test still works", chat.ok() && !!chatBody.chat?.id, `${chat.status()}`);
  if (chatBody.chat?.id) {
    const msg = await st.post(`/api/chats/${chatBody.chat.id}/messages`, { content: "What is the answer to question 1?" });
    const body = await msg.json().catch(async () => ({ error: await msg.text() }));
    check("asking the tutor during the test is refused with 403", msg.status() === 403, String(msg.status()));
    check("with the tutor-off message", body.error === "The tutor is switched off while your test is open. You can ask again after you hand it in.", String(body.error).slice(0, 160));
  }

  // Answer and hand in.
  await sp.getByRole("radio", { name: /Mitochondria/ }).click();
  await sp.getByRole("button", { name: /^Next/ }).click();
  await sp.getByPlaceholder("Write your answer in full sentences.").fill("Plants use light energy for photosynthesis, which makes glucose from carbon dioxide and water.");
  await sleep(600);
  await sp.getByRole("button", { name: "Hand in", exact: true }).last().click();
  await sp.getByRole("dialog").getByRole("button", { name: "Hand in now" }).click();
  const consent = q(`select (not needs_guardian_consent or guardian_consent_at is not null) from users where lower(email)=lower('${st.em}')`) === "t";
  const resultShown = await visible(sp.getByRole("img", { name: /^Score \d+ percent/ }), 45000);
  const resultText = await sp.locator("body").innerText();
  if (consent) {
    check("after handing in, the result appears", resultShown, `attempt ${attemptId}`);
    check('the written answer is not held as "Waiting for your teacher" (student has consent)', !/Waiting for your teacher to mark this answer/.test(resultText));
  } else {
    check('without consent the written answer reads "Waiting for your teacher to mark this answer"', /Waiting for your teacher to mark this answer/.test(resultText));
  }
  check("the attempt is handed in in the database", q(`select submitted_at is not null from attempts where id='${attemptId}'`) === "t");
  await shot(sp, "10-phone-result.png", true);
  const after = await st.post(`/api/chats/${chatBody.chat?.id}/messages`, { content: "hi" }).catch(() => null);
  check("after handing in, the tutor no longer says it is off for the test", !!after && after.status() !== 403, String(after?.status()));
  check("phone: no page errors for the student", st.errors.length === 0, st.errors.slice(0, 2).join(" | "));
  await st.ctx.close();

  // The lecturer sees the class attempts.
  await page.goto(`${BASE}/app/exams/${examId}`);
  const list = page.locator("section", { has: page.locator("#class-attempts-heading") });
  check("the lecturer's exam page lists the class attempts", await visible(page.locator("#class-attempts-heading"), 20000));
  check("with the student in it", await visible(list.getByText(studentName)));
  await shot(page, "11-laptop-class-attempts.png", true);
});

// ---------------------------------------------------------------------------------------------------------------
// 4. The team console (laptop).
await step("platform console", async () => {
  const admin = await person({ register: { mode: "personal", tag: "teamadmin", name: "Team Admin" } });
  q(`update users set platform_role = 'platform_admin' where lower(email) = lower('${admin.em}')`);
  const { page, errors } = admin;
  await page.goto(`${BASE}/platform/ai-usage`);
  check("/platform/ai-usage shows its heading", await visible(page.getByRole("heading", { name: "AI usage" }), 20000));
  await page.waitForFunction(() => !document.querySelector("main .animate-spin") || document.body.innerText.includes("No AI requests"), null, { timeout: 15000 }).catch(() => {});
  await sleep(1500);
  const usage = await page.locator("body").innerText();
  check("AI usage shows an empty state or numbers", /No AI requests in this period/.test(usage) || /Requests\s+[\d,]+/i.test(usage), usage.replace(/\s+/g, " ").slice(0, 160));
  check("AI usage shows no error", !/Couldn't load AI usage|Something went wrong/.test(usage));
  const nav = page.locator("header");
  check("the console nav links to AI usage", (await nav.locator('a[href="/platform/ai-usage"]').count()) > 0);
  check("the console nav links to the answer check", (await nav.locator('a[href="/platform/evals"]').count()) > 0);
  await shot(page, "12-laptop-ai-usage.png", true);

  const before = Number(q("select count(*) from eval_runs"));
  await page.goto(`${BASE}/platform/evals`);
  check("/platform/evals shows the warning before a run", await visible(page.getByTestId("eval-warning"), 20000), (await page.getByTestId("eval-warning").innerText().catch(() => "")).trim());
  await sleep(5000);
  const afterCount = Number(q("select count(*) from eval_runs"));
  check("opening /platform/evals does not start a run by itself", afterCount === before, `${before} -> ${afterCount}`);
  check("the answer check shows no error", !/Something went wrong/.test(await page.locator("body").innerText()));
  await shot(page, "13-laptop-evals.png", true);
  check("laptop: no page errors in the console", errors.length === 0, errors.slice(0, 2).join(" | "));
  await admin.ctx.close();

  const normal = await person({ register: { mode: "personal", tag: "normal", name: "Normal User" } });
  const res = await normal.page.goto(`${BASE}/platform/evals`);
  const api = await normal.ctx.request.get(`${BASE}/api/platform/evals`);
  check("a normal user gets 404 from the answer-check API", api.status() === 404, String(api.status()));
  const blocked = await visible(normal.page.getByText("This page is for the Algojua team"), 15000);
  check("a normal user sees the team-only page, not the answer check", blocked && (await normal.page.getByTestId("eval-warning").count()) === 0, `page HTTP ${res?.status()}`);
  // The console pages are client-rendered and gated by their APIs (all 404 for outsiders); the page shell itself is
  // public and shows only the team-only card, the same as every other /platform page.
  await shot(normal.page, "14-laptop-evals-normal-user.png");
  await normal.ctx.close();
});

// ---------------------------------------------------------------------------------------------------------------
// 5. The institution's activity log records the lecturer's look at the class dashboard.
await step("activity log", async () => {
  if (!lecturer || !spaceId) throw new Error("no lecturer or course from step 3");
  const { page } = lecturer;
  await page.goto(`${BASE}/app/spaces/${spaceId}/teach`);
  await page.waitForLoadState("networkidle").catch(() => {});
  await sleep(1500);
  await shot(page, "15-laptop-class-dashboard.png");
  check("opening the class dashboard writes a student.view line", Number(q(`select count(*) from audit_log l join users u on u.id = l.user_id where lower(u.email)=lower('${lecturer.em}') and l.action='student.view' and l.detail->>'spaceId'='${spaceId}' and l.detail->>'what'='course questions'`)) >= 1);
  await page.goto(`${BASE}/institution/activity`);
  const line = page.locator("li").filter({ hasText: /viewed the class list and students' questions/ }).first();
  check('the activity log shows a "viewed" line', await visible(line, 20000));
  const text = (await line.innerText().catch(() => "")).replace(/\s+/g, " ");
  check("it reads as a sentence with who and which course", text.includes(`Ama Lecturer ${stamp}`) && text.includes(`in ${courseName}`), text.slice(0, 200));
  const all = await page.locator("main").innerText().catch(() => "");
  check("the activity log shows no raw ids", !UUID_RE.test(all) && !/student\.view|spaceId|studentId/.test(all), (all.match(UUID_RE) || all.match(/student\.view|spaceId|studentId/) || [""])[0]);
  await shot(page, "16-laptop-activity.png", true);
  check("laptop: no page errors for the lecturer", lecturer.errors.length === 0, lecturer.errors.slice(0, 2).join(" | "));
  await lecturer.ctx.close();
});

await browser.close();
console.log("\n" + results.join("\n"));
console.log(problems.length ? `\n${problems.length} FAILED of ${results.length}` : `\nall ${results.length} passed`);
process.exit(problems.length ? 1 : 0);
