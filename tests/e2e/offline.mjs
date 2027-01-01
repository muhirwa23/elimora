// Work kept when the connection drops, in the browser, with a seeded student (scripts/seed-sample-class.ts):
//   1. a timed exam: an answer given offline is kept on the device, saved when the connection is back, and a
//      hand-in pressed offline goes through by itself once back online (once);
//   2. the tutor chat: a question sent offline is kept with a clear note and goes when sent again online.
// Run after the seed, against the dev server: node tests/e2e/offline.mjs (PW_MODULE / CHROMIUM_PATH as the others).
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/offline";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
fs.mkdirSync(OUT, { recursive: true });
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
const q = (s) => execSync(`psql "${DB}" -tAc "${s.replace(/"/g, '\\"')}"`).toString().trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 30000, every = 300) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn().catch(() => false)) return true;
    await sleep(every);
  }
  return false;
};
// This student's mock exam starts fresh on every run (local database only).
const seed = JSON.parse(fs.readFileSync(process.env.SEED_JSON || "/tmp/sample-class.json", "utf8"));
const student = seed.accounts.students.find((s) => s.seats.some((x) => x.course === "bio" && x.profile === "never") && !s.minor);
if (!student) throw new Error("no never-started adult student in the seed");
const bio = seed.courses.bio;

let pass = 0, fail = 0;
const check = (ok, what) => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
};

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
const ip = "198.51.100.97";
const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, extraHTTPHeaders: { "x-forwarded-for": ip } });
ctx.setDefaultTimeout(20000);
const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: student.email, password: seed.password }, headers: { origin: BASE } });
if (!s.ok()) throw new Error(`sign in ${s.status()}`);
const userId = q(`select id from users where lower(email)=lower('${student.email}')`);
q(`delete from attempts where exam_id='${bio.mock}' and user_id='${userId}'`);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

/* ---------------------------------------------------------------- 1. timed exam */
await page.goto(`${BASE}/app/exams/${bio.mock}`);
await page.getByRole("button", { name: /Start exam|Continue the exam/ }).click();
const confirmStart = page.getByRole("dialog").getByRole("button", { name: /Start/ });
if (await confirmStart.count().catch(() => 0)) await confirmStart.first().click();
await page.waitForURL(/\/app\/attempts\//);
const attemptId = page.url().split("/attempts/")[1].split(/[?#]/)[0];
const status = page.getByText(/All answers saved|Changes not saved yet|Offline\. Answers saved on this device|Not saved yet/).first();
// Question 1, online.
await page.getByRole("radio").first().click();
check(await until(async () => /All answers saved/.test(await status.innerText()), 15000), "an answer given online is saved");
// Question 2, offline.
await ctx.setOffline(true);
await page.getByRole("button", { name: /Next/ }).first().click();
await page.getByRole("radio").nth(1).click();
await sleep(1500);
check(/Offline\. Answers saved on this device/.test(await status.innerText()), `offline, the exam says the answer is kept on the device ("${await status.innerText()}")`);
const onDevice = await page.evaluate(() => Object.keys(localStorage).filter((k) => /attempt|exam/i.test(k)).length);
check(onDevice > 0, "the answer is in the device's storage");
const savedBefore = Number(q(`select count(*) from jsonb_object_keys(coalesce((select answers from attempts where id='${attemptId}'), '{}'::jsonb))`) || 0);
check(savedBefore === 1, `the server has only the first answer while offline (${savedBefore})`);
await page.screenshot({ path: path.join(OUT, "exam-offline.png") });
// Back online: saved by itself.
await ctx.setOffline(false);
check(await until(async () => /All answers saved/.test(await status.innerText()), 20000), "back online, the kept answer is saved by itself");
const savedAfter = Number(q(`select count(*) from jsonb_object_keys(coalesce((select answers from attempts where id='${attemptId}'), '{}'::jsonb))`) || 0);
check(savedAfter === 2, `the server now has both answers (${savedAfter})`);
// Hand in while offline: it waits and goes by itself when the connection is back, once.
await ctx.setOffline(true);
// On a phone the hand-in button is in the question list, opened from the "2/10" button in the top bar.
const handIn = page.locator("button:visible", { hasText: /^Hand in( exam)?$/ });
if (!(await handIn.count())) await page.getByRole("button", { name: /^\d+\/\d+$/ }).click();
await handIn.first().click();
await page.getByRole("dialog").getByRole("button", { name: /Hand in/ }).last().click();
const notYet = await until(async () => (await page.getByText(/Not handed in yet/).count()) > 0, 10000);
check(notYet, "offline, the hand-in says it isn't handed in yet and the answers are kept");
await page.screenshot({ path: path.join(OUT, "exam-handin-offline.png") });
check(q(`select submitted_at is null from attempts where id='${attemptId}'`) === "t", "nothing is handed in while offline");
await ctx.setOffline(false);
check(await until(async () => q(`select submitted_at is not null from attempts where id='${attemptId}'`) === "t", 30000), "back online, the exam is handed in by itself");
await sleep(2000);
check(q(`select count(*) from attempts where exam_id='${bio.mock}' and user_id='${userId}' and submitted_at is not null`) === "1", "handed in once");
await page.screenshot({ path: path.join(OUT, "exam-handed-in.png") });

/* ---------------------------------------------------------------- 2. tutor chat */
await page.goto(`${BASE}/app/docs/${bio.docId}`);
// On a phone the chat is behind the Learn tab at the bottom.
const learn = page.locator('nav[aria-label="Workspace view"] button:has-text("Learn")');
// Tap again until the page has finished loading and the panel opens (a tap before that does nothing).
await until(async () => {
  await learn.first().tap();
  await sleep(400);
  return await page.locator('section[aria-label="Learn"]').isVisible();
}, 30000, 200);
const box = page.locator('textarea[aria-label="Message the tutor"]:visible').first();
// The Learn panel may open on a study tool: start a new chat to get the message box.
if (!(await box.isVisible().catch(() => false))) await page.locator('button[aria-label="New chat"]:visible').first().tap().catch(() => {});
await box.waitFor().catch(async (e) => {
  await page.screenshot({ path: path.join(OUT, "chat-no-box.png") });
  throw e;
});
const before = Number(q(`select count(*) from messages m join chats c on c.id=m.chat_id where c.user_id='${userId}' and m.role='user'`));
await ctx.setOffline(true);
await box.fill("Why do muscles make lactic acid during a sprint?");
await box.press("Enter");
const note = await until(async () => (await page.getByRole("button", { name: "Send again" }).count()) > 0, 10000);
check(note, "offline, the question is kept with a Send again button");
const kept = note ? await page.getByRole("button", { name: "Send again" }).locator("xpath=ancestor::*[1]").innerText().catch(() => "") : "";
check(/offline|connection/i.test(await page.locator("body").innerText()), `the note says it's the connection ${kept.slice(0, 80)}`);
await page.screenshot({ path: path.join(OUT, "chat-offline.png") });
await ctx.setOffline(false);
await sleep(500);
await page.getByRole("button", { name: "Send again" }).click();
check(
  await until(async () => Number(q(`select count(*) from messages m join chats c on c.id=m.chat_id where c.user_id='${userId}' and m.role='assistant' and m.created_at > now() - interval '2 minutes'`)) > 0, 30000),
  "back online, the question is sent and answered",
);
const after = Number(q(`select count(*) from messages m join chats c on c.id=m.chat_id where c.user_id='${userId}' and m.role='user'`));
check(after === before + 1, `the question is sent once (${after - before})`);
await page.screenshot({ path: path.join(OUT, "chat-back.png") });

check(errors.length === 0, `no page errors ${errors.slice(0, 3).join(" | ")}`);
console.log(`${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
