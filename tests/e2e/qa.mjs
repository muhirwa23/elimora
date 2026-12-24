// Browser walk-through with screenshots. Data is set up through the API (same cookies as the page),
// then each screen is opened and photographed at desktop and phone sizes.
//   BASE=http://localhost:3000 OUT=/tmp/qa node tests/e2e/qa.mjs
import { chromium, devices } from "playwright";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp/qa";
const PDF = process.env.PDF || path.resolve("tests/fixtures/cells.pdf");
fs.mkdirSync(OUT, { recursive: true });
const stamp = Date.now();
const problems = [];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function watch(page, label) {
  page.on("console", (m) => m.type() === "error" && problems.push(`[${label}] console: ${m.text().slice(0, 300)}`));
  page.on("pageerror", (e) => problems.push(`[${label}] pageerror: ${e.message.slice(0, 300)}`));
  page.on("response", (r) => r.status() >= 500 && problems.push(`[${label}] ${r.status()} ${r.url()}`));
}
async function shot(page, name, wait = 800) {
  await page.waitForTimeout(wait);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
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

const browser = await chromium.launch();
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
desk.setDefaultTimeout(8000);
const page = await desk.newPage();
watch(page, "desktop");
const req = desk.request;

let spaceId, docId, joinCode, examId;
const sets = {};

await step("setup via API", async () => {
  await json(req, "POST", "/api/auth/signup", { mode: "institution", institutionName: "Kigali QA Academy", kind: "school", name: "Ama Lecturer", email: `qa-l-${stamp}@example.com`, password: `QaPass-${stamp}` });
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
  await shot(page, "10-citation-jump", 1500);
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
  await json(phone.request, "POST", "/api/auth/signup", { mode: "join", code: joinCode, name: "Keza Student", email: `qa-s-${stamp}@example.com`, password: `QaPass-${stamp}s`, birthYear: 2008 });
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

fs.writeFileSync(path.join(OUT, "problems.txt"), problems.join("\n") + "\n");
console.log("\nPROBLEMS:\n" + (problems.join("\n") || "none"));
await browser.close();
