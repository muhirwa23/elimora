// Browser test: the labs on touch screens. Labs open on a laptop, desktop or tablet, never on a phone (Muhirwa,
// Dec 31). Part 1-3: the spreadsheet and code labs on an Android tablet, with a slow CPU (4x) and typing the way an
// on-screen keyboard does (text arrives without key presses). While a cell or the code box is focused, the keyboard
// takes ~400 px of the screen (Android's "resizes-content"): the lab must stay where it is, keep what the student
// typed and keep the focus. Part 4: on a phone the same lesson shows a short note in each lab's place, opens no lab,
// downloads no Python, tells the server nothing about labs, and carries on to the end.
//   BASE=http://localhost:3100 OUT=/tmp/labs-phone node tests/e2e/labs-phone.mjs
// NET=4g or NET=3g adds a slow network (Python download measured); LESSON=deepseek also runs the DeepSeek-style lesson.
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/labs-phone";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const stamp = Date.now().toString(36);
fs.mkdirSync(OUT, { recursive: true });
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const problems = [];
const check = (name, ok, detail = "") => {
  results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) problems.push(name);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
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

// The tablet the labs are tried on (labs open here), and the phone they don't open on.
const TABLET = {
  viewport: { width: 800, height: 1280 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};
const PHONE = {
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2.6,
  isMobile: true,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
};
const KEYBOARD = 400;

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
async function person(body, ip, opts = {}) {
  const ctx = await browser.newContext(opts);
  ctx.setDefaultTimeout(20000);
  await ctx.route(/\/api\//, (r) => r.continue({ headers: { ...r.request().headers(), "x-forwarded-for": ip } }));
  const hdr = { origin: BASE, "x-forwarded-for": ip };
  const em = body.email;
  const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: "Phone Lab", password: `LabPass-${stamp}`, ...body }, headers: hdr });
  if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
  await sleep(500);
  await ctx.request.get(BASE + mailLink(em).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0, headers: hdr });
  const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: em, password: `LabPass-${stamp}` }, headers: hdr });
  if (!s.ok()) throw new Error(`sign in ${s.status()}`);
  const call = async (method, p, data) => {
    const res = await ctx.request.fetch(BASE + p, { method, data, headers: hdr });
    return res.json().catch(() => ({}));
  };
  return { ctx, em, call };
}

const lecturer = await person({ mode: "institution", institutionName: `Phone Lab College ${stamp}`, kind: "university", email: `plab-l-${stamp}@example.com` }, "198.51.100.50");
if (!process.env.SERVER_MODEL) await lecturer.call("PUT", "/api/admin/provider", { name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "Demo" }], defaultModel: "demo", embeddingModel: "demo-embed" });
const space = await lecturer.call("POST", "/api/spaces", { name: "Phone labs" });
const code = (await lecturer.call("GET", `/api/spaces/${space.id}`)).space.joinCode;
const makeLesson = async (title, text) => {
  const d = await lecturer.call("POST", `/api/spaces/${space.id}/documents`, { kind: "text", title, text });
  await until(async () => q(`select status from documents where id='${d.id}'`) === "ready");
  const set = (await lecturer.call("POST", `/api/documents/${d.id}/study-sets`, { kind: "whiteboard" })).id;
  await until(async () => q(`select status from study_sets where id='${set}'`) === "ready", 90000);
  return { doc: d, wb: set, stored: JSON.parse(q(`select content::text from study_sets where id='${set}'`) || "{}") };
};
const sheetLesson = await makeLesson("Lab practice: lines and budgets", "A straight line is y = mx + c. ".repeat(6) + "A budget lists costs and adds them up. ".repeat(6));
const codeLesson = await makeLesson("Lab practice: code", "A function in code returns a value. ".repeat(6) + "A Monte Carlo simulation uses random tries. ".repeat(4));
const dsLesson = process.env.LESSON === "deepseek" || process.env.LESSON === "all" ? await makeLesson("Lab practice: deepseek style", "A budget lists costs and adds them up. ".repeat(6) + "A function in Python returns a value. ".repeat(6)) : null;

const student = await person({ mode: "personal", email: `plab-s-${stamp}@example.com` }, "198.51.100.51", TABLET);
await student.call("POST", "/api/spaces/join", { code });
// PLAY=http://localhost:3101: the lessons are made on BASE, and the student plays them on a second server (a copy of
// the app with a change to try), signed in there.
const PLAY = process.env.PLAY || BASE;
if (PLAY !== BASE) {
  const s = await student.ctx.request.post(`${PLAY}/api/auth/sign-in/email`, { data: { email: student.em, password: `LabPass-${stamp}` }, headers: { origin: PLAY, "x-forwarded-for": "198.51.100.51" } });
  if (!s.ok()) throw new Error(`sign in on ${PLAY}: ${s.status()}`);
}
const page = await student.ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/i.test(m.text()) && errors.push(m.text()));
const cdp = await student.ctx.newCDPSession(page);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
// NET=4g: about 9 Mbit/s, 150 ms. NET=3g: a weak signal, about 1.6 Mbit/s down, 300 ms.
const NETS = {
  "4g": { offline: false, latency: 150, downloadThroughput: (9 * 1024 * 1024) / 8, uploadThroughput: (3 * 1024 * 1024) / 8 },
  "3g": { offline: false, latency: 300, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (0.75 * 1024 * 1024) / 8 },
};
if (NETS[process.env.NET]) await cdp.send("Network.emulateNetworkConditions", NETS[process.env.NET]);
const pyodideGets = [];
page.on("request", (r) => r.url().includes("/pyodide/") && pyodideGets.push(r.url()));
const shot = (name) => page.screenshot({ path: path.join(OUT, name) });

// The keyboard comes up: the screen loses ~300 px (Android's resizes-content, also what most in-app browsers do).
const screenHeight = (height) => cdp.send("Emulation.setDeviceMetricsOverride", { width: TABLET.viewport.width, height, deviceScaleFactor: TABLET.deviceScaleFactor, mobile: true });
// KB=0 leaves the screen size alone (Chrome's own default on Android, "resizes-visual", only pans the page).
const KB = process.env.KB !== "0";
const keyboardUp = () => (KB ? screenHeight(TABLET.viewport.height - KEYBOARD) : Promise.resolve());
const keyboardDown = () => (KB ? screenHeight(TABLET.viewport.height) : Promise.resolve());
// Marks the focused element so we can tell if it was thrown away and drawn again (which also closes the keyboard).
const markFocused = () => page.evaluate(() => { const el = document.activeElement; if (el) el.dataset.probe = "1"; return el?.tagName ?? ""; });
const sameFocused = () => page.evaluate(() => document.activeElement?.dataset?.probe === "1");
// The field with the focus, by its label (still right if the lab was drawn again and put the focus back).
const focusedLabel = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
// Phone keyboards send text as input events, without key presses for each letter; Enter is a key.
const phoneType = async (text) => {
  for (const [i, line] of text.split("\n").entries()) {
    if (i > 0) await page.keyboard.press("Enter");
    for (const chunk of line.match(/.{1,4}/g) ?? []) {
      await page.keyboard.insertText(chunk);
      await sleep(30);
    }
  }
};
const liveLab = (kind, n = 0) => page.locator(`[data-testid="lab-card"][data-lab-kind="${kind}"]`).nth(n);
const visibleIn = (loc) =>
  loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const vv = window.visualViewport;
    const h = vv ? vv.height : window.innerHeight;
    // Nothing that floats over the board (the dock, captions) sits on the element's middle.
    const top = document.elementFromPoint(r.left + r.width / 2, Math.min(h - 1, r.top + Math.min(r.height / 2, 20)));
    return { inView: r.top >= -1 && r.bottom <= h + 1 && r.left >= -1 && r.right <= window.innerWidth + 1, covered: !!top && !el.contains(top) && top !== el, top: top?.className?.toString().slice(0, 60) ?? "" };
  });

/* ------------------------------------------------------------------ */
/* 1. Spreadsheet lab                                                  */
/* ------------------------------------------------------------------ */
await page.goto(`${PLAY}/app/docs/${sheetLesson.doc.id}?set=${sheetLesson.wb}`);
await page.getByRole("button", { name: /start lesson/i }).first().tap();
check("tablet: the lesson reaches the graph lab", await until(async () => (await liveLab("graph").getByRole("button", { name: "Skip" }).count()) > 0, 120000));
await liveLab("graph").getByRole("button", { name: "Skip" }).tap();
const sheetUp = await until(async () => (await liveLab("sheet").getByRole("button", { name: "Check" }).count()) > 0, 120000);
check("tablet: the lesson carries on to the spreadsheet lab", sheetUp);
await sleep(1500);
const sh = liveLab("sheet");
await shot("01-sheet-live.png");
const fitsW = await sh.evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth + 1);
check("tablet: the sheet lab fits the screen's width", fitsW);
const cellBox = await sh.getByLabel("Cell B6").boundingBox();
check("tablet: sheet cells are easy to tap (at least 44 px tall)", (cellBox?.height ?? 0) >= 43.5, `${Math.round(cellBox?.height ?? 0)} px`);
const im = await sh.getByLabel("Cell B6").getAttribute("inputmode");
check("tablet: an empty task cell opens a keyboard that has = and brackets (no numbers-only keypad)", im !== "numeric" && im !== "decimal", String(im));
const cap = await sh.getByLabel("Cell B6").getAttribute("autocapitalize");
check("tablet: the keyboard doesn't capitalise or correct formulas", cap === "off", String(cap));

await sh.getByLabel("Cell B6").scrollIntoViewIfNeeded();
await sh.getByLabel("Cell B6").tap();
check("tablet: one tap on a cell starts editing it", await sh.getByLabel("Cell B6").evaluate((el) => el === document.activeElement));
await markFocused();
await phoneType("=sum(");
await keyboardUp();
await sleep(1200);
check("tablet: with the keyboard up, the board doesn't draw the cell again (which closes a real keyboard)", await sameFocused());
check("tablet: with the keyboard up, the focus is still in the cell", (await focusedLabel()) === "Cell B6", await focusedLabel());
await shot("02-sheet-keyboard.png");
await phoneType("B2:B5)");
await sleep(500);
check("tablet: typing with the keyboard up keeps the focus", (await focusedLabel()) === "Cell B6", await focusedLabel());
const typed = await sh.getByLabel("Cell B6").inputValue().catch(() => "");
check("tablet: what the student typed is kept", typed === "=sum(B2:B5)", typed);
const cellVis = await visibleIn(sh.getByLabel("Cell B6"));
check("tablet: the cell being typed in is on screen above the keyboard", cellVis.inView, JSON.stringify(cellVis));
await keyboardDown();
await sleep(1000);
check("tablet: closing the keyboard keeps what was typed", (await sh.getByLabel("Cell B6").inputValue().catch(() => "")) === "=sum(B2:B5)" || (await sh.getByLabel("Cell B6").inputValue().catch(() => "")) === "97,000");
await sh.getByLabel("Cell A1").tap();
const total = await sh.getByLabel("Cell B6").inputValue().catch(() => "");
check("tablet: a lowercase formula works out the total", total === "97,000", total);
check("tablet: the answer box takes the cell's value", (await sh.getByLabel("Your answer").inputValue().catch(() => "")) === "97000");
const chk = sh.getByRole("button", { name: "Check" });
await chk.scrollIntoViewIfNeeded();
const chkVis = await visibleIn(chk);
check("tablet: the Check button is on screen and not covered by the dock or captions", chkVis.inView && !chkVis.covered, JSON.stringify(chkVis));
await chk.tap();
check("tablet: tapping Check marks the right sheet answer right", await until(async () => (await sh.locator('[data-lab-outcome="right"]').count()) > 0, 8000));
await shot("03-sheet-right.png");

/* ------------------------------------------------------------------ */
/* 2. Code labs (JavaScript, then Python)                              */
/* ------------------------------------------------------------------ */
await page.goto(`${PLAY}/app/docs/${codeLesson.doc.id}?set=${codeLesson.wb}`);
await page.getByRole("button", { name: /start lesson/i }).first().tap();
check("tablet: the lesson reaches the JavaScript lab", await until(async () => (await liveLab("code").getByRole("button", { name: "Run" }).count()) > 0, 120000));
await sleep(1500);
const js = liveLab("code");
const box = js.getByLabel("Your code");
await box.scrollIntoViewIfNeeded();
await box.tap();
await markFocused();
await keyboardUp();
await sleep(1200);
check("tablet: the code box isn't drawn again when the keyboard comes up", await sameFocused());
check("tablet: the code box keeps the focus when the keyboard comes up", (await focusedLabel()) === "Your code", await focusedLabel());
await page.keyboard.press("Control+A");
await phoneType("function add(a, b) {\nreturn a + b;\n}");
await sleep(400);
check("tablet: typing code with the keyboard up keeps the focus", (await focusedLabel()) === "Your code", await focusedLabel());
await shot("04-js-keyboard.png");
await keyboardDown();
await sleep(800);
const jsCode = await box.inputValue().catch(() => "");
check("tablet: the typed code is kept after the keyboard closes", /return a \+ b/.test(jsCode), JSON.stringify(jsCode.slice(0, 60)));
const run = js.getByRole("button", { name: "Run" });
await run.scrollIntoViewIfNeeded();
await run.tap();
check("tablet: tapping Run passes both JavaScript tests", await until(async () => (await js.locator('[data-pass="true"]').count()) === 2, 20000));
await js.getByRole("button", { name: /Done, carry on|Move on/ }).tap();

const py = liveLab("code", 1);
check("tablet: the lesson reaches the Python lab", await until(async () => (await py.getByRole("button", { name: "Run" }).count()) > 0, 120000));
await sleep(1500);
const pbox = py.getByLabel("Your code");
await pbox.scrollIntoViewIfNeeded();
await pbox.tap();
await markFocused();
await keyboardUp();
await sleep(1200);
check("tablet: the Python box keeps the focus when the keyboard comes up", (await focusedLabel()) === "Your code", await focusedLabel());
await page.keyboard.press("Control+A");
// No spaces typed: a new line after ":" is indented for the student (phones have no Tab key).
await phoneType("def square(n):\nreturn n * n");
await sleep(400);
check("tablet: a new line after ':' is indented by itself", (await pbox.inputValue()) === "def square(n):\n    return n * n", JSON.stringify(await pbox.inputValue()));
await keyboardDown();
// The board settles after the keyboard closes (longer on a slow phone); a student looks before tapping.
await sleep(2500);
const pyRun = py.getByRole("button", { name: "Run" });
await pyRun.scrollIntoViewIfNeeded();
await sleep(300);
const tPy = Date.now();
await pyRun.tap();
// The run itself started: the button shows it is busy, or results came (the progress line alone can be the
// download started ahead of time when the lab appeared).
const started = () => until(async () => (await pyRun.isDisabled()) || (await py.locator("[data-pass]").count()) > 0 || (await py.getByTestId("code-result").count()) > 0, 5000, 100);
const firstTap = await started();
check("tablet: one tap on Run starts Python", firstTap, firstTap ? "" : "the first tap did nothing");
if (!firstTap) await pyRun.tap(); // carry on to check the download itself
const loadingShown = await until(async () => (await py.getByRole("status").count()) > 0 || (await py.locator('[data-pass]').count()) > 0, 8000, 200);
check("tablet: Python shows that it is getting ready (no silent spinner)", loadingShown);
await shot("05-python-loading.png");
const pyOk = await until(async () => (await py.locator('[data-pass="true"]').count()) === 2, 180000, 500);
const pyOut = await py.getByTestId("code-result").innerText().catch(() => "");
check("tablet: Python loads on a slow phone and both tests pass", pyOk, `${Date.now() - tPy} ms; ${pyOut.replace(/\n/g, " / ").slice(0, 160)}`);
await shot("06-python-done.png");
await pyRun.tap();
const tPy2 = Date.now();
await sleep(300);
const second = await until(async () => (await py.locator('[data-pass="true"]').count()) === 2 && !(await pyRun.isDisabled()), 30000, 200);
check("tablet: a second Python run is quick", second && Date.now() - tPy2 < 15000, `${Date.now() - tPy2} ms`);

// After a reload Python comes from the phone's own store: none of its 13 MB is downloaded again.
{
  const wasmGets = () => pyodideGets.filter((u) => u.endsWith("pyodide.asm.wasm")).length;
  check("tablet: Python's files were downloaded once", wasmGets() === 1, `${wasmGets()} downloads of pyodide.asm.wasm`);
  const before = pyodideGets.length;
  await page.goto(`${PLAY}/app/docs/${codeLesson.doc.id}?set=${codeLesson.wb}`);
  await page.getByRole("button", { name: /start lesson/i }).first().tap();
  await until(async () => (await liveLab("code").getByRole("button", { name: "Run" }).count()) > 0, 120000);
  await liveLab("code").getByRole("button", { name: "Skip" }).tap();
  const py2 = liveLab("code", 1);
  await until(async () => (await py2.getByRole("button", { name: "Run" }).count()) > 0, 120000);
  await py2.getByLabel("Your code").fill("def square(n):\n    return n * n\n");
  const t = Date.now();
  await py2.getByRole("button", { name: "Run" }).tap();
  const ok = await until(async () => (await py2.locator('[data-pass="true"]').count()) === 2, 120000, 300);
  check("tablet: after a reload Python runs without downloading anything again", ok && pyodideGets.length === before, `${pyodideGets.length - before} requests, ready in ${Date.now() - t} ms`);
}

/* ------------------------------------------------------------------ */
/* 3. A lesson written the way DeepSeek writes labs                    */
/* ------------------------------------------------------------------ */
if (dsLesson) {
  const dsLabs = (dsLesson.stored.sections ?? []).flatMap((s) => s.steps.filter((st) => st.lab).map((st) => st.lab));
  check("deepseek: both labs survive the lesson check", dsLabs.map((l) => l.kind).join(",") === "sheet,code", dsLabs.map((l) => l.kind).join(","));
  await page.goto(`${PLAY}/app/docs/${dsLesson.doc.id}?set=${dsLesson.wb}`);
  await page.getByRole("button", { name: /start lesson/i }).first().tap();
  check("deepseek: the lesson reaches the sheet lab", await until(async () => (await liveLab("sheet").getByRole("button", { name: "Check" }).count()) > 0, 120000));
  await sleep(1200);
  const ds = liveLab("sheet");
  const taskCell = dsLabs[0]?.task?.cell ?? "B6";
  await ds.getByLabel(`Cell ${taskCell}`).tap();
  await phoneType("=Sum(b2:b5)");
  await ds.getByLabel("Cell A1").tap();
  const dsAns = await ds.getByLabel("Your answer").inputValue().catch(() => "");
  await ds.getByRole("button", { name: "Check" }).tap();
  check("deepseek: the right formula is marked right", await until(async () => (await ds.locator('[data-lab-outcome="right"]').count()) > 0, 8000), dsAns);
  await shot("07-deepseek-sheet.png");
  const dpy = liveLab("code");
  check("deepseek: the lesson reaches the Python lab", await until(async () => (await dpy.getByRole("button", { name: "Run" }).count()) > 0, 120000));
  const starter = await dpy.getByLabel("Your code").inputValue();
  check("deepseek: the starter has no code fence or Windows line ends", !/```|\r/.test(starter), JSON.stringify(starter.slice(0, 80)));
  await dpy.getByLabel("Your code").tap();
  await page.keyboard.press("Control+A");
  await phoneType("def total_cost(prices):\nreturn sum(prices)");
  await dpy.getByRole("button", { name: "Run" }).tap();
  const dsPass = await until(async () => (await dpy.locator("[data-pass]").count()) > 0 && (await dpy.locator('[data-pass="false"]').count()) === 0, 180000, 500);
  const dsOut = await dpy.getByTestId("code-result").innerText().catch(() => "");
  check("deepseek: right code passes every test (assert lines, printed output)", dsPass, dsOut.replace(/\n/g, " / ").slice(0, 200));
  await shot("08-deepseek-python.png");
}

check("tablet: no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));

/* ------------------------------------------------------------------ */
/* 4. On a phone: no labs, a note in their place, the lesson goes on  */
/* ------------------------------------------------------------------ */
{
  const phone = await browser.newContext({ ...PHONE, storageState: await student.ctx.storageState() });
  phone.setDefaultTimeout(20000);
  await phone.route(/\/api\//, (r) => r.continue({ headers: { ...r.request().headers(), "x-forwarded-for": "198.51.100.52" } }));
  const pp = await phone.newPage();
  const perr = [];
  pp.on("pageerror", (e) => perr.push(e.message));
  pp.on("console", (m) => m.type() === "error" && !/Failed to load resource/i.test(m.text()) && perr.push(m.text()));
  const labPosts = [];
  const python = [];
  pp.on("request", (r) => {
    if (/\/api\/study-sets\/[^/]+\/lab/.test(r.url()) && r.method() === "POST") labPosts.push(r.url());
    if (r.url().includes("/pyodide/")) python.push(r.url());
  });
  for (const [name, lesson, labs] of [["spreadsheet lesson", sheetLesson, 2], ["code lesson", codeLesson, 2]]) {
    await pp.goto(`${PLAY}/app/docs/${lesson.doc.id}?set=${lesson.wb}`);
    await pp.getByRole("button", { name: /start lesson/i }).first().tap();
    await pp.locator("[data-wb-col]").first().waitFor();
    // Step through to the end like a student: answer any quick question, then Next.
    const ended = await until(async () => {
      if (await pp.locator('[data-wb-block="__done"]').count()) return true;
      const option = pp.locator(".wb-check button").first();
      if ((await pp.locator(".wb-check").count()) && (await option.isEnabled().catch(() => false)) && (await pp.getByText("Your turn").count())) await option.tap().catch(() => {});
      await pp.keyboard.press("ArrowRight");
      return false;
    }, 240000, 1200);
    const notes = await pp.locator("[data-wb-lab-phone]").count();
    check(`phone: the ${name} plays to the end without stopping at a lab`, ended);
    check(`phone: the ${name} shows a note in place of each lab (${notes} of ${labs})`, notes === labs);
    check(`phone: the ${name} opens no lab`, (await pp.locator('[data-testid="lab-card"]').count()) === 0);
    const note = notes ? await pp.locator("[data-wb-lab-phone]").first().innerText() : "";
    check(`phone: the note says where the lab opens`, /laptop, desktop or tablet/i.test(note), note.slice(0, 120));
    await pp.locator("[data-wb-lab-phone]").first().scrollIntoViewIfNeeded().catch(() => {});
    await pp.screenshot({ path: path.join(OUT, `09-phone-${name.split(" ")[0]}-note.png`) });
  }
  check("phone: nothing about labs is sent to the server (so nothing counts in mastery)", labPosts.length === 0, labPosts.slice(0, 2).join(", "));
  check("phone: Python is never downloaded", python.length === 0, `${python.length} requests`);
  check("phone: no page errors", perr.length === 0, perr.slice(0, 3).join(" | "));
  await phone.close();
}

await browser.close();
console.log(problems.length ? `\n${problems.length} FAILED of ${results.length}` : `\nall ${results.length} passed`);
process.exit(problems.length ? 1 : 0);
