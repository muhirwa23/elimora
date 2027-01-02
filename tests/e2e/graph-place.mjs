// Browser test: points students drag on the graph lab (guide 06). A lesson with an impossible place task is kept
// without it; on a tablet the student drags P by touch, gets an exact message in code, asks about their graph (the
// tutor's first hint gives the answer away and is caught), moves P with the arrow keys to a root, then makes a slope.
// The server decides right or wrong from the positions and ignores a browser "right"; the class view counts the
// most common wrong spot.   BASE=http://localhost:3100 OUT=/tmp/graph-place node tests/e2e/graph-place.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/graph-place";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const stamp = Date.now().toString(36);
fs.mkdirSync(OUT, { recursive: true });
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failed++;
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
const TABLET = {
  viewport: { width: 800, height: 1280 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
async function person(body, ip, device = { viewport: { width: 1280, height: 900 } }) {
  const ctx = await browser.newContext(device);
  ctx.setDefaultTimeout(15000);
  await ctx.route(/\/api\//, (r) => r.continue({ headers: { ...r.request().headers(), "x-forwarded-for": ip } }));
  const hdr = { origin: BASE, "x-forwarded-for": ip };
  const em = body.email;
  const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: "Graph Person", password: `GraphPass-${stamp}`, ...body }, headers: hdr });
  if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
  await sleep(500);
  await ctx.request.get(BASE + mailLink(em).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0, headers: hdr });
  const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: em, password: `GraphPass-${stamp}` }, headers: hdr });
  if (!s.ok()) throw new Error(`sign in ${s.status()}`);
  const call = async (method, p, data) => {
    const res = await ctx.request.fetch(BASE + p, { method, data, headers: hdr, failOnStatusCode: false });
    return { status: res.status(), body: await res.json().catch(() => ({})) };
  };
  return { ctx, em, call };
}

const lecturer = await person({ mode: "institution", institutionName: `Graph College ${stamp}`, kind: "university", email: `gp-l-${stamp}@example.com` }, "198.51.100.60");
if (!process.env.SERVER_MODEL) await lecturer.call("PUT", "/api/admin/provider", { name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "Demo" }], defaultModel: "demo", embeddingModel: "demo-embed" });
const space = (await lecturer.call("POST", "/api/spaces", { name: "Functions" })).body;
const code = (await lecturer.call("GET", `/api/spaces/${space.id}`)).body.space.joinCode;
const d = (await lecturer.call("POST", `/api/spaces/${space.id}/documents`, { kind: "text", title: "Lab practice: place", text: "A root is where a curve crosses zero. ".repeat(6) + "The slope is rise over run. ".repeat(6) })).body;
await until(async () => q(`select status from documents where id='${d.id}'`) === "ready");
const wb = (await lecturer.call("POST", `/api/documents/${d.id}/study-sets`, { kind: "whiteboard" })).body.id;
await until(async () => q(`select status from study_sets where id='${wb}'`) === "ready", 90000);
const stored = JSON.parse(q(`select content::text from study_sets where id='${wb}'`));
const labs = stored.sections.flatMap((s, si) => s.steps.flatMap((st, ti) => (st.lab ? [{ ...st.lab, step: `s${si}-${ti}` }] : [])));
check("a lab whose place task has no answer inside the graph is left out", labs.length === 2 && !labs.some((l) => l.title === "No root"), labs.map((l) => l.title).join(", "));
check("the kept labs have their movable points and place tasks", labs[0]?.task?.place?.kind === "root" && labs[0]?.points?.[0]?.move === "onCurve" && labs[1]?.task?.place?.kind === "slopeIs");
check("a place task's formulas can't be edited (the server checks against the lesson's)", labs[0]?.editable === false);

const student = await person({ mode: "personal", email: `gp-s-${stamp}@example.com` }, "198.51.100.61", TABLET);
await student.call("POST", "/api/spaces/join", { code });
const page = await student.ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (r) => r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`));
await page.goto(`${BASE}/app/docs/${d.id}?set=${wb}`);
await page.getByRole("button", { name: /start lesson/i }).first().click();
const lab = page.locator('[data-testid="lab-card"][data-lab-kind="graph"]');
check("on a tablet the lesson stops at the graph lab", await until(async () => (await lab.first().getByRole("button", { name: "Check" }).count()) > 0, 90000));
const g = lab.first();
const P = g.locator('[data-point="P"]');
check("P is a labelled control for screen readers", /^Point P at 0\.5, -3\.75/.test((await P.getAttribute("aria-label")) ?? ""), await P.getAttribute("aria-label"));
const hit = await P.locator("circle").first().boundingBox();
check("P's touch target is at least 44 px", hit && hit.width >= 44 && hit.height >= 44, hit ? `${Math.round(hit.width)} px` : "none");
check("the readings follow P", /P = \(0\.5, -3\.75\)/.test(await g.getByLabel("Readings").innerText()) && /f\(0\.5\) = -3\.75/.test(await g.getByLabel("Readings").innerText()));

// Drag P by touch to x = 1.5 (a wrong spot).
const svg = g.locator(`svg[role="group"]`).first();
const toScreen = async (x, y, xr, yr) => {
  const vb = (await svg.getAttribute("viewBox")).split(" ").map(Number);
  const rect = await svg.boundingBox();
  const [W, H] = [vb[2], vb[3]];
  const px = 34 + ((x - xr[0]) / (xr[1] - xr[0])) * (W - 68);
  const py = H - 34 - ((y - yr[0]) / (yr[1] - yr[0])) * (H - 68);
  return { cx: rect.x + (px * rect.width) / W, cy: rect.y + (py * rect.height) / H };
};
const start = await P.locator("circle").nth(1).boundingBox();
const to = await toScreen(1.5, -3.75, [-1.5, 5], [-5, 8]);
if (process.env.DEBUG_DRAG) {
  await page.evaluate(() => { window.__moves = []; document.addEventListener("pointermove", (e) => window.__moves.push([e.clientX, e.clientY, e.pointerType, e.target.tagName]), true); document.addEventListener("pointerdown", (e) => window.__moves.push(["down", e.clientX, e.clientY, e.target.tagName]), true); });
  console.log("DEBUG", JSON.stringify({ start, to, rect: await svg.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height, el.getAttribute("viewBox")]; }), bb: await svg.boundingBox() }));
}
// A real touch, through the browser's own input (pointer events of type "touch").
const cdp = await student.ctx.newCDPSession(page);
const sx0 = start.x + start.width / 2, sy0 = start.y + start.height / 2;
await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: sx0, y: sy0 }] });
for (let i = 1; i <= 8; i++) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: sx0 + ((to.cx - sx0) * i) / 8, y: sy0 + ((to.cy - sy0) * i) / 8 }] });
  await sleep(30);
}
await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
await sleep(200);
if (process.env.DEBUG_DRAG) console.log("MOVES", JSON.stringify(await page.evaluate(() => window.__moves)));
const afterDrag = (await P.getAttribute("aria-label")) ?? "";
check("dragging by touch moves P along the curve, snapped", /^Point P at 1\.5, -3\.75/.test(afterDrag), afterDrag);
await g.getByRole("button", { name: "Check" }).click();
const fb = g.locator("[data-place-feedback]");
check("a wrong spot gets an exact message built in code", (await fb.innerText().catch(() => "")) === "At x = 1.5, f(x) is -3.75, not 0 yet.", await fb.innerText().catch(() => ""));
await page.screenshot({ path: path.join(OUT, "01-wrong-spot-tablet.png") });

// Ask about my graph: the demo tutor's first hint gives the answer away; the app catches it and asks again.
const uid = q(`select id from users where email='${student.em}'`);
const hintsBefore = Number(q(`select count(*) from ai_usage where user_id='${uid}' and purpose='whiteboard:graph_hint'`));
await g.getByRole("button", { name: "Ask about my graph" }).click();
check("Ask about my graph gives a hint", await until(async () => (await g.locator("[data-graph-hint]").count()) > 0, 30000));
const hint = await g.locator("[data-graph-hint]").innerText();
check("…about the student's own point", /x = 1\.5/.test(hint), hint);
check("…that doesn't give the answer away", !/x = 3\b/.test(hint) && !/\(3,/.test(hint), hint);
check("…because the first hint did and was asked again", Number(q(`select count(*) from ai_usage where user_id='${uid}' and purpose='whiteboard:graph_hint'`)) - hintsBefore === 2);

// The server ignores a browser "right" for a wrong spot.
const lie = await student.call("POST", `/api/study-sets/${wb}/lab`, { step: labs[0].step, status: "right", state: { points: { P: [1.5, 99] }, params: {} } });
check("the server decides: a 'right' from the browser for a wrong spot is recorded as wrong", lie.status === 200 && lie.body.correct === false, JSON.stringify(lie.body));
const bad = await student.call("POST", `/api/study-sets/${wb}/lab`, { step: labs[0].step, status: "right", state: { points: Object.fromEntries("ABCDEFGHIJK".split("").map((c) => [c, [0, 0]])), params: {} } });
check("…and refuses more than 20 values", bad.status === 400);

// An arrow key pressed with nothing focused doesn't skip past the lab waiting for the student.
await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));
await page.keyboard.press("ArrowRight");
await sleep(500);
check("an arrow key with the point not selected doesn't skip the lab", (await g.getByRole("button", { name: "Check" }).count()) === 1 && (await P.getAttribute("aria-label"))?.startsWith("Point P at 1.5"));

// Arrow keys: from 1.5 to 3 is 15 steps of 0.1.
await P.focus();
for (let i = 0; i < 15; i++) await page.keyboard.press("ArrowRight");
const afterKeys = (await P.getAttribute("aria-label")) ?? "";
check("the arrow keys move P one snap step at a time", /^Point P at 3, 0/.test(afterKeys), afterKeys);
await g.getByRole("button", { name: "Check" }).click();
check("P on the root is right", (await fb.innerText().catch(() => "")).startsWith("Right: f(3) is 0"));
check("…and the lab is solved", await until(async () => (await g.getByText("Solved").count()) > 0, 5000));
// The card shows the result at once and tells the server in the background, so wait for the row.
const lastLab = () => q(`select outcome || '|' || coalesce(detail->>'work','') from learner_events e where e.user_id='${uid}' and e.kind='lab' order by e.id desc limit 1`);
await until(async () => lastLab() === "1|P at (3, 0)", 5000);
const rec = lastLab();
check("the server recorded it as right, with where P was", rec === "1|P at (3, 0)", rec);

// The slope lab.
const slope = lab.nth(1);
check("the lesson carries on to the slope lab", await until(async () => (await slope.getByRole("button", { name: "Check" }).count()) > 0, 60000));
const Q = slope.locator('[data-point="Q"]');
await Q.focus();
for (let i = 0; i < 28; i++) await page.keyboard.press("ArrowUp");
check("the slope reading follows Q", /Slope of PQ = 2\b/.test(await slope.getByLabel("Readings").innerText()), await slope.getByLabel("Readings").innerText());
await slope.getByRole("button", { name: "Check" }).click();
check("a slope of 2 is right", (await slope.locator("[data-place-feedback]").innerText()).startsWith("Right: the slope of PQ is 2"));
await page.screenshot({ path: path.join(OUT, "02-slope-tablet.png") });

// The class view counts the most common wrong spot (two more students finish wrong at the same spot).
for (const n of [1, 2]) {
  const s = await person({ mode: "personal", email: `gp-s${n}-${stamp}@example.com` }, `198.51.100.${70 + n}`);
  await s.call("POST", "/api/spaces/join", { code });
  await s.call("POST", `/api/study-sets/${wb}/lab`, { step: labs[0].step, status: "wrong", state: { points: { P: [1.5, 0] }, params: {} } });
}
const mem = await lecturer.call("GET", `/api/spaces/${space.id}/memory`);
const spots = (mem.body.concepts ?? []).flatMap((c) => c.mistakes ?? []);
const spot = spots.find((m) => m.text === "Placed P at (1.5, -3.75) in the graph lab.");
check("the class view shows the most common wrong spot and how many students", spot?.students === 2, JSON.stringify(spots).slice(0, 200));

check("no page errors or server errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
process.exit(failed ? 1 : 0);
