// How the whiteboard uses its space, like a teacher at a real board: writing fills a column top to bottom, then the
// next column, and the board only turns when the columns are really full. Steps through a full-length lesson
// (5 parts, 13 steps, from the scripted demo model) on a computer and on a phone, checking after every step that
// nothing overlaps or is cut off, and that no board was turned while there was still room for what came next.
//   node tests/e2e/demo-llm.mjs &
//   BASE=http://localhost:3100 OUT=/tmp/board node tests/e2e/board.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp/board";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const PDF = process.env.PDF || "/tmp/cell-respiration.pdf";
const stamp = Date.now().toString(36);
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const problems = [];
const check = (name, ok, detail = "") => {
  results.push(`${ok ? "PASS" : "FAIL"} ${name}${!ok && detail ? ` (${detail})` : ""}`);
  if (!ok) problems.push(name);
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
await register(api.request, { mode: "institution", institutionName: "Board Test School", kind: "school", name: "Lecturer", email: `board-l-${stamp}@example.com`, password: `BoardPass-${stamp}` });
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
await register(stu.request, { mode: "code", code: joinCode, name: "Keza", email: `board-s-${stamp}@example.com`, password: `BoardPass-${stamp}s`, birthYear: 2007 });
await json(stu.request, "POST", "/api/enroll", { code: joinCode });
const state = await stu.storageState();

/** What the board looks like now: per board, its columns' heights and each step's box. */
const measure = (page) =>
  page.evaluate(() => {
    const sheets = [...document.querySelectorAll("[data-wb-sheet]")].map((sheet) => {
      const cols = [...sheet.querySelectorAll("[data-wb-col]")].map((col) => {
        const cr = col.getBoundingClientRect();
        // offsetTop/offsetWidth, not screen boxes: boards the student isn't on are drawn slightly scaled down.
        const blocks = [...col.querySelectorAll(":scope > [data-wb-block]")].map((b) => ({ key: b.dataset.wbBlock, top: b.offsetTop, height: b.offsetHeight, startsSection: b.dataset.wbSection !== undefined }));
        // Anything drawn wider than the column (it would be cut off at the column's edge).
        const wide = [...col.querySelectorAll("*")]
          .filter((n) => n.getBoundingClientRect().width > 0 && !n.closest("[class*=overflow-x-auto]") && n.scrollWidth > col.clientWidth + 2 && getComputedStyle(n).overflowX === "visible")
          .slice(0, 2)
          .map((n) => `${n.tagName.toLowerCase()}.${String(n.className).split(" ").slice(0, 3).join(".")}`);
        return { height: col.clientHeight, scrollH: col.scrollHeight, scrollW: col.scrollWidth, clientW: col.clientWidth, blocks, wide };
      });
      return { cols };
    });
    const body = document.querySelector(".wb-el span.block");
    // Equations must fit their column (they wrap or shrink), with no sideways scroll.
    const mathCut = [...document.querySelectorAll("[data-wb-math]")]
      .filter((n) => n.getBoundingClientRect().width > 0 && n.scrollWidth > n.clientWidth + 2)
      .map((n) => `${n.textContent.slice(0, 30)} (${n.scrollWidth}px in ${n.clientWidth}px)`);
    // Diagrams: labels whole (no "…") and drawn at a readable size.
    const diagrams = [...document.querySelectorAll("[data-wb-diagram] svg")]
      .filter((svg) => svg.getBoundingClientRect().width > 0 && svg.closest("[data-wb-sheet]")?.getBoundingClientRect().width)
      .map((svg) => ({
        textPx: (19 * svg.getBoundingClientRect().width) / (svg.viewBox.baseVal.width || 1) / (svg.closest("[data-wb-sheet]").getBoundingClientRect().width / svg.closest("[data-wb-sheet]").offsetWidth || 1),
        cut: [...svg.querySelectorAll("tspan")].some((t) => t.textContent.includes("…")),
        overflow: svg.getBoundingClientRect().width > svg.parentElement.getBoundingClientRect().width + 2,
      }));
    return { sheets, bodyFont: body ? parseFloat(getComputedStyle(body).fontSize) : null, mathCut, diagrams };
  });

/** Checks after a step: no overlap, nothing cut off sideways, and no board turned early. */
function layoutProblems(m) {
  const out = [];
  for (const c of m.mathCut ?? []) out.push(`an equation is cut off: ${c}`);
  for (const d of m.diagrams ?? []) {
    if (d.cut) out.push("a diagram label is cut short");
    if (d.overflow) out.push("a diagram is wider than its column");
    if (d.textPx < 15) out.push(`diagram labels are drawn too small (${d.textPx.toFixed(1)}px)`);
  }
  m.sheets.forEach((s, si) => {
    s.cols.forEach((c, ci) => {
      if (c.scrollW > c.clientW + 2) out.push(`board ${si + 1} column ${ci + 1} is wider than the column (${c.wide.join(", ")})`);
      for (let i = 1; i < c.blocks.length; i++) {
        const a = c.blocks[i - 1], b = c.blocks[i];
        if (b.top < a.top + a.height - 1) out.push(`board ${si + 1} column ${ci + 1}: ${b.key} overlaps ${a.key}`);
      }
      // A column only runs past its bottom when it holds a single step taller than the column.
      if (c.scrollH > c.height + 4 && c.blocks.length > 1) out.push(`board ${si + 1} column ${ci + 1} overflows with ${c.blocks.length} steps (column ${c.height}px, writing ${c.scrollH}px: ${c.blocks.map((b) => `${b.key} ${b.height}`).join(", ")})`);
    });
    const next = m.sheets[si + 1];
    if (!next) return;
    const last = [...s.cols].reverse().find((c) => c.blocks.length);
    const first = next.cols.find((c) => c.blocks.length)?.blocks[0];
    if (!last || !first) return;
    const used = last.blocks.reduce((n, b) => n + b.height, 0);
    const room = last.height - used;
    const emptyCols = s.cols.filter((c) => !c.blocks.length).length;
    if (emptyCols) out.push(`board ${si + 1} turned with ${emptyCols} empty column(s)`);
    // Lower in a column, a new part also draws a divider line above its title (about 40px).
    // A question card is placed with room kept under it for the note that explains the answer.
    const need = first.height + (first.startsSection ? 40 : 0) + (first.key.endsWith("/check") ? 96 : 0);
    if (!emptyCols && need <= room && !(first.startsSection && room < last.height * 0.32)) out.push(`board ${si + 1} turned with ${Math.round(room)}px free, enough for ${first.key} (${first.height}px; column ${last.height}px: ${last.blocks.map((b) => `${b.key} ${b.height}`).join(", ")})`);
  });
  return out;
}

async function play(label, ctxOpts, expect) {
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
  const seen = [];
  let boards = 1;
  let shots = 0;
  for (let step = 0; step < 40; step++) {
    await sleep(900);
    const doneCard = await page.locator('[data-wb-block="__done"]').count();
    const m = await measure(page);
    for (const p of layoutProblems(m)) if (!seen.includes(p)) seen.push(p);
    if (m.sheets.length > boards) {
      boards = m.sheets.length;
    }
    if (doneCard) break;
    // Answer a question if the lesson waits on one, else go to the next step.
    const option = page.locator(".wb-check button").first();
    if (await page.locator(".wb-check").count() && await option.isEnabled().catch(() => false) && (await page.getByText("Your turn").count())) {
      await option.click().catch(() => {});
      // Like a student: read the answer note before going on.
      await sleep(1500);
    }
    await page.keyboard.press("ArrowRight");
  }
  await sleep(1200);
  const final = await measure(page);
  for (const p of layoutProblems(final)) if (!seen.includes(p)) seen.push(p);
  check(`${label}: the lesson plays to the end`, (await page.locator('[data-wb-block="__done"]').count()) === 1);
  check(`${label}: no writing overlaps, overflows or is cut off, and no board turns while there is room`, seen.length === 0, seen.slice(0, 3).join("; "));
  const used = final.sheets.length;
  check(`${label}: ${used} boards for 5 parts (at most ${expect.maxBoards})`, used <= expect.maxBoards);
  check(`${label}: columns per board ${final.sheets[0].cols.length} (expected ${expect.cols})`, final.sheets[0].cols.length === expect.cols);
  check(`${label}: body text is at least ${expect.font}px`, (final.bodyFont ?? 0) >= expect.font, String(final.bodyFont));
  // A picture of every board, going back through them with the board buttons.
  for (let i = 0; i < used; i++) {
    await page.evaluate((idx) => {
      const track = document.querySelector("[data-wb-sheet]")?.parentElement;
      const el = document.querySelector(`[data-wb-sheet="${idx}"]`);
      if (track && el) track.scrollTo({ left: el.offsetLeft - (track.clientWidth - el.clientWidth) / 2, behavior: "auto" });
    }, i);
    await sleep(500);
    await page.screenshot({ path: path.join(OUT, `${label}-board-${i + 1}.png`) });
    shots++;
  }
  check(`${label}: no errors on the page`, errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
  return shots;
}

await play("computer", { viewport: { width: 1440, height: 900 } }, { maxBoards: 4, cols: 2, font: 17 });
// The lesson has a long worked equation and a tall diagram with long labels (Dec 31), so a 720px-high laptop needs one more board.
await play("laptop", { viewport: { width: 1280, height: 720 } }, { maxBoards: 6, cols: 2, font: 17 });
await play("phone", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, { maxBoards: 9, cols: 1, font: 17 });
await play("wide phone", { viewport: { width: 500, height: 900 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, { maxBoards: 9, cols: 1, font: 17 });

await browser.close();
console.log(results.join("\n"));
console.log(problems.length ? `\n${problems.length} FAILED` : `\nall ${results.length} passed`);
process.exit(problems.length ? 1 : 0);
