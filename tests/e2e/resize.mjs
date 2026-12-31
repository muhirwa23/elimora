// The board the student is on stays put when the screen changes size: the phone keyboard opening or closing, the
// browser bar showing or hiding, or the phone turning. Plays the long demo lesson on a phone until it is on its
// third board or later, then changes the screen size and checks which board is in view, both while following the
// tutor and after the student has gone back to an earlier board by hand.
//   node tests/e2e/demo-llm.mjs &
//   BASE=http://localhost:3100 node tests/e2e/resize.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp/resize";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const PDF = process.env.PDF || "/tmp/cell-respiration.pdf";
const stamp = Date.now().toString(36);
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const problems = [];
const check = (name, ok, detail = "") => {
  results.push(`${ok ? "PASS" : "FAIL"} ${name}${!ok && detail ? ` (${detail})` : ""}`);
  if (!ok) problems.push(name);
  console.log(results.at(-1));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (sql) => execSync(`psql "${DB}" -Atc "${sql.replace(/"/g, '\\"')}"`).toString().trim();
const mailLink = (to) => q(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where lower(to_email)='${to}' and kind='verify_email' order by created_at desc limit 1`);
async function json(req, method, url, data) {
  const res = await req.fetch(BASE + url, { method, data, failOnStatusCode: false, headers: { origin: BASE } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok()) throw new Error(`${method} ${url} -> ${res.status()} ${JSON.stringify(body)}`);
  return body;
}
async function register(req, body) {
  await json(req, "POST", "/api/register", body);
  await req.get(BASE + mailLink(body.email).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0 });
}
async function until(fn, ms = 60000, every = 500) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn()) return true;
    await sleep(every);
  }
  return false;
}

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }
    : { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
);

const api = await browser.newContext();
await register(api.request, { mode: "institution", institutionName: "Resize Test School", kind: "school", name: "Lecturer", email: `resize-l-${stamp}@example.com`, password: `BoardPass-${stamp}` });
// SERVER_MODEL=1 uses the server-wide model (as on a production build, which only takes https addresses here).
if (!process.env.SERVER_MODEL) await json(api.request, "PUT", "/api/admin/provider", { name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "Demo" }], defaultModel: "demo", embeddingModel: "demo-embed" });
const spaceId = (await json(api.request, "POST", "/api/spaces", { name: "S5 Maths", subject: "Mathematics", level: "S5" })).id;
const joinCode = (await json(api.request, "GET", `/api/spaces/${spaceId}`)).space.joinCode;
const up = await api.request.post(`${BASE}/api/spaces/${spaceId}/documents`, { headers: { origin: BASE }, multipart: { purpose: "material", title: "Long lesson: interest", file: { name: "interest.pdf", mimeType: "application/pdf", buffer: fs.readFileSync(PDF) } } });
const docId = (await up.json()).id;
await until(async () => (await json(api.request, "GET", `/api/documents/${docId}`)).document.status === "ready");
const wb = (await json(api.request, "POST", `/api/documents/${docId}/study-sets`, { kind: "whiteboard" })).id;
await until(async () => (await json(api.request, "GET", `/api/study-sets/${wb}`)).set.status === "ready");
const stu = await browser.newContext();
await register(stu.request, { mode: "code", code: joinCode, name: "Keza", email: `resize-s-${stamp}@example.com`, password: `ResizePass-${stamp}s`, birthYear: 2007 });
await json(stu.request, "POST", "/api/enroll", { code: joinCode });
const state = await stu.storageState();

/** Which board is in the middle of the screen, how many there are, and whether the board's sideways scroll settled. */
const view = (page) =>
  page.evaluate(() => {
    const sheets = [...document.querySelectorAll("[data-wb-sheet]")];
    const track = sheets[0]?.parentElement;
    if (!track) return { shown: -1, total: 0 };
    const center = track.getBoundingClientRect().left + track.clientWidth / 2;
    let shown = 0;
    let best = Infinity;
    sheets.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const d = Math.abs(r.left + r.width / 2 - center);
      if (d < best) {
        best = d;
        shown = i;
      }
    });
    const keys = [...sheets[shown].querySelectorAll("[data-wb-block]")].map((b) => b.dataset.wbBlock);
    return { shown, total: sheets.length, off: Math.round(best), keys };
  });

/** Waits for the board's sideways glide to finish, then reads which board is in view. */
async function settled(page) {
  let last = await view(page);
  for (let i = 0; i < 20; i++) {
    await sleep(150);
    const now = await view(page);
    if (now.shown === last.shown && now.total === last.total && now.off === last.off && now.keys?.join() === last.keys?.join()) return now;
    last = now;
  }
  return last;
}

async function openLesson(ctxOpts) {
  const ctx = await browser.newContext({ storageState: state, ...ctxOpts });
  ctx.setDefaultTimeout(15000);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await page.goto(`${BASE}/app/docs/${docId}?set=${wb}`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /^learn/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.getByRole("button", { name: /start lesson/i }).first().click();
  await page.locator("[data-wb-col]").first().waitFor();
  return { ctx, page, errors };
}

/** Steps the lesson on until it is writing on board `want` (counted from 1), answering any question on the way. */
async function playTo(page, want) {
  for (let step = 0; step < 40; step++) {
    const v = await settled(page);
    if (v.total >= want && v.shown === v.total - 1) return v;
    if (await page.locator('[data-wb-block="__done"]').count()) return v;
    const option = page.locator(".wb-check button").first();
    if ((await page.locator(".wb-check").count()) && (await option.isEnabled().catch(() => false)) && (await page.getByText("Your turn").count())) {
      await option.click().catch(() => {});
      await sleep(1200);
    }
    await page.keyboard.press("ArrowRight");
    await sleep(700);
  }
  return view(page);
}

/** Changes the screen size the way a phone does. Headless Chromium won't resize a phone page's window, so this goes
 * through device emulation, which also fires the page's resize and visualViewport events. */
async function resizer(ctx, page) {
  const cdp = await ctx.newCDPSession(page);
  const resize = (width, height) => cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
  // Playwright's own screenshot puts the page back to its starting size, so pictures go through the same session.
  resize.shot = async (file) => fs.writeFileSync(file, Buffer.from((await cdp.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  return resize;
}

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

// 1. Following the tutor: the screen gets shorter (keyboard opens), then taller again (keyboard closes).
{
  const { ctx, page, errors } = await openLesson(PHONE);
  const resize = await resizer(ctx, page);
  const before = await playTo(page, 3);
  check("phone: the lesson reaches its third board", before.total >= 3 && before.shown >= 2, JSON.stringify(before));
  for (const [label, size] of [
    ["screen gets shorter (keyboard opens)", { width: 390, height: 520 }],
    ["screen gets taller again (keyboard closes)", { width: 390, height: 844 }],
    ["browser bar hides (a little taller)", { width: 390, height: 900 }],
  ]) {
    const prev = await settled(page);
    await resize(size.width, size.height);
    await sleep(400);
    const now = await settled(page);
    // The boards may be laid out again for the new height, so the tutor's board can get a new number; it must still be
    // the board the tutor is writing on (the last one), never Board 1.
    check(`following: ${label} keeps the tutor's board in view`, now.shown === now.total - 1 && now.shown > 0, `before board ${prev.shown + 1} of ${prev.total}, after board ${now.shown + 1} of ${now.total}`);
    check(`following: ${label} leaves the board centred`, now.off <= before.off + 2, `${now.off}px off centre, ${before.off}px before`);
  }
  await resize.shot(path.join(OUT, "following-after-resize.png"));
  // 2. The phone turns sideways and back.
  await resize(844, 390);
  await sleep(400);
  let now = await settled(page);
  // A phone held sideways (Dec 31): the dock moves to the right-hand side so the board has the full height to write in.
  await resize.shot(path.join(OUT, "following-sideways.png"));
  check("following: turning the phone sideways keeps the tutor's board in view", now.shown === now.total - 1 && now.shown > 0, `board ${now.shown + 1} of ${now.total}`);
  const side = await page.evaluate(() => {
    const dock = document.querySelector("[data-wb-dock]")?.getBoundingClientRect();
    const sheets = [...document.querySelectorAll("[data-wb-sheet]")];
    const track = sheets[0]?.parentElement?.getBoundingClientRect();
    // The board nearest the middle of the screen (the one the student is looking at).
    const mid = (track?.left ?? 0) + (track?.width ?? 0) / 2;
    const shown = sheets.slice().sort((a, b) => { const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); return Math.abs(ra.left + ra.width / 2 - mid) - Math.abs(rb.left + rb.width / 2 - mid); })[0];
    const col = shown?.querySelector("[data-wb-col]");
    const writing = shown ? [...shown.querySelectorAll("[data-wb-block] .wb-el, [data-wb-block] [data-wb-math], [data-wb-block] svg")].map((n) => n.getBoundingClientRect()).filter((r) => r.width > 0) : [];
    const overlap = dock ? writing.filter((r) => r.right > dock.left + 1 && r.bottom > dock.top + 1 && r.top < dock.bottom - 1).length : -1;
    return { sideDock: !!document.querySelector("[data-wb-dock-side]"), colH: col?.clientHeight ?? 0, overlap, writing: writing.length, dockH: Math.round(dock?.height ?? 0) };
  });
  check("following: sideways, the dock stands on the right", side.sideDock, JSON.stringify(side));
  check("following: sideways, the board has room to write (a column at least 200 px high)", side.colH >= 200, `${side.colH} px`);
  check("following: sideways, no writing sits under the dock", side.overlap === 0 && side.writing > 0, JSON.stringify(side));
  // A smaller phone sideways (iPhone SE size), then upright again.
  await resize(667, 375);
  await sleep(400);
  now = await settled(page);
  const small = await page.evaluate(() => {
    const dock = document.querySelector("[data-wb-dock]")?.getBoundingClientRect();
    const col = [...document.querySelectorAll("[data-wb-col]")].map((c) => c.getBoundingClientRect()).find((r) => r.left >= 0 && r.right <= innerWidth);
    return { side: !!document.querySelector("[data-wb-dock-side]"), colH: Math.round(col?.height ?? 0), colW: Math.round(col?.width ?? 0), clear: !!dock && !!col && col.right <= dock.left + 1 };
  });
  await resize.shot(path.join(OUT, "following-sideways-small.png"));
  check("following: a small phone sideways also gets the side dock, a usable column, and no writing under the dock", small.side && small.colH >= 180 && small.colW >= 240 && small.clear, JSON.stringify(small));
  check("following: a small phone sideways keeps the tutor's board in view", now.shown === now.total - 1 && now.shown > 0, `board ${now.shown + 1} of ${now.total}`);
  await resize(390, 844);
  await sleep(400);
  now = await settled(page);
  check("following: turning the phone back keeps the tutor's board in view", now.shown === now.total - 1 && now.shown > 0, `board ${now.shown + 1} of ${now.total}`);
  check("following: no errors on the page", errors.length === 0, errors.slice(0, 3).join(" | ").replace(/\s+/g, " ").slice(0, 1500));
  await ctx.close();
}

// 3. Looking back: the student goes back one board by hand, then the screen changes size. The board they chose stays.
{
  const { ctx, page, errors } = await openLesson(PHONE);
  const resize = await resizer(ctx, page);
  const start = await playTo(page, 3);
  const back = start.total - 2;
  // On a phone the board buttons are hidden and the student swipes: a touch on the boards, then the boards scroll.
  await page.evaluate((idx) => {
    const el = document.querySelector(`[data-wb-sheet="${idx}"]`);
    const track = el.parentElement;
    track.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaX: -40 }));
    track.scrollTo({ left: el.offsetLeft - (track.clientWidth - el.clientWidth) / 2, behavior: "auto" });
  }, back);
  await sleep(300);
  let v = await settled(page);
  check("looking back: swiping back shows the board before", v.shown === back, `board ${v.shown + 1} of ${v.total}`);
  // The boards are laid out again for each new size, so the same writing can move to another board number.
  const first = v.keys[0];
  for (const [label, size] of [
    ["screen gets shorter (keyboard opens)", { width: 390, height: 520 }],
    ["screen gets taller again (keyboard closes)", { width: 390, height: 844 }],
  ]) {
    await resize(size.width, size.height);
    await sleep(400);
    v = await settled(page);
    check(`looking back: ${label} keeps the writing they went back to in view (not Board 1, not the tutor's board)`, v.keys.includes(first) && v.shown < v.total - 1, `wanted ${first}, showing board ${v.shown + 1} of ${v.total} with ${v.keys.slice(0, 3).join(", ")}`);
  }
  check("looking back: the Follow tutor button still shows", (await page.getByRole("button", { name: /follow tutor/i }).count()) > 0);
  await resize.shot(path.join(OUT, "looking-back-after-resize.png"));
  check("looking back: no errors on the page", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

await browser.close();
console.log(results.join("\n"));
console.log(problems.length ? `\n${problems.length} FAILED` : `\nall ${results.length} passed`);
process.exit(problems.length ? 1 : 0);
