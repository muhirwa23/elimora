// Browser test: the whole lecturer-to-student practice path on screen, in one new course of the sample school.
//   1. The school's owner opens a course for the Cell Biology lecturer (as the admin portal does).
//   2. The lecturer pastes their notes with "Get it ready for students" ticked; the lesson, quiz and flashcards are
//      made by themselves. The lecturer approves each one on its own page.
//   3. The lecturer makes a timed mock exam from the notes in the exam builder, marks every question as checked and
//      shares it with the class.
//   4. A new student signs up, confirms their email and joins the course with its code.
//   5. The student opens the notes, takes the quiz, reviews the flashcards and takes the mock exam on screen.
//   6. The lecturer sees the student's mock attempt in the class results and the course's class view; the school's
//      reports count the new lesson, quiz, flashcards and exam questions as time saved, and the admin can change the
//      minutes per task.
// Needs: the sample school seeded (scripts/seed-sample-class.ts), the dev server and the demo model.
//   BASE=http://localhost:3100 OUT=/tmp/class-flow node tests/e2e/class-flow.mjs
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/class-flow";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const SEED_JSON = process.env.SEED_JSON || "/tmp/sample-class.json";
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => execFileSync("psql", [DB, "-tAc", s]).toString().trim();
q("delete from rate_limits");
// Courses and students from earlier runs of this test go first, so the sample school stays as seeded.
const clean = () => {
  q(`delete from spaces where kind = 'class' and name like 'Cell Energy %'`);
  q(`delete from users where email like 'class-flow-%@example.com'`);
};
clean();
const seed = JSON.parse(fs.readFileSync(SEED_JSON, "utf8"));
const PASS = seed.password;
const stamp = Date.now().toString(36);

const results = [];
let failed = 0;
const check = (name, ok, detail = "") => {
  results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failed++;
};
const visible = (loc, ms = 10000) => loc.first().waitFor({ state: "visible", timeout: ms }).then(() => true, () => false);
const shot = (page, name, fullPage = false) => page.screenshot({ path: path.join(OUT, name), fullPage }).catch(() => {});
async function waitUntil(fn, ms, every = 1000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return v;
    await sleep(every);
  }
}
async function mailLink(to, kind = "verify_email") {
  for (let i = 0; i < 60; i++) {
    const link = q(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where lower(to_email)='${to}' and kind='${kind}' order by created_at desc limit 1`);
    if (link) return link.replace(/^https?:\/\/[^/]+/, BASE);
    await sleep(250);
  }
  throw new Error(`no ${kind} mail for ${to}`);
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--disable-gpu"] } : {});
let ipSeq = 10 + Math.floor(Math.random() * 200);
const pageErrors = [];
async function person(label, email) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, extraHTTPHeaders: { "x-forwarded-for": `198.18.0.${ipSeq++ % 250}` } });
  ctx.setDefaultTimeout(20000);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => pageErrors.push(`[${label}] ${e.message}`));
  page.on("response", (r) => r.status() >= 500 && pageErrors.push(`[${label}] ${r.status()} ${r.url()}`));
  if (email) {
    const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email, password: PASS }, headers: { origin: BASE } });
    if (!s.ok()) throw new Error(`sign in ${email}: ${s.status()}`);
  }
  const api = async (method, p, data) => {
    const r = await ctx.request.fetch(BASE + p, { method, data, headers: { origin: BASE }, failOnStatusCode: false, timeout: 90000 });
    const text = await r.text();
    try { return { status: r.status(), body: JSON.parse(text) }; } catch { return { status: r.status(), body: text }; }
  };
  return { ctx, page, api };
}

/** Answers the question on screen: the first option, or a short written answer. */
async function answerHere(page) {
  const opts = page.locator('[aria-label="Answer options"] [role=radio], [aria-label="Answer options"] [role=checkbox], [aria-label="True or false"] [role=radio]');
  if (await opts.count()) return void (await opts.first().click());
  const box = page.getByPlaceholder(/Type the missing word|Write your answer in full sentences/);
  if (await box.count()) await box.first().fill("Glucose is broken down step by step and the energy is stored as ATP in the mitochondria.");
}

const owner = await person("owner", seed.accounts.owner.email);
const lecturerEmail = seed.accounts.lecturers.bio.email;
const lecturerName = seed.accounts.lecturers.bio.name;
const lecturerId = q(`select id from users where email = '${lecturerEmail}'`);
const before = (await owner.api("GET", "/api/institution/time-saved?days=30")).body;

// ------------------------------------------------------------------ 1. a new course for the lecturer
const courseName = `Cell Energy ${stamp}`;
const made = await owner.api("POST", "/api/institution/courses", { name: courseName, courseCode: `BIO ${stamp.slice(-4).toUpperCase()}`, department: "School of Science", level: "Year 1", subject: "Biology", teacherIds: [lecturerId] });
check("the owner opens a course for the lecturer", made.status === 200 && !!made.body.id, JSON.stringify(made.body).slice(0, 160));
const courseId = made.body.id;

// ------------------------------------------------------------------ 2. notes in, practice made, approved
const L = await person("lecturer", lecturerEmail);
await L.page.goto(`${BASE}/app/spaces/${courseId}`);
await L.page.getByRole("button", { name: "Add material" }).first().click();
const dialog = L.page.getByRole("dialog");
await dialog.getByRole("button", { name: /Paste text/ }).click();
const notesTitle = "Week 4: How cells get energy";
await dialog.getByPlaceholder("e.g. Week 3 notes").fill(notesTitle);
await dialog.getByPlaceholder("Paste your notes here").fill(
  [
    "Cellular respiration releases energy from glucose. It happens in three stages: glycolysis, the Krebs cycle and the electron transport chain.",
    "Glycolysis takes place in the cytoplasm and splits one glucose into two pyruvate, making a small amount of ATP.",
    "The Krebs cycle runs in the matrix of the mitochondria and releases carbon dioxide.",
    "The electron transport chain on the inner membrane of the mitochondria makes most of the ATP and needs oxygen as the final electron acceptor.",
    "Without oxygen, cells use fermentation: animal cells make lactic acid, yeast makes ethanol and carbon dioxide.",
  ].join(" ").repeat(3),
);
const tick = dialog.getByRole("checkbox", { name: /Get it ready for students/ });
check('"Get it ready for students" is ticked by default', (await visible(tick)) && (await tick.isChecked()));
await dialog.getByRole("button", { name: "Add", exact: true }).click();
await dialog.waitFor({ state: "hidden", timeout: 30000 }).catch(() => {});
const docId = await waitUntil(() => q(`select id from documents where space_id = '${courseId}' and title = '${notesTitle}' limit 1`), 20000, 500);
check("the notes are added to the course", !!docId);
const docReady = await waitUntil(() => q(`select status from documents where id = '${docId}'`) === "ready", 120000);
check("the notes are read and ready", !!docReady, q(`select status from documents where id = '${docId}'`));
check("the notes are shared with the class", q(`select visibility from documents where id = '${docId}'`) === "published");
const setRows = await waitUntil(() => {
  const r = q(`select coalesce(string_agg(kind || ':' || status, ',' order by kind), '') from study_sets where document_id = '${docId}' and kind in ('whiteboard','quiz','flashcards')`);
  return r === "flashcards:ready,quiz:ready,whiteboard:ready" ? r : null;
}, 240000, 1500);
check("the lesson, quiz and flashcards are made without another click", !!setRows, q(`select coalesce(string_agg(kind || ':' || status, ','), '') from study_sets where document_id = '${docId}'`));
const sets = Object.fromEntries(q(`select kind || '=' || id from study_sets where document_id = '${docId}' and kind in ('whiteboard','quiz','flashcards')`).split("\n").filter(Boolean).map((l) => l.split("=")));

// Ticking "Get it ready" makes them in the lecturer's name, so they count as approved and students see them at once.
// The lecturer can still take one back (Unapprove hides it from students) and approve it again, on its own page.
check("the prepared lesson, quiz and flashcards are approved in the lecturer's name", q(`select bool_and(approved_by = '${lecturerId}')::text from study_sets where id in ('${Object.values(sets).join("','")}')`) === "true");
for (const kind of ["whiteboard", "quiz", "flashcards"]) {
  await L.page.goto(`${BASE}/app/docs/${docId}?set=${sets[kind]}`);
  const name = kind === "whiteboard" ? "lesson" : kind;
  const unapprove = L.page.getByRole("button", { name: "Unapprove", exact: true });
  const shown = await visible(unapprove, 20000);
  if (shown) await unapprove.click();
  const approve = L.page.getByRole("button", { name: "Approve", exact: true });
  const withdrawn = (await visible(approve, 10000)) && q(`select (approved_at is null)::text from study_sets where id = '${sets[kind]}'`) === "true";
  if (withdrawn) await approve.click();
  const again = (await visible(unapprove, 10000)) && q(`select (approved_at is not null)::text from study_sets where id = '${sets[kind]}'`) === "true";
  check(`the lecturer can take back the ${name} and approve it again on its page`, shown && withdrawn && again);
  if (kind === "quiz") await shot(L.page, "01-lecturer-quiz-approved.png");
}

// ------------------------------------------------------------------ 3. a timed mock exam from the notes
await L.page.goto(`${BASE}/app/spaces/${courseId}`);
await L.page.getByRole("button", { name: "New exam" }).first().click();
const builder = L.page.getByRole("dialog");
const examTitle = `Mock: cell energy ${stamp}`;
await builder.getByPlaceholder("e.g. Term 2 mock, Biology").fill(examTitle);
await builder.getByText(notesTitle, { exact: false }).first().click();
await builder.locator('input[type="number"]').first().fill("6");
await builder.getByPlaceholder("No limit").fill("20");
await builder.getByRole("switch", { name: /Mock exam/ }).click();
check("the builder offers the integrity watch, strict for a mock", await visible(builder.getByText("Integrity watch")) && /Full screen where the device allows it/.test(await builder.innerText()));
await shot(L.page, "02-exam-builder.png");
await builder.getByRole("button", { name: "Make the exam" }).click();
await L.page.waitForURL(/\/app\/exams\//, { timeout: 30000 }).catch(() => {});
const examId = L.page.url().includes("/app/exams/") ? L.page.url().split("/app/exams/")[1].split(/[?#/]/)[0] : q(`select id from exams where title = '${examTitle}' limit 1`);
check("the exam is started from the notes", !!examId);
const examReady = await waitUntil(() => q(`select status from exams where id = '${examId}'`) === "ready", 240000, 1500);
check("the exam questions are written", !!examReady, q(`select status from exams where id = '${examId}'`));
const settings = JSON.parse(q(`select settings::text from exams where id = '${examId}'`) || "{}");
check("it is a timed mock with the tutor off and strict integrity", settings.mock === true && settings.timeLimitMinutes === 20 && settings.helpLevel === "off" && settings.integrity === "strict", JSON.stringify(settings));
await L.page.reload();
const markAll = L.page.getByRole("button", { name: "Mark all as checked" });
const share = L.page.getByRole("button", { name: "Share with the class" });
check("unchecked questions ask to be checked before sharing", (await visible(markAll, 30000)) && (await visible(share)) && (await share.isDisabled()));
await markAll.click();
await L.page.getByRole("dialog").getByRole("button", { name: "Yes, all checked" }).click();
check("after checking, the exam can be shared", !!(await waitUntil(() => share.isEnabled().catch(() => false), 15000, 300)));
await share.click();
const shared = await visible(L.page.getByText("Shared with the class"), 15000);
check("the lecturer shares the mock with the class", shared && q(`select published::text from exams where id = '${examId}'`) === "true");
await shot(L.page, "03-lecturer-exam-shared.png");
const examQuestions = Number(q(`select jsonb_array_length(questions) from exams where id = '${examId}'`));

// ------------------------------------------------------------------ 4. a new student joins with the course code
const joinCode = (await L.api("GET", `/api/spaces/${courseId}`)).body.space?.joinCode;
check("the course has a join code for the lecturer to hand out", /^[A-Z0-9]{6,}$/.test(joinCode ?? ""), joinCode);
const S = await person("student");
const studentEmail = `class-flow-${stamp}@example.com`;
const studentName = "Aline Mukamana";
await S.page.goto(`${BASE}/signup`);
await S.page.getByLabel("Your name").fill(studentName);
await S.page.getByLabel("Email").fill(studentEmail);
await S.page.getByLabel("Password", { exact: false }).first().fill(`Start-${stamp}-ok`);
await S.page.getByRole("button", { name: /create my account/i }).click();
await S.page.waitForURL(/check-email/);
await S.page.goto(await mailLink(studentEmail));
await S.page.getByTestId("welcome").waitFor({ timeout: 20000 });
await S.page.getByTestId("welcome-has-code").click();
await S.page.getByLabel("Enrollment code").fill(joinCode.toLowerCase());
await S.page.getByTestId("welcome-code-ok").waitFor({ timeout: 10000 });
check("the code shows the course it joins", (await S.page.getByTestId("welcome-code-ok").innerText()).includes(courseName));
await S.page.getByRole("button", { name: /^Join/ }).click();
await S.page.getByTestId("welcome-joined").waitFor({ timeout: 20000 });
const studentId = q(`select id from users where email = '${studentEmail}'`);
check("the student is in the course", q(`select count(*) from space_members where space_id = '${courseId}' and user_id = '${studentId}' and role = 'student'`) === "1");

// ------------------------------------------------------------------ 5. the student practises
await S.page.goto(`${BASE}/app/spaces/${courseId}`);
check("the student sees the notes and the mock exam", await visible(S.page.getByText(notesTitle), 20000) && await visible(S.page.getByText(examTitle)));
await shot(S.page, "04-student-course.png");

// Quiz
await S.page.goto(`${BASE}/app/docs/${docId}?set=${sets.quiz}`);
await S.page.getByRole("button", { name: "Check" }).first().waitFor({ timeout: 30000 });
const quizLength = Number(q(`select jsonb_array_length(coalesce(content->'questions', content)) from study_sets where id = '${sets.quiz}'`)) || 10;
for (let i = 0; i < quizLength + 2; i++) {
  if (await S.page.getByRole("button", { name: /See my results|Marking…/ }).isVisible().catch(() => false)) break;
  await answerHere(S.page);
  const checkBtn = S.page.getByRole("button", { name: "Check", exact: true });
  if (await checkBtn.isEnabled().catch(() => false)) await checkBtn.click();
  const results = S.page.getByRole("button", { name: "See my results" });
  if (await visible(results, 1500)) break;
  const next = S.page.getByRole("button", { name: /^Next/ });
  if (await visible(next, 3000)) await next.click();
  else {
    const finish = S.page.getByRole("button", { name: "Finish" });
    if (await finish.isVisible().catch(() => false)) break;
  }
}
const seeResults = S.page.getByRole("button", { name: /See my results|Finish/ }).first();
if (await visible(seeResults, 5000)) await seeResults.click();
const quizDone = await waitUntil(() => Number(q(`select count(*) from attempts where set_id = '${sets.quiz}' and user_id = '${studentId}'`)) > 0, 30000).catch(() => false);
check("the student finishes the quiz and it is saved", !!quizDone);
await shot(S.page, "05-student-quiz-result.png");

// Flashcards
await S.page.goto(`${BASE}/app/docs/${docId}?set=${sets.flashcards}`);
const startCards = S.page.getByRole("button", { name: "Start studying" });
check("the flashcards open for the student", await visible(startCards, 30000));
await startCards.click();
const cards = Number(q(`select jsonb_array_length(coalesce(content->'cards', content)) from study_sets where id = '${sets.flashcards}'`)) || 8;
for (let i = 0; i < Math.min(cards, 6); i++) {
  await S.page.keyboard.press("Space");
  await sleep(350);
  await S.page.keyboard.press("3");
  await sleep(450);
}
const reviewed = await waitUntil(() => Number(q(`select count(*) from card_reviews where user_id = '${studentId}'`)) >= Math.min(cards, 6), 15000).catch(() => false);
check("the student's flashcard ratings are saved for spaced review", !!reviewed, q(`select count(*) from card_reviews where user_id = '${studentId}'`));
await shot(S.page, "06-student-flashcards.png");

// Mock exam on screen
await S.page.goto(`${BASE}/app/exams/${examId}`);
check("the student is told before starting what the exam notes", await visible(S.page.getByTestId("integrity-before-start"), 20000));
await S.page.getByRole("button", { name: /Start exam/ }).click();
await S.page.waitForURL(/\/app\/attempts\//, { timeout: 30000 });
const attemptId = S.page.url().split("/attempts/")[1].split(/[?#]/)[0];
if (await visible(S.page.getByTestId("fullscreen-ask"), 5000)) await S.page.getByTestId("fullscreen-ask").getByRole("button", { name: "Go full screen" }).click();
check("the mock shows a countdown", await visible(S.page.getByLabel(/^Time left/), 10000));
for (let i = 0; i < examQuestions; i++) {
  await answerHere(S.page);
  await sleep(300);
  const next = S.page.getByRole("button", { name: /^Next/ });
  if (i < examQuestions - 1 && (await next.isVisible().catch(() => false))) await next.click();
}
await shot(S.page, "07-student-mock.png");
await S.page.locator("footer").getByRole("button", { name: "Hand in", exact: true }).click();
await S.page.getByRole("dialog").getByRole("button", { name: /Hand in/ }).last().click();
const submitted = await waitUntil(() => q(`select (submitted_at is not null)::text from attempts where id = '${attemptId}'`) === "true", 30000);
check("the student hands in the mock", !!submitted);
check("every question was answered", Number(q(`select (select count(*) from jsonb_object_keys(coalesce(a.answers, '{}'::jsonb))) from attempts a where a.id = '${attemptId}'`)) === examQuestions, q(`select answers::text from attempts where id = '${attemptId}'`).slice(0, 200));
await S.page.waitForTimeout(2500);
await shot(S.page, "08-student-after-mock.png");
const studentBody = await S.page.locator("body").innerText();
check("a mock holds the per-question answers until the time is up (no answer key on screen yet)", !/Correct answer/i.test(studentBody) || /after the time|when the time/i.test(studentBody));

// ------------------------------------------------------------------ 6. the lecturer sees it; time saved counts it
await L.page.goto(`${BASE}/app/exams/${examId}`);
check("the lecturer sees the student's attempt in the class results", await visible(L.page.getByText(studentName), 30000));
await shot(L.page, "09-lecturer-class-results.png", true);
await L.page.goto(`${BASE}/app/spaces/${courseId}/teach`);
check("the course's class view lists the new student", await visible(L.page.getByText(studentName), 30000));
await shot(L.page, "10-lecturer-class-view.png", true);
const dash = await L.api("GET", `/api/spaces/${courseId}/dashboard`);
check("the class view's data counts the student", dash.status === 200 && JSON.stringify(dash.body.students ?? []).includes(studentName), String(dash.status));

const after = (await owner.api("GET", "/api/institution/time-saved?days=30")).body;
const d = (k) => (after.totals?.[k] ?? 0) - (before.totals?.[k] ?? 0);
check("time saved counts the new lesson", d("lesson") >= 1, `+${d("lesson")}`);
check("…the new quiz questions and flashcards", d("quizQuestion") >= 1 && d("flashcard") >= 1, `+${d("quizQuestion")} quiz, +${d("flashcard")} cards`);
check("…and the mock's questions", d("examQuestion") >= examQuestions, `+${d("examQuestion")} of ${examQuestions}`);
check("…credited to the lecturer", (after.lecturers ?? []).some((r) => JSON.stringify(r).includes(lecturerName)));

const admin = await person("admin", seed.accounts.admin.email);
await admin.page.goto(`${BASE}/institution/reports`);
const card = admin.page.getByTestId("time-saved");
check("the reports page shows the time-saved estimate", await visible(card, 30000) && await visible(admin.page.getByTestId("time-saved-total")));
check("…with the lecturer in its table", await visible(card.getByText(lecturerName)));
const totalBefore = await admin.page.getByTestId("time-saved-total").innerText();
await shot(admin.page, "11-admin-time-saved.png", true);
await card.getByRole("button", { name: "Change the minutes" }).click();
await card.getByLabel("Minutes for a lesson").fill("90");
await card.getByRole("button", { name: "Save minutes" }).click();
const changed = await waitUntil(async () => (await admin.page.getByTestId("time-saved-total").innerText()) !== totalBefore, 15000, 500);
check("the admin changes the minutes for a lesson and the estimate follows", !!changed, `${totalBefore} → ${await admin.page.getByTestId("time-saved-total").innerText()}`);
const stored = JSON.parse(q(`select coalesce(settings->'timeSavedMinutes', 'null')::text from institutions where id = '${seed.institution.id}'`) || "null");
check("the school's own minutes are saved", Number(stored?.lesson) === 90, JSON.stringify(stored));
await card.getByRole("button", { name: "Change the minutes" }).click();
const reset = card.getByRole("button", { name: /Use Algojua's starting figures/ });
if (await visible(reset, 5000)) await reset.click();
const back = await waitUntil(() => q(`select (settings ? 'timeSavedMinutes')::text from institutions where id = '${seed.institution.id}'`) === "false", 10000, 500);
check("…and can go back to the starting figures", !!back);
const lecTry = await L.api("PATCH", "/api/institution/time-saved", { minutes: null });
check("a lecturer can't change the school's minutes", lecTry.status === 403, String(lecTry.status));

await browser.close();
if (!process.env.KEEP) clean();
check("no page errors or server errors anywhere", pageErrors.length === 0, pageErrors.slice(0, 4).join(" | "));
fs.writeFileSync(path.join(OUT, "results.txt"), results.join("\n"));
console.log(`\n${results.length - failed} passed, ${failed} failed. Screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
