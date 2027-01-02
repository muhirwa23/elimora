// Browser test: labs inside a whiteboard lesson. The lesson stops at a graph, a spreadsheet and a code box; the
// student works in each, the answers are checked against keys Algojua computed itself, the tutor's memory records
// them, and student code can't reach the site.   BASE=http://localhost:3100 OUT=/tmp/labs node tests/e2e/labs.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/labs";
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

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
async function person(body, ip, viewport = { width: 1280, height: 900 }) {
  // The test's own address goes only on requests to our API: a custom header on every request would make the
  // browser ask permission (a CORS preflight) for the public Pyodide files, which no real visitor's browser does.
  const ctx = await browser.newContext({ viewport });
  ctx.setDefaultTimeout(15000);
  await ctx.route(/\/api\//, (r) => r.continue({ headers: { ...r.request().headers(), "x-forwarded-for": ip } }));
  const hdr = { origin: BASE, "x-forwarded-for": ip };
  const em = body.email;
  const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: "Lab Person", password: `LabPass-${stamp}`, ...body }, headers: hdr });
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

const lecturer = await person({ mode: "institution", institutionName: `Lab College ${stamp}`, kind: "university", email: `lab-l-${stamp}@example.com` }, "198.51.100.40");
if (!process.env.SERVER_MODEL) await lecturer.call("PUT", "/api/admin/provider", { name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "Demo" }], defaultModel: "demo", embeddingModel: "demo-embed" });
const space = await lecturer.call("POST", "/api/spaces", { name: "Maths and money" });
const code = (await lecturer.call("GET", `/api/spaces/${space.id}`)).space.joinCode;
const makeLesson = async (title, text) => {
  const d = await lecturer.call("POST", `/api/spaces/${space.id}/documents`, { kind: "text", title, text });
  await until(async () => q(`select status from documents where id='${d.id}'`) === "ready");
  const set = (await lecturer.call("POST", `/api/documents/${d.id}/study-sets`, { kind: "whiteboard" })).id;
  await until(async () => q(`select status from study_sets where id='${set}'`) === "ready", 90000);
  return { doc: d, wb: set, stored: JSON.parse(q(`select content::text from study_sets where id='${set}'`)) };
};
const one = await makeLesson("Lab practice: lines and budgets", "A straight line is y = mx + c. ".repeat(6) + "A budget lists costs and adds them up. ".repeat(6));
const two = await makeLesson("Lab practice: code", "A function in code returns a value. ".repeat(6) + "A Monte Carlo simulation uses random tries. ".repeat(4));
const doc = one.doc, wb = one.wb, stored = one.stored;
const labs = stored.sections.flatMap((s) => s.steps.filter((st) => st.lab).map((st) => st.lab));
const codeLabs = two.stored.sections.flatMap((s) => s.steps.filter((st) => st.lab).map((st) => st.lab));
check("a lesson keeps at most two labs (the AI's third is dropped)", labs.map((l) => l.kind).join(",") === "graph,sheet" && stored.sections[2].steps.length === 1 && !stored.sections[2].steps[0].lab, labs.map((l) => l.kind).join(","));
check("the code lesson keeps its two labs", codeLabs.map((l) => `${l.kind}:${l.language}`).join(",") === "code:javascript,code:python");
check("the graph task's answer is computed by Algojua (7), not the AI's 99", labs[0]?.task?.answer === 7, String(labs[0]?.task?.answer));
check("the sheet task's answer comes from its solution formula, and its cell starts empty", labs[1]?.task?.answer === 97000 && labs[1]?.cells?.B6 === undefined);
check("the sheet's solution covers the costs (B2:B5), not the heading", labs[1]?.task?.solution === "=SUM(B2:B5)", labs[1]?.task?.solution);
const teach = stored.sections[1].steps[0];
check("the lesson teaches the same range as the lab's data", teach.say.includes("=SUM(B2:B5)") && teach.board[0].text === "Total: =SUM(B2:B5)", teach.say);
check("the Python starter's missing indent is put back", codeLabs[1]?.starter === "def square(n):\n    # return n times n\n    return 0\n", JSON.stringify(codeLabs[1]?.starter));

const student = await person({ mode: "personal", email: `lab-s-${stamp}@example.com` }, "198.51.100.41");
await student.call("POST", "/api/spaces/join", { code });
const page = await student.ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/i.test(m.text()) && errors.push(m.text()));
await page.goto(`${BASE}/app/docs/${doc.id}?set=${wb}`);
await page.getByRole("button", { name: /start lesson/i }).first().click();

// 1. Graph lab
const liveLab = (kind) => page.locator(`[data-testid="lab-card"][data-lab-kind="${kind}"]`).first();
const graphUp = await until(async () => (await liveLab("graph").getByRole("button", { name: "Check" }).count()) > 0, 90000);
check("the lesson stops at the graph lab and waits", graphUp);
const g = liveLab("graph");
check("the graph is drawn", (await g.locator("svg path").count()) >= 1);
await g.getByLabel("x value to read off").fill("3");
const readOff = await g.locator("[data-trace]").first().innerText();
check("reading off y at x = 3 shows 7", /y = 7\b/.test(readOff), readOff);
await g.getByLabel("Slider m").fill("3");
await sleep(200);
const moved = await g.locator("[data-trace]").first().innerText();
check("moving a slider redraws the line", /y = 10\b/.test(moved), moved);
await g.getByLabel("Slider m").fill("2");
await page.screenshot({ path: path.join(OUT, "01-graph-lab.png") });
await g.getByLabel("Your answer").fill("8");
await g.getByRole("button", { name: "Check" }).click();
const wrongShown = await until(async () => (await g.locator('[data-lab-outcome="wrong"]').count()) > 0, 5000);
check("a wrong graph answer is marked wrong, with the right answer", wrongShown && /answer is 7/.test(await g.locator('[data-lab-outcome="wrong"]').innerText()));

// 2. Spreadsheet lab
const sheetUp = await until(async () => (await liveLab("sheet").getByRole("button", { name: "Check" }).count()) > 0, 90000);
check("the lesson carries on to the spreadsheet lab", sheetUp);
const sh = liveLab("sheet");
await sh.getByLabel("Cell B6").click();
await sh.getByLabel("Cell B6").fill("=SUM(B2:B5)");
await sh.getByLabel("Cell A1").click();
const total = await sh.getByLabel("Cell B6").inputValue();
check("the formula works out the total", total === "97,000" || total === "97000", total);
check("the answer box takes the value from the task's cell", (await sh.getByLabel("Your answer").inputValue()) === "97000");
await page.screenshot({ path: path.join(OUT, "02-sheet-lab.png") });
await sh.getByRole("button", { name: "Check" }).click();
check("the right sheet answer is marked right", await until(async () => (await sh.locator('[data-lab-outcome="right"]').count()) > 0, 5000));

// The lesson moves on to its last part, whose extra lab was dropped: no third lab shows.
await sleep(1500);
check("no third lab shows in the first lesson", (await page.locator('[data-testid="lab-card"]').count()) === 2);

// 3. Code lab, in the second lesson
await page.goto(`${BASE}/app/docs/${two.doc.id}?set=${two.wb}`);
await page.getByRole("button", { name: /start lesson/i }).first().click();
const codeUp = await until(async () => (await liveLab("code").getByRole("button", { name: "Run" }).count()) > 0, 90000);
check("the lesson carries on to the code lab", codeUp);
const cl = liveLab("code");
// Code that tries to reach the site as the student, and a loop that never ends.
await cl.getByLabel("Your code").fill(`function add(a, b) { return a + b; }\nlet stolen = "none";\ntry { const x = new XMLHttpRequest(); x.open("GET", "${BASE}/api/me", false); x.withCredentials = true; x.send(); stolen = x.status + ":" + x.responseText.slice(0, 40); } catch (e) { stolen = "blocked: " + e.name; }\nconsole.log("site:", stolen);`);
await cl.getByRole("button", { name: "Run" }).click();
await until(async () => (await cl.getByTestId("code-result").count()) > 0, 10000);
const out = await cl.getByTestId("code-result").innerText();
check("student code can't read the site as the student", /site: blocked/.test(out) && !/"user"/.test(out), out.split("\n").find((l) => l.includes("site:")) ?? out.slice(0, 80));
check("both tests pass for a correct add()", (await cl.locator('[data-pass="true"]').count()) === 2);
await cl.getByLabel("Your code").fill("function add(a, b) { while (true) {} }");
const t0 = Date.now();
await cl.getByRole("button", { name: "Run" }).click();
await until(async () => /stopped/i.test(await cl.getByTestId("code-result").innerText()), 10000);
check("a loop that never ends is stopped after a few seconds and the page still works", Date.now() - t0 < 8000 && (await page.evaluate(() => 1 + 1)) === 2, `${Date.now() - t0} ms`);
await cl.getByLabel("Your code").fill("function add(a, b) {\n  return a + b;\n}");
await cl.getByRole("button", { name: "Run" }).click();
await until(async () => (await cl.locator('[data-pass="true"]').count()) === 2, 10000);
await page.screenshot({ path: path.join(OUT, "03-code-lab.png") });
const lastOut = await cl.getByTestId("code-result").innerText().catch(() => "");
check("the corrected code passes both tests", (await cl.locator('[data-pass="true"]').count()) === 2, lastOut.replace(/\n/g, " / ").slice(0, 200));
await cl.getByRole("button", { name: /Done, carry on|Move on/ }).click();
check("finishing the code lab shows the tests passed", await until(async () => (await cl.locator('[data-lab-outcome="right"]').count()) > 0, 5000));

// 4. Python code lab
const pyLab = page.locator('[data-testid="lab-card"][data-lab-kind="code"]').nth(1);
const pyUp = await until(async () => (await pyLab.getByRole("button", { name: "Run" }).count()) > 0, 90000);
check("the lesson carries on to the Python lab", pyUp && /Python/.test(await pyLab.innerText()));
check("the Python code box shows the fixed starter", /def square\(n\):\n    # return n times n\n    return 0/.test(await pyLab.getByLabel("Your code").inputValue()));
await pyLab.getByRole("button", { name: "Run" }).click();
await until(async () => (await pyLab.locator("[data-pass]").count()) === 2, 120000, 500);
const asGiven = await pyLab.getByTestId("code-result").innerText().catch(() => "");
check("the starter runs as given, with no error of its own (its tests just fail)", !/IndentationError|SyntaxError/.test(asGiven) && (await pyLab.locator('[data-pass="false"]').count()) === 2, asGiven.replace(/\n/g, " / ").slice(0, 160));
await page.screenshot({ path: path.join(OUT, "06-python-starter.png") });
await pyLab.getByLabel("Your code").fill("def square(n):\n    n * n");
await pyLab.getByRole("button", { name: "Run" }).click();
check("a Python function with no return shows None, the Python way", await until(async () => /square\(4\) → None/.test(await pyLab.getByTestId("code-result").innerText()), 60000, 500), (await pyLab.getByTestId("code-result").innerText().catch(() => "")).replace(/\n/g, " / ").slice(0, 160));
await pyLab.getByLabel("Your code").fill(`def square(n):\n    print("squaring", n)\n    return n * n\nimport js\ntry:\n    r = await js.fetch("${BASE}/api/me")\n    print("net:", r.status)\nexcept Exception as e:\n    print("net: blocked")`);
const tPy = Date.now();
await pyLab.getByRole("button", { name: "Run" }).click();
const pyRan = await until(async () => (await pyLab.locator('[data-pass="true"]').count()) === 2, 120000, 500);
const pyOut = await pyLab.getByTestId("code-result").innerText().catch(() => "");
check("Python runs from our own site and both tests pass", pyRan, `${Date.now() - tPy} ms; ${pyOut.replace(/\n/g, " / ").slice(0, 160)}`);
check("Python's print output shows, once per call", (pyOut.match(/squaring 4/g) ?? []).length === 1);
check("Python code can't reach the site", /net: blocked/.test(pyOut), pyOut.split("\n").find((l) => l.startsWith("net")) ?? "");
await pyLab.getByLabel("Your code").fill("def square(n):\n    while True:\n        pass");
const tLoop = Date.now();
await pyLab.getByRole("button", { name: "Run" }).click();
await until(async () => /stopped/i.test(await pyLab.getByTestId("code-result").innerText()), 15000);
check("an endless Python loop is stopped", Date.now() - tLoop < 12000, `${Date.now() - tLoop} ms`);
await pyLab.getByLabel("Your code").fill("def square(n):\n    return n * n");
await pyLab.getByRole("button", { name: "Run" }).click();
check("Python starts again after being stopped", await until(async () => (await pyLab.locator('[data-pass="true"]').count()) === 2, 120000, 500));
await page.screenshot({ path: path.join(OUT, "05-python-lab.png") });
await pyLab.getByRole("button", { name: /Done, carry on/ }).click();

// A raised hand about the material gets an answer, not the board's code copied back.
await page.getByRole("button", { name: /raise your hand/i }).click();
const askBox = page.getByLabel("Ask the tutor a question");
await askBox.fill("What is a Monte Carlo simulation?");
await askBox.press("Enter");
const mcAnswered = await until(async () => (await page.getByText("Many random tries → an estimate").count()) > 0, 40000);
check("a raised-hand question is answered, not met with the code on the board", mcAnswered && (await page.getByText("Here is the code.").count()) === 0);
await page.screenshot({ path: path.join(OUT, "07-raised-hand.png") });

// Memory
await sleep(1500);
const events = q(`select string_agg(e.label || ':' || e.outcome || ':' || coalesce(e.detail->>'mistake',''), ' | ' order by e.id) from learner_events e join users u on u.id = e.user_id where u.email='${student.em}' and e.kind='lab'`);
check("the tutor's memory has all four labs from the two lessons", events.split(" | ").length === 4, events);
check("the graph mistake is remembered in plain words", /Straight-line graphs:0:Got 8 instead of 7 in the graph lab/.test(events), events);
check("the sheet and code results are remembered as right", /A monthly budget:1:/.test(events) && /A first function in code:1:/.test(events) && /The same idea in Python:1:/.test(events));
check("what the student did is kept with it", q(`select detail->>'work' from learner_events e join users u on u.id = e.user_id where u.email='${student.em}' and e.kind='lab' and e.label='A monthly budget'`) === "B6: =SUM(B2:B5)");

// Phone
const phone = await person({ mode: "personal", email: `lab-p-${stamp}@example.com` }, "198.51.100.42", { width: 390, height: 844 });
await phone.call("POST", "/api/spaces/join", { code });
const pp = await phone.ctx.newPage();
await pp.goto(`${BASE}/app/docs/${doc.id}?set=${wb}`);
await pp.getByRole("button", { name: /start lesson/i }).first().click();
const phoneLab = pp.locator('[data-testid="lab-card"][data-lab-kind="graph"]');
await until(async () => (await phoneLab.getByRole("button", { name: "Check" }).count()) > 0, 90000);
const fits = await phoneLab.evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth + 1);
check("phone: the graph lab fits the screen", fits);
await pp.screenshot({ path: path.join(OUT, "04-phone-graph.png") });

check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(results.join("\n"));
console.log(problems.length ? `\n${problems.length} FAILED` : `\nall ${results.length} passed`);
process.exit(problems.length ? 1 : 0);
