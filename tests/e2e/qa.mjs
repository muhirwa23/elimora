// Browser walk-through of the main flows with screenshots. Run against a server with a fresh database:
//   BASE=http://localhost:3000 OUT=/tmp/qa node tests/e2e/qa.mjs
// Uses throwaway test accounts it creates itself.
import { chromium, devices } from "playwright";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp/qa";
const PDF = process.env.PDF || path.resolve("tests/fixtures/cells.pdf");
fs.mkdirSync(OUT, { recursive: true });
const stamp = Date.now();
const lecturer = { email: `qa-lecturer-${stamp}@example.com`, pass: `QaPass-${stamp}` };
const student = { email: `qa-student-${stamp}@example.com`, pass: `QaPass-${stamp}s` };
const problems = [];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function watch(page, label) {
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`[${label}] console: ${m.text().slice(0, 300)}`);
  });
  page.on("pageerror", (e) => problems.push(`[${label}] pageerror: ${e.message.slice(0, 300)}`));
  page.on("response", (r) => {
    if (r.status() >= 500) problems.push(`[${label}] ${r.status()} ${r.url()}`);
  });
}

async function shot(page, name) {
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false });
  log("shot", name);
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

const browser = await chromium.launch();
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await desk.newPage();
watch(page, "desktop");

let spaceUrl = "";
let docUrl = "";
let joinCode = "";

await step("landing", async () => {
  await page.goto(BASE + "/");
  await shot(page, "01-landing");
  await page.evaluate(() => window.scrollTo(0, 900));
  await shot(page, "01b-landing-scroll");
});

await step("signup school", async () => {
  await page.goto(BASE + "/signup");
  await shot(page, "02-signup");
  await page.getByRole("button", { name: /school or university/i }).first().click().catch(() => {});
  await page.getByLabel(/school|university|institution/i).first().fill("Kigali QA Academy");
  await page.getByLabel(/your name|full name|^name/i).first().fill("Ama Lecturer");
  await page.getByLabel(/email/i).first().fill(lecturer.email);
  await page.getByLabel(/password/i).first().fill(lecturer.pass);
  await shot(page, "02b-signup-filled");
  await page.getByRole("button", { name: /create|sign up|get started|continue/i }).last().click();
  await page.waitForURL(/\/app/, { timeout: 15000 });
  await shot(page, "03-home-empty");
});

await step("create class", async () => {
  await page.goto(BASE + "/app?new=space");
  await page.getByLabel(/name/i).first().fill("S5 Biology");
  const subj = page.getByLabel(/subject/i);
  if (await subj.count()) await subj.first().fill("Biology");
  await shot(page, "04-new-class");
  await page.getByRole("button", { name: /create/i }).last().click();
  await page.waitForURL(/\/app\/spaces\//, { timeout: 15000 });
  spaceUrl = page.url();
  await shot(page, "05-space-empty");
  const code = await page.locator("text=/[A-HJ-NP-Z2-9]{6}/").first().textContent().catch(() => "");
  joinCode = (code || "").match(/[A-HJ-NP-Z2-9]{6}/)?.[0] || "";
  log("join code", joinCode);
});

await step("upload pdf", async () => {
  await page.getByRole("button", { name: /add material|upload/i }).first().click();
  await page.waitForTimeout(500);
  await shot(page, "06-add-material");
  await page.locator('input[type="file"]').first().setInputFiles(PDF);
  const go = page.getByRole("button", { name: /^upload|add|save/i }).last();
  if (await go.isEnabled().catch(() => false)) await go.click().catch(() => {});
  await page.waitForTimeout(4000);
  await page.goto(spaceUrl);
  await page.waitForTimeout(3000);
  await shot(page, "07-space-with-doc");
});

await step("open document", async () => {
  await page.locator('a[href*="/app/docs/"]').first().click();
  await page.waitForURL(/\/app\/docs\//);
  docUrl = page.url();
  await page.waitForTimeout(5000);
  await shot(page, "08-workspace");
});

await step("chat", async () => {
  const box = page.getByRole("textbox").last();
  await box.fill("What do mitochondria do?");
  await box.press("Enter");
  await page.waitForTimeout(6000);
  await shot(page, "09-chat-answer");
  const chip = page.locator("button", { hasText: /^p\. ?\d+$/ }).first();
  if (await chip.count()) {
    await chip.click();
    await page.waitForTimeout(1500);
    await shot(page, "10-citation-jump");
  } else problems.push("no page chip in chat answer");
});

const tools = [
  ["Summary", "11-summary"],
  ["Notes", "12-notes"],
  ["Chapters", "13-chapters"],
  ["Flashcards", "14-flashcards"],
  ["Quiz", "15-quiz"],
  ["Study plan", "16-plan"],
  ["Audio recap", "17-audio"],
  ["Whiteboard", "18-whiteboard"],
];
for (const [label, name] of tools) {
  await step(`tool ${label}`, async () => {
    // open a fresh chat tab so the tool grid is visible
    const plus = page.getByRole("button", { name: /new chat|new tab|^\+$/i }).first();
    if (await plus.count()) await plus.click();
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: new RegExp(`^${label}`, "i") }).first().click();
    await page.waitForTimeout(6000);
    await shot(page, name);
  });
}

await step("whiteboard play", async () => {
  const start = page.getByRole("button", { name: /start lesson/i }).first();
  if (await start.count()) {
    await start.click();
    await page.waitForTimeout(7000);
    await shot(page, "19-whiteboard-playing");
    await page.waitForTimeout(8000);
    await shot(page, "19b-whiteboard-later");
  } else problems.push("no Start lesson button");
});

await step("exam builder", async () => {
  await page.goto(spaceUrl);
  await page.getByRole("button", { name: /new exam|practice exam/i }).first().click();
  await page.waitForTimeout(800);
  await shot(page, "20-exam-builder");
  const title = page.getByLabel(/title/i).first();
  if (await title.count()) await title.fill("Cells mock exam");
  const cb = page.locator('dialog input[type="checkbox"]').first();
  if (await cb.count() && !(await cb.isChecked())) await cb.check();
  await page.getByRole("button", { name: /create|make exam|build/i }).last().click();
  await page.waitForURL(/\/app\/exams\//, { timeout: 15000 });
  await page.waitForTimeout(5000);
  await shot(page, "21-exam-ready");
});

await step("teach dashboard + settings", async () => {
  await page.goto(spaceUrl + "/teach");
  await page.waitForTimeout(2500);
  await shot(page, "22-teach");
  await page.goto(BASE + "/app/settings");
  await page.waitForTimeout(2000);
  await shot(page, "23-settings");
});

// Student on a phone
const phone = await browser.newContext({ ...devices["Pixel 7"] });
const sp = await phone.newPage();
watch(sp, "phone");
await step("student joins on phone", async () => {
  await sp.goto(BASE + `/signup?code=${joinCode}`);
  await shot(sp, "30-phone-signup-join");
  await sp.getByLabel(/code/i).first().fill(joinCode).catch(() => {});
  await sp.getByLabel(/your name|full name|^name/i).first().fill("Keza Student");
  await sp.getByLabel(/email/i).first().fill(student.email);
  await sp.getByLabel(/password/i).first().fill(student.pass);
  const year = sp.getByLabel(/year of birth|birth/i).first();
  if (await year.count()) await year.fill("2008");
  await sp.getByRole("button", { name: /join|create|sign up|continue/i }).last().click();
  await sp.waitForURL(/\/app/, { timeout: 15000 });
  await shot(sp, "31-phone-home");
});
await step("student doc on phone", async () => {
  await sp.goto(docUrl);
  await sp.waitForTimeout(5000);
  await shot(sp, "32-phone-doc");
  const learn = sp.getByRole("button", { name: /^learn/i }).first();
  if (await learn.count()) {
    await learn.click();
    await sp.waitForTimeout(1000);
    await shot(sp, "33-phone-learn");
  }
});
await step("student review + progress on phone", async () => {
  await sp.goto(BASE + "/app/review");
  await sp.waitForTimeout(2500);
  await shot(sp, "34-phone-review");
  await sp.goto(BASE + "/app/progress");
  await sp.waitForTimeout(2500);
  await shot(sp, "35-phone-progress");
});

fs.writeFileSync(path.join(OUT, "problems.txt"), problems.join("\n") + "\n");
console.log("\nPROBLEMS:\n" + (problems.join("\n") || "none"));
await browser.close();
