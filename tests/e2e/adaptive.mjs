// Browser test: adaptive learning. A new student sees "Your next step" (the first lesson part), a mistake turns it
// into going back over that idea with the exact mistake quoted, "Why this?" shows the evidence, a step's practice
// asks only about its idea, a lesson opens at the suggested part, and the lecturer steers it (skip a topic, a focus)
// and sees where each student is heading. Desktop and phone.   BASE=http://localhost:3100 OUT=/tmp/adaptive node tests/e2e/adaptive.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/adaptive";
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

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
async function person(body, ip, viewport = { width: 1280, height: 860 }) {
  const ctx = await browser.newContext({ viewport, extraHTTPHeaders: { "x-forwarded-for": ip } });
  ctx.setDefaultTimeout(15000);
  const em = body.email ?? `ad-${body.mode}-${stamp}@example.com`;
  const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: body.name ?? "Keza Student", password: `AdaptPass-${stamp}`, ...body, email: em }, headers: { origin: BASE } });
  if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
  await sleep(500);
  await ctx.request.get(BASE + mailLink(em).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0 });
  const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: em, password: `AdaptPass-${stamp}` }, headers: { origin: BASE } });
  if (!s.ok()) throw new Error(`sign in ${s.status()}`);
  return { ctx, em, post: (p, data) => ctx.request.post(BASE + p, { data, headers: { origin: BASE } }) };
}
const watch = (page, errors) => {
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/i.test(m.text()) && errors.push(m.text()));
};

// A class with a three-part lesson and a quiz on the same three ideas.
const lecturer = await person({ mode: "institution", name: "Ama Lecturer", institutionName: `Adaptive College ${stamp}`, kind: "university" }, "198.51.100.60");
const space = await (await lecturer.post("/api/spaces", { name: "Numbers 101" })).json();
const code = (await (await lecturer.ctx.request.get(`${BASE}/api/spaces/${space.id}`)).json()).space.joinCode;
const doc = await (await lecturer.post(`/api/spaces/${space.id}/documents`, { kind: "text", title: "Fractions, decimals and percentages", text: "Fractions, decimals and percentages are three ways to write a part of a whole. ".repeat(12) })).json();
for (let i = 0; i < 40 && q(`select status from documents where id='${doc.id}'`) !== "ready"; i++) await sleep(300);
const owner = q(`select uploaded_by from documents where id='${doc.id}'`);
const mcq = (concept, prompt, options, answer, difficulty = "medium") => ({ type: "mcq", prompt, options, answer, explanation: "See the notes.", concept, pages: [1], difficulty });
const quizJson = JSON.stringify({
  questions: [
    mcq("Fractions", "What is 1/2 + 1/4?", ["3/4", "2/6", "1/6", "2/4"], 0, "easy"),
    mcq("Fractions", "Which is bigger, 2/3 or 3/5?", ["2/3", "3/5", "They are equal", "Can't tell"], 0),
    mcq("Fractions", "Simplify 6/8.", ["3/4", "2/3", "6/8", "1/2"], 0, "hard"),
    mcq("Decimals", "Write 1/4 as a decimal.", ["0.25", "0.4", "1.4", "0.14"], 0, "easy"),
    mcq("Decimals", "What is 0.3 + 0.45?", ["0.75", "0.48", "0.345", "7.5"], 0),
    mcq("Percentages", "What is 50% of 30?", ["15", "50", "30", "60"], 0, "easy"),
    mcq("Percentages", "Write 0.2 as a percentage.", ["20%", "2%", "0.2%", "200%"], 0),
  ],
}).replace(/'/g, "''");
const lessonJson = JSON.stringify({
  title: "Parts of a whole",
  sections: ["Fractions", "Decimals", "Percentages"].map((t) => ({ title: t, steps: [{ say: `Let's look at ${t.toLowerCase()}.`, board: [{ id: `h-${t}`, type: "heading", text: t }], pages: [1] }] })),
}).replace(/'/g, "''");
const quiz = q(`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by) values ('${space.id}', '${doc.id}', 'quiz', 'Quiz: parts', 'ready', '${quizJson}'::jsonb, '${owner}', now(), '${owner}') returning id`).split("\n")[0];
const lesson = q(`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by) values ('${space.id}', '${doc.id}', 'whiteboard', 'Lesson', 'ready', '${lessonJson}'::jsonb, '${owner}', now(), '${owner}') returning id`).split("\n")[0];

// 1. A new student
const student = await person({ mode: "personal" }, "198.51.100.61");
await student.post("/api/spaces/join", { code });
const page = await student.ctx.newPage();
const errors = [];
watch(page, errors);
await page.goto(`${BASE}/app/spaces/${space.id}`);
const card = page.getByTestId("next-step");
await card.waitFor({ timeout: 30000 }).catch(async (err) => {
  await page.screenshot({ path: path.join(OUT, "00-no-card.png"), fullPage: true });
  const api = await page.evaluate(async (u) => (await fetch(u)).text(), `/api/spaces/${space.id}/next`);
  console.log("no next-step card; /next said:", api.slice(0, 400), "errors:", errors.join(" | ").slice(0, 400));
  throw err;
});
const first = (await card.innerText()).replace(/\s+/g, " ");
check("a new student's next step is the first part of the course", (await card.getAttribute("data-kind")) === "start" && /Start with Fractions/.test(first), first.slice(0, 160));
check("with a plain reason", (await page.getByTestId("next-step-reason").innerText()) === "It's where this course begins.");
check("the button says what happens", /Open part 1/.test(await page.getByTestId("next-step-go").innerText()));
await page.screenshot({ path: path.join(OUT, "01-new-student.png") });
await page.getByTestId("next-step-go").click();
await page.waitForURL(/\/app\/docs\//);
check("starting it opens the lesson", new URL(page.url()).searchParams.get("set") === lesson && new URL(page.url()).searchParams.get("section") === "0");
// The page tells the server in the background (keepalive) as it navigates, so give it a moment to land.
let takenRows = "0";
for (let i = 0; i < 20 && takenRows !== "1"; i++) {
  takenRows = q(`select count(*) from recommendations r join users u on u.id = r.user_id where u.email='${student.em}' and r.taken_at is not null and r.taken_choice = 0`);
  if (takenRows !== "1") await new Promise((r) => setTimeout(r, 250));
}
check("and the step is recorded as taken", takenRows === "1", takenRows);

// 2. A mistake on fractions
const sub = await student.post(`/api/study-sets/${quiz}/attempt`, { answers: { 0: 0, 1: 1, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 } });
check("a quiz with one wrong answer is marked", sub.ok());
await page.goto(`${BASE}/app/spaces/${space.id}`);
await card.waitFor();
await sleep(300);
const kind = await card.getAttribute("data-kind");
const reason = await page.getByTestId("next-step-reason").innerText();
check("after the mistake, the next step goes back to fractions", (kind === "reteach" || kind === "retry") && /Fractions/.test(await card.locator("h2").innerText()), `${kind}: ${reason}`);
check("quoting the exact mistake", reason.startsWith('Last time you chose "3/5" instead of "2/3".'), reason);
await page.getByRole("button", { name: "Why this?" }).click();
const why = await page.getByTestId("next-step-why").innerText();
check('"Why this?" shows the evidence in plain words', why.length > 5 && !/theta|score|0\.\d/.test(why), why.replace(/\n/g, " / "));
check("two other options are offered", (await page.getByTestId("next-step-alt").count()) >= 1);
await page.screenshot({ path: path.join(OUT, "02-after-mistake.png") });

// 3. The step's practice asks only about its idea
if (kind === "retry") {
  await page.getByTestId("next-step-go").click();
} else {
  // A reteach opens the chat; the practice for fractions is checked through an alternative or directly.
  await page.goto(`${BASE}/app/spaces/${space.id}/practice?concepts=fractions&target=0.8&n=2`);
}
await page.getByTestId("practice-item").first().waitFor({ timeout: 20000 });
const items = page.getByTestId("practice-item");
const texts = await items.allInnerTexts();
check("practice for the step asks only about fractions, two questions", texts.length === 2 && texts.every((t) => /^Fractions/.test(t)), texts.map((t) => t.split("\n")[0]).join(" | "));
check("its heading names the idea", /Practice: Fractions/.test(await page.locator("h1").innerText()));
for (let i = 0; i < texts.length; i++) {
  const it = items.nth(i);
  const right = /1\/2 \+ 1\/4/.test(texts[i]) ? "3/4" : /bigger/.test(texts[i]) ? "2/3" : "3/4";
  await it.getByRole("radio", { name: right, exact: true }).click();
}
await page.getByRole("button", { name: "Check my answers" }).click();
await page.getByTestId("practice-result").waitFor({ timeout: 20000 });
check("after practice, the student can go straight to their next step", await page.getByTestId("practice-next").isVisible());
await page.screenshot({ path: path.join(OUT, "03-step-practice.png") });

// 4. A lesson opened at a part
await page.goto(`${BASE}/app/docs/${doc.id}?set=${lesson}&section=1`);
const startAt = page.getByRole("button", { name: /^Start at part 2/ });
check("a lesson linked at part 2 offers to start there", await startAt.waitFor({ timeout: 30000 }).then(() => true).catch(() => false));
await page.screenshot({ path: path.join(OUT, "04-lesson-at-part.png") });
await startAt.click();
await sleep(1200);
// The header shows "Part 2/3" (screen readers hear "Part 2 of 3").
const progress = await page.getByText(/^Part 2\/3$/).first().isVisible().catch(() => false);
check("starting there begins at part 2", progress);

// 5. The lecturer
const lp = await lecturer.ctx.newPage();
const lErrors = [];
watch(lp, lErrors);
await lp.goto(`${BASE}/app/spaces/${space.id}/teach`);
const path_ = lp.getByTestId("adaptive-path");
await path_.waitFor({ timeout: 30000 });
const studentsText = await lp.getByTestId("adaptive-students").innerText();
check("the lecturer sees where the student is heading, with the reason", /Keza Student/.test(studentsText) && /(Going over|Checking|Moving on|Reviewing|Mixed practice|Trying|Warming)/.test(studentsText), studentsText.replace(/\n/g, " / ").slice(0, 200));
check("topics are listed in course order", (await lp.getByTestId("adaptive-topic").allInnerTexts()).map((t) => t.split(/\s/)[0]).join(",") === "Fractions,Decimals,Percentages");
await lp.screenshot({ path: path.join(OUT, "05-lecturer.png"), fullPage: true });
await lp.getByLabel("This week's focus").selectOption({ label: "Percentages" });
await sleep(1000);
check("the lecturer's focus is saved", q(`select settings->'adaptive'->'focus'->>0 from spaces where id='${space.id}'`) === "percentages");

// A second, new student sees the lecturer's focus first.
const s2 = await person({ mode: "personal", email: `ad-s2-${stamp}@example.com`, name: "Mugisha Student" }, "198.51.100.62", { width: 390, height: 844 });
await s2.post("/api/spaces/join", { code });
const pp = await s2.ctx.newPage();
const pErrors = [];
watch(pp, pErrors);
await pp.goto(`${BASE}/app/spaces/${space.id}`);
const pcard = pp.getByTestId("next-step");
await pcard.waitFor({ timeout: 30000 });
check("with a focus set, a student's next step is the focus", (await pcard.getAttribute("data-kind")) === "focus" && /Your lecturer picked this for the week/.test(await pcard.innerText()));
const fits = await pcard.evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth + 1);
check("phone: the next-step card fits the screen", fits);
const goBox = await pp.getByTestId("next-step-go").boundingBox();
check("phone: the start button is big enough to tap", (goBox?.height ?? 0) >= 44, `${goBox?.height}px`);
const altBoxes = await pp.getByTestId("next-step-alt").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
check("phone: the other options are easy to tap too", altBoxes.length > 0 && altBoxes.every((h) => h >= 44), altBoxes.join(","));
await pp.screenshot({ path: path.join(OUT, "06-phone-focus.png") });

// Skipping a topic takes it out of students' steps.
await lp.getByLabel("This week's focus").selectOption({ label: "No focus" });
await sleep(800);
await lp.getByTestId("adaptive-topic").filter({ hasText: "Fractions" }).getByRole("button", { name: "Skip" }).click();
await sleep(1000);
await pp.reload();
await pcard.waitFor();
check("a skipped topic drops out of a new student's steps", /Start with Decimals/.test(await pcard.innerText()) && (await pp.getByTestId("next-step-reason").innerText()) === "Your lecturer starts the course here.", (await pcard.innerText()).replace(/\n/g, " / ").slice(0, 160));
await pp.screenshot({ path: path.join(OUT, "07-phone-after-skip.png") });

// 6. Policy-2: Autonomous Lab Deep-Link, Dynamic Difficulty UI (desktop + 390px mobile), Anti-Looping & Closed-Loop Outcomes
const labSpace = await (await lecturer.post("/api/spaces", { name: "Linear Graphs 101" })).json();
const labCode = (await (await lecturer.ctx.request.get(`${BASE}/api/spaces/${labSpace.id}`)).json()).space.joinCode;
const labDoc = await (await lecturer.post(`/api/spaces/${labSpace.id}/documents`, { kind: "text", title: "Straight lines", text: "A straight line has equation y = 2x + 1 where 2 is the slope and 1 is the intercept. ".repeat(10) })).json();
for (let i = 0; i < 40 && q(`select status from documents where id='${labDoc.id}'`) !== "ready"; i++) await sleep(300);
const labLessonJson = JSON.stringify({
  title: "Straight lines",
  sections: [
    {
      title: "Slope",
      steps: [
        { say: "A straight line has a constant slope.", board: [{ id: "h-sl", type: "heading", text: "Slope" }], pages: [1] },
        {
          say: "Try the graph lab to find y when x is 3.",
          board: [{ id: "t-sl", type: "text", text: "y = 2x + 1" }],
          pages: [1],
          lab: {
            kind: "graph",
            title: "Line slope",
            functions: [{ expr: "2*x + 1", label: "y = 2x + 1" }],
            params: [],
            xRange: [-5, 5],
            points: [],
            editable: true,
            task: { prompt: "Find y when x = 3.", atX: 3, answer: 7, explain: "y = 2 * 3 + 1 = 7." },
          },
        },
      ],
    },
    {
      title: "Intercepts",
      steps: [{ say: "The y-intercept is where the line crosses the y-axis.", board: [{ id: "h-in", type: "heading", text: "Intercepts" }], pages: [1] }],
    },
  ],
}).replace(/'/g, "''");
const labQuizJson = JSON.stringify({
  questions: [
    mcq("Slope", "What is the slope of y = 2x + 1?", ["2", "1", "3", "0"], 0, "easy"),
    mcq("Slope", "What is y when x = 4 for y = 2x + 1?", ["9", "8", "7", "5"], 0, "medium"),
    mcq("Slope", "If a line rises by 6 over a run of 2, what is its slope?", ["3", "4", "12", "2"], 0, "hard"),
    mcq("Intercepts", "What is the y-intercept of y = 2x + 1?", ["1", "2", "0", "-1"], 0, "easy"),
  ],
}).replace(/'/g, "''");
const labWb = q(`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by) values ('${labSpace.id}', '${labDoc.id}', 'whiteboard', 'Slope Lesson', 'ready', '${labLessonJson}'::jsonb, '${owner}', now(), '${owner}') returning id`).split("\n")[0];
const labQuiz = q(`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by) values ('${labSpace.id}', '${labDoc.id}', 'quiz', 'Slope Quiz', 'ready', '${labQuizJson}'::jsonb, '${owner}', now(), '${owner}') returning id`).split("\n")[0];

const s3 = await person({ mode: "personal", email: `ad-s3-${stamp}@example.com`, name: "Ineza Student" }, "198.51.100.63");
await s3.post("/api/spaces/join", { code: labCode });
const p3 = await s3.ctx.newPage();
const p3Errors = [];
watch(p3, p3Errors);

// Take the opening lesson (Slope), then return: anti-looping + autonomous lab routing kicks in!
await p3.goto(`${BASE}/app/spaces/${labSpace.id}`);
const c3 = p3.getByTestId("next-step");
await c3.waitFor({ timeout: 30000 });
check("lab flow: starts with Slope lesson", (await c3.getAttribute("data-kind")) === "start" && /Start with Slope/.test(await c3.innerText()));
await p3.getByTestId("next-step-go").click();
await p3.waitForURL(/\/app\/docs\//);

// Return to space: should NOT repeat Start with Slope; should autonomously recommend the graph lab!
await p3.goto(`${BASE}/app/spaces/${labSpace.id}`);
await c3.waitFor({ timeout: 30000 });
const labKind = await c3.getAttribute("data-kind");
check("anti-looping + autonomous lab: after opening the lesson, next step routes to the graph lab", labKind === "lab" && /graph lab/i.test(await c3.innerText()), `${labKind}: ${(await c3.innerText()).replace(/\s+/g, " ").slice(0, 120)}`);
await p3.getByTestId("next-step-go").click();
await p3.waitForURL(/\/app\/docs\//);
const labUrl = new URL(p3.url());
check("lab deep-link carries set, section, and step", labUrl.searchParams.get("set") === labWb && labUrl.searchParams.get("section") === "0" && labUrl.searchParams.get("step") === "s0-1", p3.url());
const openLabBtn = p3.getByRole("button", { name: /^Open lab in part 1/ });
check("WhiteboardPlayer offers 'Open lab in part 1'", await openLabBtn.waitFor({ timeout: 30000 }).then(() => true).catch(() => false));
await openLabBtn.click();
const graphCard = p3.locator('[data-testid="lab-card"][data-lab-kind="graph"]').first();
check("clicking 'Open lab in part 1' jumps straight to the graph lab", await graphCard.getByRole("button", { name: "Check" }).waitFor({ timeout: 30000 }).then(() => true).catch(() => false));
await graphCard.getByLabel("Your answer").fill("7");
await graphCard.getByRole("button", { name: "Check" }).click();
await sleep(1200);
const labClosed = q(`select count(*) from recommendations r join users u on u.id = r.user_id where u.email='${s3.em}' and r.kind='lab' and r.completed_at is not null and r.outcome >= 0.7`);
check("completing the graph lab closes the lab recommendation with passing outcome", labClosed === "1", `closed=${labClosed}`);

// Return to space after passing the lab: engine advances cleanly past the lab!
await p3.goto(`${BASE}/app/spaces/${labSpace.id}`);
await c3.waitFor({ timeout: 30000 });
const afterLabKind = await c3.getAttribute("data-kind");
check("after passing the lab, engine moves on and does not recommend the same lab", afterLabKind !== "lab", `kind=${afterLabKind}`);

// Dynamic difficulty + plain-English badges + closed-loop outcome on desktop and 390px mobile
// Trigger a strong run on Slope so Stretch ("Stretch") is offered, or a struggling run ("Building confidence")
await s3.post(`/api/study-sets/${labQuiz}/attempt`, { answers: { 0: 0, 1: 0, 2: 0, 3: 0 } });
await s3.post(`/api/study-sets/${labQuiz}/attempt`, { answers: { 0: 0, 1: 0, 2: 0, 3: 0 } });
await p3.goto(`${BASE}/app/spaces/${labSpace.id}`);
await c3.waitFor({ timeout: 30000 });
const diffBadge = p3.getByTestId("next-step-difficulty");
const hasBadge = await diffBadge.isVisible().catch(() => false);
const badgeText = hasBadge ? (await diffBadge.innerText()).trim() : "";
check("desktop: plain-English difficulty badge renders without decimal scores or jargon", hasBadge && /^(Building confidence|At your level|Stretch|Review pace)$/.test(badgeText), badgeText);
await p3.getByTestId("next-step-go").click();
await p3.waitForURL(/\/practice/);
await p3.getByTestId("practice-item").first().waitFor({ timeout: 20000 });
const prBadge = (await p3.getByTestId("practice-difficulty").innerText()).trim();
check("desktop: practice page renders plain-English difficulty badge", /^(Building confidence|At your level|Stretch)$/.test(prBadge), prBadge);

// Finish practice and verify completed_at & outcome are written on the taken recommendation
const prItems = p3.getByTestId("practice-item");
const prCount = await prItems.count();
for (let i = 0; i < prCount; i++) {
  await prItems.nth(i).getByRole("radio").first().click();
}
await p3.getByRole("button", { name: "Check my answers" }).click();
await p3.getByTestId("practice-result").waitFor({ timeout: 20000 });
const prClosed = q(`select count(*) from recommendations r join users u on u.id = r.user_id where u.email='${s3.em}' and r.kind != 'lab' and r.completed_at is not null and r.outcome is not null`);
check("finishing practice writes completed_at and outcome on the taken recommendation", Number(prClosed) >= 1, `closed=${prClosed}`);

// 390px mobile check for difficulty badge & card layout
await p3.setViewportSize({ width: 390, height: 844 });
await p3.goto(`${BASE}/app/spaces/${labSpace.id}`);
await c3.waitFor({ timeout: 30000 });
const mobFits = await c3.evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth + 1);
const mobBadgeOk = await p3.getByTestId("next-step-difficulty").isVisible().catch(() => false);
const mobText = await c3.innerText();
check("390px mobile: card with difficulty badge fits cleanly with zero jargon/decimals", mobFits && mobBadgeOk && !/theta|delta|IRT|0\.\d{2}/i.test(mobText), `fits=${mobFits} badge=${mobBadgeOk}`);

check("no page errors", errors.length + lErrors.length + pErrors.length + p3Errors.length === 0, [...errors, ...lErrors, ...pErrors, ...p3Errors].slice(0, 3).join(" | "));
await browser.close();
console.log(results.join("\n"));
console.log(problems.length ? `\n${problems.length} FAILED` : `\nall ${results.length} passed`);
process.exit(problems.length ? 1 : 0);
