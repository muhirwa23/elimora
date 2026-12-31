// Speed check: how fast the student's main screens are on a mid-range Android phone on 4G.
// Quality bar: "Page ready in under 2.5 seconds on 4G; answers start within 2 seconds."
//
// Run it against a production build (next build && next start -p 3300), with the demo model running:
//   (DEMO_DEBUG=1 node tests/e2e/demo-llm.mjs &)  # port 4020
//   BASE=http://localhost:3300 node tests/e2e/speed.mjs
// Options: RUNS=3 (visits per page, the median is reported), GATE=cold|warm (which visit must pass, default cold),
// NET=off (no network slow-down), CPU=4 (CPU slow-down), OUT=/tmp/speed (JSON results).
//
// For each page (home, course, document, lesson start) it records, from the start of the visit:
//   FCP    first contentful paint,
//   LCP    largest contentful paint,
//   ready  when the main content is there and usable (the page's own marker, no spinner left).
// "cold" is a first visit with an empty browser cache; "warm" is the next visit with the cache filled.
// It also times a chat question from pressing Enter to the first words of the answer (demo model, so this is the
// time our own server and screen add, not the AI's).
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3300";
const OUT = process.env.OUT || "/tmp/speed";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const RUNS = Math.max(1, Number(process.env.RUNS || 3));
const GATE = process.env.GATE === "warm" ? "warm" : "cold";
const CPU = Number(process.env.CPU || 4);
const PAGE_BUDGET_MS = 2500;
const ANSWER_BUDGET_MS = 2000;
const stamp = Date.now().toString(36);
fs.mkdirSync(OUT, { recursive: true });
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => execSync(`psql "${DB}" -tAc "${s.replace(/"/g, '\\"')}"`).toString().trim();
const mailLink = (to) => q(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email='${to}' and kind='verify_email' order by created_at desc limit 1`);
const until = async (fn, ms = 60000, every = 400) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn().catch(() => false)) return true;
    await sleep(every);
  }
  return false;
};

// A mid-range Android phone (screen of a Pixel 7 class phone; the CPU slow-down makes it mid-range).
const PHONE = {
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2.6,
  isMobile: true,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
};
// 4G as students in Kigali get it: about 9 Mbit/s down, 3 Mbit/s up, 150 ms round trip.
const NET_4G = { offline: false, latency: 150, downloadThroughput: (9 * 1024 * 1024) / 8, uploadThroughput: (3 * 1024 * 1024) / 8 };

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});

async function person(body, ip, opts = {}) {
  const ctx = await browser.newContext({ ...opts, extraHTTPHeaders: { "x-forwarded-for": ip } });
  ctx.setDefaultTimeout(30000);
  const hdr = { origin: BASE, "x-forwarded-for": ip };
  const em = body.email;
  const pw = `SpeedPass-${stamp}`;
  const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: "Speed Check", password: pw, ...body }, headers: hdr });
  if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
  await sleep(500);
  await ctx.request.get(BASE + mailLink(em).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0, headers: hdr });
  const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: em, password: pw }, headers: hdr });
  if (!s.ok()) throw new Error(`sign in ${s.status()}`);
  const call = async (method, p, data) => {
    const res = await ctx.request.fetch(BASE + p, { method, data, headers: hdr });
    return res.json().catch(() => ({}));
  };
  return { ctx, em, call };
}

/* ------------------------------------------------------------------ */
/* Set-up: a lecturer's course with a ready document and lesson         */
/* ------------------------------------------------------------------ */
console.log(`Setting up a course on ${BASE} …`);
const lecturer = await person({ mode: "institution", institutionName: `Speed College ${stamp}`, kind: "university", email: `speed-l-${stamp}@example.com` }, "198.51.100.70");
if (!process.env.SERVER_MODEL)
  await lecturer.call("PUT", "/api/admin/provider", {
    name: "Demo",
    baseUrl: "http://localhost:4020/v1",
    apiKey: "demo-key",
    models: [{ id: "demo", label: "Demo" }],
    defaultModel: "demo",
    embeddingModel: "demo-embed",
  });
const space = await lecturer.call("POST", "/api/spaces", { name: "Speed biology" });
const code = (await lecturer.call("GET", `/api/spaces/${space.id}`)).space.joinCode;
const notes =
  "Cell respiration releases energy from glucose and stores it as ATP. ".repeat(8) +
  "Aerobic respiration uses oxygen and happens in the mitochondria. ".repeat(8) +
  "Without oxygen, cells respire anaerobically and make only two ATP per glucose. ".repeat(8);
const doc = await lecturer.call("POST", `/api/spaces/${space.id}/documents`, { kind: "text", title: "Cell respiration", text: notes });
if (!(await until(async () => q(`select status from documents where id='${doc.id}'`) === "ready", 120000))) throw new Error("the document never became ready");
const wb = (await lecturer.call("POST", `/api/documents/${doc.id}/study-sets`, { kind: "whiteboard" })).id;
if (!(await until(async () => q(`select status from study_sets where id='${wb}'`) === "ready", 120000))) throw new Error("the lesson never became ready");

const student = await person({ mode: "personal", email: `speed-s-${stamp}@example.com` }, "198.51.100.71", PHONE);
await student.call("POST", "/api/spaces/join", { code });
await student.call("POST", "/api/me/onboarding", { done: true }).catch(() => undefined);

const page = await student.ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const cdp = await student.ctx.newCDPSession(page);
await cdp.send("Network.enable");
await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
if (process.env.NET !== "off") await cdp.send("Network.emulateNetworkConditions", NET_4G);

// Paint timings, kept from the very start of each page load.
await page.addInitScript(() => {
  const w = window;
  w.__speed = { fcp: null, lcp: null };
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (e.name === "first-contentful-paint") w.__speed.fcp = e.startTime;
    }).observe({ type: "paint", buffered: true });
    new PerformanceObserver((l) => {
      const es = l.getEntries();
      if (es.length) w.__speed.lcp = es[es.length - 1].startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {
    /* old browser */
  }
});

/** Waits (in the page) until `cond` holds, and returns performance.now() at that moment (ms since the visit began). */
const readyAt = (cond, ms = 30000) => page.waitForFunction(cond, null, { polling: 50, timeout: ms }).then((h) => h.jsonValue());

// What "usable" means on each page. Each returns performance.now() once true, or false.
const NO_SPINNER = `!document.querySelector("main .animate-spin, main [role=status] .animate-spin")`;
const READY = {
  // Home: the greeting / heading and the ask box, no spinner left.
  home: `(() => { const ok = document.querySelector("main h1, main h2") && document.querySelector('[data-testid="omnibox"], main textarea, main input') && ${NO_SPINNER}; return ok ? performance.now() : false; })()`,
  // Course: its title and its list of material, no spinner left.
  course: `(() => { const ok = document.querySelector("main h1") && document.querySelector('main a[href*="/app/docs/"]') && ${NO_SPINNER}; return ok ? performance.now() : false; })()`,
  // Document: the document's own words are on screen (the reader is usable).
  doc: `(() => { const t = document.querySelector("main")?.innerText ?? ""; return /Cell respiration releases energy/.test(t) ? performance.now() : false; })()`,
};

async function visit(url, readyCond) {
  await page.goto("about:blank");
  const t0 = Date.now();
  await page.goto(url, { waitUntil: "commit" });
  const ready = await readyAt(readyCond);
  await sleep(600); // let the last LCP candidate land
  const { fcp, lcp } = await page.evaluate(() => window.__speed);
  return { fcp: fcp ?? null, lcp: lcp ?? null, ready, wall: Date.now() - t0 };
}

async function measurePage(name, url, readyCond) {
  const cold = [];
  const warm = [];
  for (let i = 0; i < RUNS; i++) {
    await cdp.send("Network.clearBrowserCache");
    cold.push(await visit(url, readyCond));
    warm.push(await visit(url, readyCond));
  }
  return { name, cold, warm };
}

/* Lesson start: from pressing "Start lesson" to the first writing on the board. */
async function measureLesson() {
  const out = [];
  for (let i = 0; i < RUNS; i++) {
    await page.goto(`${BASE}/app/docs/${doc.id}?set=${wb}`, { waitUntil: "commit" });
    const start = page.getByRole("button", { name: /start lesson/i }).first();
    await start.waitFor({ state: "visible", timeout: 30000 });
    const t = await page.evaluate(() => performance.now());
    await start.tap();
    const shown = await readyAt(`(() => { const c = document.querySelector("[data-wb-col]"); return c && c.innerText.trim().length > 0 ? performance.now() : false; })()`, 60000);
    out.push({ ready: shown - t });
    await sleep(500);
  }
  return out;
}

/* Chat: from pressing Enter to the first words of the answer. */
async function measureChat() {
  const out = [];
  for (let i = 0; i < RUNS; i++) {
    await page.goto(`${BASE}/app/docs/${doc.id}`, { waitUntil: "commit" });
    await readyAt(READY.doc);
    const box = page.locator('textarea[aria-label="Message the tutor"]:visible').first();
    if (!(await box.isVisible().catch(() => false))) await page.getByRole("button", { name: /^learn$/i }).tap();
    // The Learn panel may open on a study tool (the lesson measured above): start a new chat to get the message box.
    if (!(await box.isVisible().catch(() => false))) await page.locator('button[aria-label="New chat"]:visible').first().tap().catch(() => {});
    await box.waitFor({ state: "visible" }).catch(async (e) => {
      await page.screenshot({ path: path.join(OUT, "chat-box-missing.png") });
      throw e;
    });
    await box.fill(`Why do cells need oxygen? (${i})`);
    const before = await page.locator('[data-testid="chat-answer"]').count();
    const t = await page.evaluate(() => performance.now());
    await box.press("Enter");
    const first = await readyAt(
      `(() => { const a = document.querySelectorAll('[data-testid="chat-answer"]'); const last = a[${before}]; const txt = last?.querySelector('[data-testid="answer-text"]')?.innerText ?? ""; return txt.trim().length > 0 ? performance.now() : false; })()`,
      60000,
    );
    out.push({ ready: first - t });
    // Let the answer finish before the next question.
    await until(async () => (await page.locator('[data-testid="chat-answer"][data-streaming="false"]').count()) > before, 60000, 300);
  }
  return out;
}

const median = (xs) => {
  const v = xs.filter((x) => typeof x === "number").sort((a, b) => a - b);
  return v.length ? v[Math.floor((v.length - 1) / 2)] : null;
};
const fmt = (ms) => (ms === null || ms === undefined ? "  n/a" : `${(ms / 1000).toFixed(2)}s`.padStart(6));

const pages = [
  await measurePage("Home", `${BASE}/app`, READY.home),
  await measurePage("Course page", `${BASE}/app/spaces/${space.id}`, READY.course),
  await measurePage("Document page", `${BASE}/app/docs/${doc.id}`, READY.doc),
];
const lesson = await measureLesson();
const chat = await measureChat();

/* ------------------------------------------------------------------ */
/* Report                                                              */
/* ------------------------------------------------------------------ */
const rows = [];
let failed = 0;
console.log(`\nMid-range Android (CPU ${CPU}x slower${process.env.NET === "off" ? ", no network limit" : ", 4G 9 Mbit/s, 150 ms"}), median of ${RUNS}`);
console.log("Page            visit   FCP     LCP     ready   budget  result");
for (const p of pages) {
  for (const kind of ["cold", "warm"]) {
    const runs = p[kind];
    const fcp = median(runs.map((r) => r.fcp));
    const lcp = median(runs.map((r) => r.lcp));
    const ready = median(runs.map((r) => r.ready));
    const worst = Math.max(lcp ?? 0, ready ?? 0);
    const gated = kind === GATE;
    const ok = worst <= PAGE_BUDGET_MS;
    if (gated && !ok) failed++;
    const result = gated ? (ok ? "PASS" : "FAIL") : ok ? "(ok)" : "(slow)";
    console.log(`${p.name.padEnd(15)} ${kind.padEnd(6)} ${fmt(fcp)}  ${fmt(lcp)}  ${fmt(ready)}  ${fmt(PAGE_BUDGET_MS)}  ${result}`);
    rows.push({ page: p.name, visit: kind, fcp, lcp, ready, budget: PAGE_BUDGET_MS, pass: ok, gated, runs });
  }
}
{
  const ready = median(lesson.map((r) => r.ready));
  const ok = ready !== null && ready <= PAGE_BUDGET_MS;
  if (!ok) failed++;
  console.log(`${"Lesson start".padEnd(15)} ${"tap".padEnd(6)} ${fmt(null)}  ${fmt(null)}  ${fmt(ready)}  ${fmt(PAGE_BUDGET_MS)}  ${ok ? "PASS" : "FAIL"}`);
  rows.push({ page: "Lesson start", visit: "tap", ready, budget: PAGE_BUDGET_MS, pass: ok, gated: true, runs: lesson });
}
{
  const ready = median(chat.map((r) => r.ready));
  const ok = ready !== null && ready <= ANSWER_BUDGET_MS;
  if (!ok) failed++;
  console.log(`${"Chat answer".padEnd(15)} ${"words".padEnd(6)} ${fmt(null)}  ${fmt(null)}  ${fmt(ready)}  ${fmt(ANSWER_BUDGET_MS)}  ${ok ? "PASS" : "FAIL"}`);
  rows.push({ page: "Chat: first words", visit: "send", ready, budget: ANSWER_BUDGET_MS, pass: ok, gated: true, runs: chat });
}
console.log(`\n"ready" = main content usable. Pages must be ready (and LCP done) within ${PAGE_BUDGET_MS / 1000} s on the ${GATE} visit; chat answers start within ${ANSWER_BUDGET_MS / 1000} s.`);
if (errors.length) console.log(`Page errors (${errors.length}): ${errors.slice(0, 3).join(" | ")}`);
fs.writeFileSync(path.join(OUT, "speed.json"), JSON.stringify({ base: BASE, cpu: CPU, net: process.env.NET === "off" ? "none" : NET_4G, runs: RUNS, gate: GATE, rows, errors }, null, 2));
console.log(`Results: ${path.join(OUT, "speed.json")}`);
await browser.close();
process.exit(failed ? 1 : 0);
