// Records the "how it works" video for the landing page from the real app.
//   1. node scripts/demo/demo-llm.mjs            (scripted model on :4020)
//   2. BASE=http://localhost:3100 node scripts/demo/record.mjs /tmp/demo-rec
//   3. bash scripts/demo/encode.sh /tmp/demo-rec  (cuts the scenes and writes public/media/*)
// Development database only. The data it makes is fictional (a sample school, lecturer and student).
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const OUT = process.argv[2] || "/tmp/demo-rec";
const PDF = process.env.PDF || "/tmp/cell-respiration.pdf";
const SIZE = { width: 1280, height: 800 };
const stamp = Date.now().toString(36);
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
execSync(`psql "${DB}" -qc "delete from rate_limits"`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mailLink = (to) => execSync(`psql "${DB}" -tAc "select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email='${to}' and kind='verify_email' order by created_at desc limit 1"`).toString().trim();
async function json(req, method, url, data) {
  const res = await req.fetch(BASE + url, { method, data, failOnStatusCode: false, headers: { origin: BASE } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok()) throw new Error(`${method} ${url} -> ${res.status()} ${JSON.stringify(body).slice(0, 200)}`);
  return body;
}
async function register(req, body) {
  await json(req, "POST", "/api/register", body);
  await sleep(600);
  await req.get(BASE + mailLink(body.email).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0 });
}
async function until(fn, ms = 90000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await fn()) return; await sleep(1200); }
  throw new Error("timed out");
}

// A visible cursor, drawn into every page of the recording (the landing page shows the step labels).
const overlay = () => {
  const css = `#demo-cursor{position:fixed;z-index:2147483647;left:0;top:0;width:22px;height:22px;margin:-4px 0 0 -4px;pointer-events:none;transition:transform .08s linear}
#demo-cursor svg{filter:drop-shadow(0 2px 3px rgb(0 0 0/.35))}
#demo-cursor.down::after{content:"";position:absolute;left:-10px;top:-10px;width:40px;height:40px;border-radius:50%;background:rgb(213 240 123/.55);animation:dc .45s ease-out forwards}
@keyframes dc{from{transform:scale(.3);opacity:1}to{transform:scale(1.3);opacity:0}}
nextjs-portal{display:none!important}`;
  addEventListener("DOMContentLoaded", () => {
    const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
    const c = document.createElement("div"); c.id = "demo-cursor";
    c.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2l15 8-6.5 1.6L8.6 18z" fill="#102b2b" stroke="#fffefa" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.body.appendChild(c);
    const p = JSON.parse(sessionStorage.getItem("demo-pos") || "[640,400]");
    c.style.transform = `translate(${p[0]}px,${p[1]}px)`;
    addEventListener("mousemove", (e) => { c.style.transform = `translate(${e.clientX}px,${e.clientY}px)`; sessionStorage.setItem("demo-pos", JSON.stringify([e.clientX, e.clientY])); }, true);
    addEventListener("mousedown", () => { c.classList.remove("down"); void c.offsetWidth; c.classList.add("down"); }, true);
  });
};

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--disable-gpu", "--force-color-profile=srgb"] } : {});

// ---------- set up (not recorded)
const api = await browser.newContext();
const lect = { mode: "institution", institutionName: "Hillside Secondary School", kind: "school", name: "Ms. Uwase", email: `demo-l-${stamp}@example.com`, password: `DemoPass-${stamp}` };
await register(api.request, lect);
await json(api.request, "PUT", "/api/admin/provider", { name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "Demo" }], defaultModel: "demo", embeddingModel: "demo-embed" });
const spaceId = (await json(api.request, "POST", "/api/spaces", { name: "S5 Biology", subject: "Biology", level: "S5" })).id;
const joinCode = (await json(api.request, "GET", `/api/spaces/${spaceId}`)).space.joinCode;
const lectState = await api.storageState();

const marks = {};
/** Records a page with the DevTools screencast (sharper than Playwright's built-in video): every changed frame is
 * saved as a JPEG with its wall-clock time, and encode.sh turns the frames into a constant-rate clip. */
async function recorder(name, state) {
  const ctx = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, storageState: state });
  ctx.setDefaultTimeout(15000);
  await ctx.addInitScript(overlay);
  const page = await ctx.newPage();
  const dir = path.join(OUT, name);
  fs.mkdirSync(dir, { recursive: true });
  const frames = [];
  const cdp = await ctx.newCDPSession(page);
  cdp.on("Page.screencastFrame", async (f) => {
    const file = path.join(dir, `f${String(frames.length).padStart(5, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, "base64"));
    frames.push({ file, t: f.metadata.timestamp });
    await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: SIZE.width, maxHeight: SIZE.height, everyNthFrame: 1 });
  const mark = (k) => { marks[`${name}.${k}`] = Date.now() / 1000; };
  const close = async () => {
    await cdp.send("Page.stopScreencast").catch(() => {});
    fs.writeFileSync(path.join(dir, "frames.json"), JSON.stringify(frames));
    await ctx.close();
  };
  return { ctx, page, mark, close };
}
async function glide(page, locator, steps = 22) {
  const box = await locator.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
}
async function clickSmooth(page, locator) { await glide(page, locator); await sleep(150); await locator.click(); }
/** Drags the divider between the document and the side panel so the panel (chat or board) gets more room. */
async function widen(page, x) {
  const handle = page.locator('[role="separator"]').first();
  if (!(await handle.count())) return;
  const b = await handle.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
  await sleep(400);
}

// ---------- scene 1: the lecturer uploads their notes
{
  const { page, mark, close } = await recorder("s1", lectState);
  await page.goto(`${BASE}/app/spaces/${spaceId}`);
  await page.waitForLoadState("networkidle");
  await sleep(800);
  mark("start");
  await sleep(900);
  await clickSmooth(page, page.getByRole("button", { name: /add material/i }).first());
  await sleep(700);
  await page.locator('input[type="file"]').setInputFiles(PDF);
  await sleep(700);
  const title = page.getByRole("dialog").locator("input:not([type=file])").first();
  await clickSmooth(page, title);
  await title.fill("");
  await title.pressSequentially("Unit 3: Cell respiration", { delay: 35 });
  await sleep(500);
  const submit = page.locator('form button[type="submit"]').last();
  await clickSmooth(page, submit);
  await until(async () => (await page.getByText(/ready|cell respiration/i).count()) > 0, 30000).catch(() => {});
  await sleep(3500);
  mark("end");
  await close();
}

// Material, a whiteboard lesson and an exam are prepared through the API (the lecturer's own requests).
const docs = await json(api.request, "GET", `/api/spaces/${spaceId}`);
const docId = (docs.documents || docs.space?.documents || [])[0]?.id;
if (!docId) throw new Error("no document: " + JSON.stringify(docs).slice(0, 300));
await until(async () => (await json(api.request, "GET", `/api/documents/${docId}`)).document.status === "ready");
const wb = (await json(api.request, "POST", `/api/documents/${docId}/study-sets`, { kind: "whiteboard" })).id;
await until(async () => (await json(api.request, "GET", `/api/study-sets/${wb}`)).set.status === "ready");
const examId = (await json(api.request, "POST", `/api/spaces/${spaceId}/exams`, { title: "Cell respiration practice", sourceDocumentIds: [docId], settings: { count: 5, types: ["mcq", "tf", "fill"], timeLimitMinutes: 15 } })).id;
await until(async () => (await json(api.request, "GET", `/api/exams/${examId}`)).exam.status === "ready");
await json(api.request, "PATCH", `/api/exams/${examId}`, { published: true });

// The student joins with the course code.
const stuApi = await browser.newContext();
await register(stuApi.request, { mode: "code", code: joinCode, name: "Keza", email: `demo-s-${stamp}@example.com`, password: `DemoPass-${stamp}s`, birthYear: 2007 });
await json(stuApi.request, "POST", "/api/enroll", { code: joinCode }); // what the welcome page does after sign-up
const stuState = await stuApi.storageState();
const { attemptId } = await json(stuApi.request, "POST", `/api/exams/${examId}/start`);

// ---------- scenes 2-4: the student
{
  const { page, mark, close } = await recorder("s2", stuState);
  await page.goto(`${BASE}/app/docs/${docId}`);
  await page.waitForLoadState("networkidle");
  await sleep(1500);
  await widen(page, 640);
  await sleep(800);
  mark("start");
  await sleep(800);
  const box = page.locator("textarea").last();
  await clickSmooth(page, box);
  await box.pressSequentially("Why do muscle cells have so many mitochondria?", { delay: 38 });
  await sleep(300);
  await box.press("Enter");
  await sleep(6500);
  const chip = page.locator("button", { hasText: /^p\.\s?\d+$/ }).first();
  await clickSmooth(page, chip);
  await sleep(3000);
  mark("end");

  await page.goto(`${BASE}/app/docs/${docId}?set=${wb}`);
  await page.waitForLoadState("networkidle");
  await sleep(2500);
  await widen(page, 470);
  mark("wb");
  await sleep(600);
  await clickSmooth(page, page.getByRole("button", { name: /start lesson/i }).first());
  await page.mouse.move(1262, 400, { steps: 25 });
  await sleep(26000);
  mark("wbend");

  await page.goto(`${BASE}/app/attempts/${attemptId}`);
  await page.waitForLoadState("networkidle");
  await sleep(2000);
  mark("exam");
  await sleep(600);
  // Answer the questions on screen the way a student would (all but one right).
  const key = [["mainly take place", "Mitochondria"], ["releases more energy", "False"], ["How many ATP", "6"], ["contain many mitochondria", "True"]];
  for (let i = 0; i < 6; i++) {
    const body = await page.locator("body").innerText();
    const fill = page.getByPlaceholder(/missing word/i);
    const pick = key.find(([q]) => body.includes(q));
    if (pick) await clickSmooth(page, page.getByRole("radio").filter({ hasText: new RegExp(`${pick[1]}$`) }).first());
    else if (await fill.count()) { await clickSmooth(page, fill); await fill.pressSequentially("dioxide", { delay: 60 }); }
    await sleep(650);
    const next = page.getByRole("button", { name: /^next/i });
    if (await next.count()) { await clickSmooth(page, next.first()); await sleep(450); } else break;
  }
  await clickSmooth(page, page.getByRole("button", { name: /^hand in$/i }).last());
  await sleep(600);
  await clickSmooth(page, page.getByRole("button", { name: /hand in now/i }));
  await sleep(4500);
  mark("examend");
  await close();
}

fs.writeFileSync(path.join(OUT, "marks.json"), JSON.stringify(marks, null, 2));
console.log(JSON.stringify(marks));
await browser.close();
