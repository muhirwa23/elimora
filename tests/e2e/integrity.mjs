// Exam integrity watch, end to end with the seeded sample class (scripts/seed-sample-class.ts):
// the lecturer picks what an exam notes; a student is told before starting and during the exam; leaving the page,
// copying and pasting are noted (strict: copy and paste blocked, full screen asked for); the lecturer sees totals and
// a timeline; another student can't write notes into someone else's attempt; nothing typed or pasted is stored.
// Run against the dev server with the demo model: node tests/e2e/integrity.mjs (RESEED=1 makes a fresh sample class).
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/integrity";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
fs.mkdirSync(OUT, { recursive: true });
const q = (s) => execSync(`psql "${DB}" -tAc "${s.replace(/"/g, '\\"')}"`).toString().trim();
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
const seedFile = "/tmp/sample-class.json";
let seed = fs.existsSync(seedFile) ? JSON.parse(fs.readFileSync(seedFile, "utf8")) : null;
if (process.env.RESEED || !seed || q(`select count(*) from institutions where id = '${seed.institution.id}'`) !== "1") {
  execSync(`npx tsx scripts/seed-sample-class.ts`, { stdio: "inherit", env: { ...process.env, BASE } });
  seed = JSON.parse(fs.readFileSync(seedFile, "utf8"));
}
const PASS = seed.password;
const C = seed.courses;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
let ipSeq = 30 + Math.floor(Math.random() * 100);
let pass = 0, fail = 0;
const check = (what, ok, detail = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "PASS" : "FAIL"} ${what}${ok || !detail ? "" : ` (${detail})`}`); };
const visible = (loc, ms = 10000) => loc.waitFor({ state: "visible", timeout: ms }).then(() => true, () => false);

async function signedIn(email) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, extraHTTPHeaders: { "x-forwarded-for": `203.0.113.${ipSeq++ % 250}` } });
  ctx.setDefaultTimeout(45000);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email, password: PASS }, headers: { origin: BASE } });
  if (!s.ok()) throw new Error(`sign in ${email}: ${s.status()}`);
  const api = async (method, p, data) => {
    const r = await ctx.request.fetch(BASE + p, { method, data, headers: { origin: BASE }, failOnStatusCode: false, timeout: 90000 });
    const text = await r.text();
    let body = text;
    try { body = JSON.parse(text); } catch { /* text */ }
    return { status: r.status(), body };
  };
  return { ctx, page, errors, api };
}

const examId = C.bio.week2;
const students = seed.accounts.students.filter((s) => s.seats.some((x) => x.course === "bio") && !s.minor);
const lecturer = await signedIn(seed.accounts.lecturers.bio.email);

/** A student takes the exam on screen: leaves the page for 3 s, copies question text, pastes into a written answer, hands in. */
async function takeExam(student, label) {
  const S = await signedIn(student.email);
  // Start fresh: an earlier open attempt of this student on this exam is handed in first.
  q(`update attempts set submitted_at = now() where exam_id = '${examId}' and user_id = (select id from users where email = '${student.email}') and submitted_at is null`);
  await S.page.goto(`${BASE}/app/exams/${examId}`);
  const before = await visible(S.page.getByTestId("integrity-before-start"));
  const beforeText = before ? await S.page.getByTestId("integrity-before-start").innerText() : "";
  await S.page.getByRole("button", { name: /Start exam|Take it again|Continue the exam/ }).click();
  await S.page.waitForURL(/\/app\/attempts\//, { timeout: 20000 });
  const attemptId = S.page.url().split("/attempts/")[1].split(/[?#]/)[0];
  // Strict asks for full screen first (headless Chrome may refuse it: the exam goes on either way).
  if (await visible(S.page.getByTestId("fullscreen-ask"), 4000)) await S.page.getByTestId("fullscreen-ask").getByRole("button", { name: "Go full screen" }).click();
  const during = await visible(S.page.getByTestId("integrity-notice"));
  // Leave the page for 3 seconds (another tab), then come back.
  await S.page.evaluate(async () => {
    const set = (v) => { Object.defineProperty(document, "visibilityState", { value: v, configurable: true }); Object.defineProperty(document, "hidden", { value: v === "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); };
    set("hidden");
    await new Promise((r) => setTimeout(r, 3000));
    set("visible");
  });
  // Copy the question text, then paste 64 characters into the page.
  const result = await S.page.evaluate(() => {
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("main") ?? document.body);
    sel?.removeAllRanges();
    sel?.addRange(range);
    const copy = new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
    const copyAllowed = document.body.dispatchEvent(copy);
    const dt = new DataTransfer();
    dt.setData("text/plain", "x".repeat(64));
    const paste = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
    const pasteAllowed = document.body.dispatchEvent(paste);
    sel?.removeAllRanges();
    return { copyAllowed, pasteAllowed };
  });
  const note = await visible(S.page.getByTestId("integrity-note"), 2000);
  await S.page.screenshot({ path: path.join(OUT, `${label}-during.png`) });
  await S.page.getByRole("button", { name: "Hand in", exact: true }).click();
  await S.page.getByRole("dialog").getByRole("button", { name: /Hand in/ }).last().click();
  await S.page.waitForTimeout(2500);
  return { S, attemptId, before, beforeText, during, note, ...result };
}

// ------------------------------------------------------------------ 1. the default: a class exam notes leaving and pasting
const e0 = await lecturer.api("PATCH", `/api/exams/${examId}`, { integrity: null });
check("the lecturer can set the exam back to the default", e0.status === 200, JSON.stringify(e0.body));
const g0 = await lecturer.api("GET", `/api/exams/${examId}`);
check("a class exam notes leaving and pasting by default", g0.body.exam.integrity === "record" && g0.body.exam.integritySet === false, JSON.stringify({ i: g0.body.exam.integrity, s: g0.body.exam.integritySet }));
await lecturer.page.goto(`${BASE}/app/exams/${examId}`);
check("the lecturer sees the setting on the exam page", await visible(lecturer.page.getByTestId("integrity-control")));

const A = await takeExam(students[0], "record");
check("the student is told before starting", A.before && /leave this page/.test(A.beforeText), A.beforeText);
check("…and during the exam", A.during);
check("copy and paste still work in the default mode", A.copyAllowed && A.pasteAllowed);
const rowA = q(`select left_count || ',' || (left_ms >= 2500) || ',' || paste_count || ',' || paste_chars || ',' || copy_count || ',' || blocked_count from attempt_integrity where attempt_id = '${A.attemptId}'`);
check("leaving for 3 s, one copy and one 64-character paste are noted", rowA === "1,true,1,64,1,0", rowA);
check("nothing the student pasted is stored", q(`select events::text from attempt_integrity where attempt_id = '${A.attemptId}'`).indexOf("xxxx") === -1);
check("no page errors (default mode)", A.S.errors.length === 0, A.S.errors.join(" | "));

// ------------------------------------------------------------------ 2. strict: copy and paste blocked, attempts to do so noted
const e1 = await lecturer.api("PATCH", `/api/exams/${examId}`, { integrity: "strict" });
check("the lecturer can make the exam strict", e1.status === 200);
const B = await takeExam(students[1], "strict");
check("the strict notice says copy and paste are off", /Copying and pasting are off/.test(B.beforeText), B.beforeText);
check("strict blocks copying and pasting", !B.copyAllowed && !B.pasteAllowed);
check("…and tells the student why", B.note);
const rowB = q(`select left_count || ',' || paste_count || ',' || blocked_count || ',' || mode from attempt_integrity where attempt_id = '${B.attemptId}'`);
check("strict notes the leave and two blocked tries, and no paste", rowB === "1,0,2,strict", rowB);

// ------------------------------------------------------------------ 3. the lecturer's view
const g1 = await lecturer.api("GET", `/api/exams/${examId}`);
const a1 = g1.body.classAttempts.find((x) => x.id === A.attemptId);
const b1 = g1.body.classAttempts.find((x) => x.id === B.attemptId);
check("the class list carries each attempt's notes", a1?.integrity?.pasteCount === 1 && b1?.integrity?.blockedCount === 2, JSON.stringify([a1?.integrity, b1?.integrity]).slice(0, 300));
await lecturer.page.goto(`${BASE}/app/exams/${examId}`);
check("the lecturer sees a line of how many attempts have notes", await visible(lecturer.page.getByTestId("integrity-summary"), 15000));
const badge = lecturer.page.getByTestId("integrity-badges").filter({ hasText: "Pasted 1×" }).first();
check("…and the student's notes as badges", await visible(badge));
await badge.click();
const dialog = lecturer.page.getByRole("dialog");
check("the timeline lists what happened and when", await visible(dialog.getByText(/Left the exam page for/).first()) && await visible(dialog.getByText("Pasted 64 characters").first()));
await lecturer.page.screenshot({ path: path.join(OUT, "lecturer-timeline.png") });
await dialog.press("Escape").catch(() => {});

// ------------------------------------------------------------------ 4. safety of the endpoint
const other = await signedIn(students[2].email);
const forged = await other.api("POST", `/api/attempts/${A.attemptId}/integrity`, { events: [{ k: "left", t: 1, ms: 99_000 }] });
check("another student can't add notes to someone else's attempt (404)", forged.status === 404, String(forged.status));
const late = await A.S.api("POST", `/api/attempts/${A.attemptId}/integrity`, { events: [{ k: "left", t: 1, ms: 99_000 }] });
q(`update attempts set submitted_at = now() - interval '5 minutes' where id = '${A.attemptId}'`);
const later = await A.S.api("POST", `/api/attempts/${A.attemptId}/integrity`, { events: [{ k: "left", t: 1, ms: 99_000 }] });
check("notes sent right after the hand-in still count, later ones don't", late.body?.kept === 1 && later.body?.kept === 0, JSON.stringify([late.body, later.body]));
const junk = await A.S.api("POST", `/api/attempts/${A.attemptId}/integrity`, { events: Array.from({ length: 51 }, () => ({ k: "left", t: 1, ms: 5000 })) });
check("a request with too many events is refused", junk.status === 400, String(junk.status));

// ------------------------------------------------------------------ 5. off: nothing noted, no notice
await lecturer.api("PATCH", `/api/exams/${examId}`, { integrity: "off" });
const D = await takeExam(students[3], "off");
check("with the watch off, the student sees no notice", !D.before && !D.during);
check("…and nothing is stored", q(`select count(*) from attempt_integrity where attempt_id = '${D.attemptId}'`) === "0");
await lecturer.api("PATCH", `/api/exams/${examId}`, { integrity: null });
check("no page errors (lecturer)", lecturer.errors.length === 0, lecturer.errors.join(" | "));

console.log(`${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
