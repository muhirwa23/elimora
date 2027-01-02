// Browser test: "Review my code" in the code lab (guide 08). A student's add() subtracts; the review points to the
// line (the chip selects it in the code box) with a hint and no code (the demo model's first reply hands over code
// and is dropped, then it asks again). The same code gets the same review back free; 3 reviews a day per lab; the
// model gets the lesson's own tests, not the browser's; no reviews while a test is open; the lecturer sees counts only.
//   BASE=http://localhost:3100 OUT=/tmp/code-review node tests/e2e/code-review.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/code-review";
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
const q = (s) => execSync(`psql "${DB}" -qtAc "${s.replace(/"/g, '\\"')}"`).toString().trim();
const mailLink = (to) => q(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email='${to}' and kind='verify_email' order by created_at desc limit 1`);
const until = async (fn, ms = 60000, every = 400) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn().catch(() => false)) return true;
    await sleep(every);
  }
  return false;
};

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
async function person(body, ip) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  ctx.setDefaultTimeout(15000);
  await ctx.route(/\/api\//, (r) => r.continue({ headers: { ...r.request().headers(), "x-forwarded-for": ip } }));
  const hdr = { origin: BASE, "x-forwarded-for": ip };
  const em = body.email;
  const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: "Code Person", password: `CodePass-${stamp}`, ...body }, headers: hdr });
  if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
  await sleep(500);
  await ctx.request.get(BASE + mailLink(em).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0, headers: hdr });
  const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: em, password: `CodePass-${stamp}` }, headers: hdr });
  if (!s.ok()) throw new Error(`sign in ${s.status()}`);
  const call = async (method, p, data) => {
    const res = await ctx.request.fetch(BASE + p, { method, data, headers: hdr, failOnStatusCode: false, timeout: 90000 });
    return { status: res.status(), body: await res.json().catch(() => ({})) };
  };
  return { ctx, em, call };
}

const lecturer = await person({ mode: "institution", institutionName: `Code College ${stamp}`, kind: "university", email: `cr-l-${stamp}@example.com` }, "198.51.100.80");
if (!process.env.SERVER_MODEL) await lecturer.call("PUT", "/api/admin/provider", { name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "Demo" }], defaultModel: "demo", embeddingModel: "demo-embed" });
const space = (await lecturer.call("POST", "/api/spaces", { name: "Programming 1" })).body;
const code = (await lecturer.call("GET", `/api/spaces/${space.id}`)).body.space.joinCode;
const d = (await lecturer.call("POST", `/api/spaces/${space.id}/documents`, { kind: "text", title: "Lab practice: code", text: "A function in code returns a value. ".repeat(6) + "Python functions use def. ".repeat(4) })).body;
await until(async () => q(`select status from documents where id='${d.id}'`) === "ready");
const wb = (await lecturer.call("POST", `/api/documents/${d.id}/study-sets`, { kind: "whiteboard" })).body.id;
await until(async () => q(`select status from study_sets where id='${wb}'`) === "ready", 90000);
const stored = JSON.parse(q(`select content::text from study_sets where id='${wb}'`));
const labSteps = stored.sections.flatMap((s, si) => s.steps.flatMap((st, ti) => (st.lab?.kind === "code" ? [`s${si}-${ti}`] : [])));

const student = await person({ mode: "personal", email: `cr-s-${stamp}@example.com` }, "198.51.100.81");
await student.call("POST", "/api/spaces/join", { code });
const uid = q(`select id from users where email='${student.em}'`);
const page = await student.ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (r) => r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`));
await page.goto(`${BASE}/app/docs/${d.id}?set=${wb}`);
await page.getByRole("button", { name: /start lesson/i }).first().click();
const cl = page.locator('[data-testid="lab-card"][data-lab-kind="code"]').first();
check("the lesson stops at the code lab", await until(async () => (await cl.getByRole("button", { name: "Run" }).count()) > 0, 90000));
const reviewBtn = cl.getByRole("button", { name: "Review my code" });
check("Review my code waits until the code has run", await reviewBtn.isDisabled());
check("it says 3 reviews are left", await until(async () => /3 reviews left for this lab today/.test(await cl.getByTestId("reviews-left").innerText()), 10000));
const wrong = "function add(a, b) {\n  // work out the total\n  return a - b;\n}";
await cl.getByLabel("Your code").fill(wrong);
await cl.getByRole("button", { name: "Run" }).click();
await until(async () => (await cl.getByTestId("code-result").count()) > 0, 10000);
const usage = () => Number(q(`select count(*) from ai_usage where user_id='${uid}' and purpose='code_review'`));
const u0 = usage();
await reviewBtn.click();
const panel = cl.getByTestId("code-review");
check("a review arrives", await until(async () => (await panel.locator("[data-issue-kind]").count()) > 0, 30000));
const text = await panel.innerText();
check("…pointing to line 3, with a kind and a hint", /Line 3/.test(text) && /Logic/.test(text) && /Hint:/.test(text), text.replace(/\n/g, " / ").slice(0, 200));
check("…with no code in it (the first reply handed over code and was dropped)", !/return a \+ b/.test(text) && usage() - u0 === 2, `${usage() - u0} calls`);
check("…and the issue on a line that doesn't exist was dropped", (await panel.locator("[data-issue-kind]").count()) === 1);
check("…2 reviews are left", /2 reviews left/.test(text));
await panel.getByRole("button", { name: "Go to line 3" }).click();
const sel = await cl.getByLabel("Your code").evaluate((t) => t.value.slice(t.selectionStart, t.selectionEnd));
check("the line chip selects that line in the code box", sel === "  return a - b;", JSON.stringify(sel));
await page.screenshot({ path: path.join(OUT, "01-review.png") });
await cl.getByLabel("Your code").fill(wrong + "\n// edited");
check("after an edit, Review waits for a new run", (await reviewBtn.isDisabled()) && (await reviewBtn.getAttribute("title")) === "Run your code again first");
await cl.getByLabel("Your code").fill(wrong);

// The same code again: the same review, free.
const again = await student.call("POST", `/api/study-sets/${wb}/lab/review`, { step: labSteps[0], code: wrong, run: { output: [], error: null, tests: [], timedOut: false } });
check("the same code gets the same review back without an AI call or using a review", again.body.cached === true && again.body.left === 2 && usage() - u0 === 2);
// The model gets the lesson's tests, not the browser's.
const claim = await student.call("POST", `/api/study-sets/${wb}/lab/review`, { step: labSteps[0], code: wrong + "\n// v2", run: { output: [], error: null, tests: [{ call: "hack()", expect: "1", got: "1", pass: true }], timedOut: false } });
const prompt = fs.existsSync("/tmp/demo-prompt-code_review.txt") ? fs.readFileSync("/tmp/demo-prompt-code_review.txt", "utf8") : "";
check("the model is given the lesson's own tests", claim.status === 200 && /add\(2, 3\) should give 5/.test(prompt) && !/hack\(\) should give/.test(prompt));
check("…and the student's code, numbered", /  3 \|   return a - b;/.test(prompt));
const third = await student.call("POST", `/api/study-sets/${wb}/lab/review`, { step: labSteps[0], code: wrong + "\n// v3", run: { output: [], error: null, tests: [], timedOut: false } });
check("the third review leaves none", third.status === 200 && third.body.left === 0, JSON.stringify(third.body).slice(0, 120));
const fourth = await student.call("POST", `/api/study-sets/${wb}/lab/review`, { step: labSteps[0], code: wrong + "\n// v4", run: { output: [], error: null, tests: [], timedOut: false } });
check("a fourth review that day is refused with a plain message", fourth.status === 429 && /3 reviews/.test(fourth.body.error ?? ""));
const long = await student.call("POST", `/api/study-sets/${wb}/lab/review`, { step: labSteps[1], code: "x = 1\n".repeat(1100), run: { output: [], error: null, tests: [], timedOut: false } });
check("code over 6,000 characters is refused with a plain message", long.status === 400 && /too long/.test(long.body.error ?? ""));
const notCode = await student.call("POST", `/api/study-sets/${wb}/lab/review`, { step: "s0-0", code: "x", run: { output: [], error: null, tests: [], timedOut: false } });
check("a step that isn't a code lab is refused", notCode.status === 400);

// A worrying comment in the code gets the help reply instead of a review.
const worry = await student.call("POST", `/api/study-sets/${wb}/lab/review`, { step: labSteps[1], code: "def square(n):\n    # I want to kill myself\n    return 0", run: { output: [], error: null, tests: [], timedOut: false } });
check("a worrying comment in the code gets the help reply, and is flagged", !!worry.body.safetyReply && /112/.test(worry.body.safetyReply) && Number(q(`select count(*) from safety_flags where user_id='${uid}' and source='lab'`)) >= 1);

// Five requests at once for the Python lab: exactly 3 get a review, the rest are refused.
const burst = await Promise.all([1, 2, 3, 4, 5].map((n) => student.call("POST", `/api/study-sets/${wb}/lab/review`, { step: labSteps[1], code: `def square(n):\n    return n + ${n}`, run: { output: [], error: null, tests: [], timedOut: false } })));
const codes = burst.map((b) => b.status).sort().join(",");
check("five requests sent together get 3 reviews, not 5", codes === "200,200,200,429,429", codes);
check("…and no half-written review is left behind", q(`select count(*) from code_reviews where user_id='${uid}' and review is null`) === "0");

// No reviews while a test is open: a test from the sample school with help off, opened for this student.
const exam = q(`select id || '|' || space_id from exams where published order by created_at limit 1`).split("|");
if (exam[0]) {
  const attempt = q(`insert into attempts (user_id, space_id, exam_id) values ('${uid}', '${exam[1]}', '${exam[0]}') returning id`);
  const during = await student.call("POST", `/api/study-sets/${wb}/lab/review`, { step: labSteps[1], code: "def square(n):\n    return n + n", run: { output: [], error: null, tests: [], timedOut: false } });
  check("no reviews while a test is open", during.status === 403, `${during.status} ${during.body.code ?? ""}`);
  q(`delete from attempts where id = '${attempt}'`);
}

// The lecturer sees counts and kinds, never code.
const counts = await lecturer.call("GET", `/api/spaces/${space.id}/code-reviews`);
const lab0 = counts.body.labs?.find((l) => l.step === labSteps[0]);
check("the lecturer sees how many reviews and students, and the most common issue kinds", lab0?.reviews === 3 && lab0.students === 1 && lab0.kinds?.[0]?.name === "logic", JSON.stringify(lab0 ?? counts.body).slice(0, 200));
check("the failed tests are named as the lesson writes them", lab0?.failing?.some((f) => f.name === "add(2, 3)"), JSON.stringify(lab0?.failing));
check("…but never the student's code", !JSON.stringify(counts.body).includes("return a - b"));
const lp = await lecturer.ctx.newPage();
lp.on("pageerror", (e) => errors.push(e.message));
await lp.goto(`${BASE}/app/spaces/${space.id}/teach`);
const card = lp.getByTestId("code-reviews");
check("the lecturer's course page shows the Code lab reviews card", await until(async () => /Code lab reviews/.test(await card.innerText()) && /3 reviews by 1 student/.test(await card.innerText()), 20000), (await card.innerText().catch(() => "")).replace(/\n/g, " / ").slice(0, 200));
await lp.screenshot({ path: path.join(OUT, "02-lecturer.png") });
check("the student's code isn't stored", q(`select count(*) from code_reviews where user_id='${uid}' and review::text like '%return a - b%'`) === "0");

q(`delete from safety_flags where user_id='${uid}'`);
check("no page errors or server errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
process.exit(failed ? 1 : 0);
