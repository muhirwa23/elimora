// Browser test of the lecturer and dean screens, on the sample university that scripts/seed-sample-class.ts makes:
// the course "This week" card and its CSV, the teach page "Needs attention" list, the institution "This week" page
// (department filter and CSV), exam review (tick, edit, delete, replace, sharing blocked until all are checked),
// topic tags, marks, the mark scheme page, marking answers held for the lecturer, the timed mock exam from the student
// side, course readiness ("Prepare now" and "Get it ready for students" on upload), loading, error and empty states,
// tap-target sizes on a phone, and that students never see classmates' names or ranks. Screenshots: /tmp/lecturer.
//
//   PW_MODULE=/root/work/browser/node_modules/playwright-core/index.mjs CHROMIUM_PATH=/tmp/chromium \
//   BASE=http://localhost:3100 node tests/e2e/lecturer.mjs
// SKIP_SEED=1 reuses the last seed (/tmp/sample-class.json); by default the seed runs first (about two minutes).
import fs from "node:fs";
import path from "node:path";
import { execFileSync, execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/lecturer";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const SEED_JSON = process.env.SEED_JSON || "/tmp/sample-class.json";
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => execFileSync("psql", [DB, "-tAc", s]).toString().trim();
execSync(`psql "${DB}" -qc "delete from rate_limits"`);

if (!process.env.SKIP_SEED) {
  console.log("Seeding the sample university…");
  execFileSync("npx", ["tsx", "scripts/seed-sample-class.ts"], { stdio: "inherit", env: { ...process.env, DATABASE_URL: DB, BASE, OUT_JSON: SEED_JSON } });
}
const seed = JSON.parse(fs.readFileSync(SEED_JSON, "utf8"));
const PASS = seed.password;
const C = seed.courses;

/* ---------------------------------------------------------------- results */
const results = [];
const sections = new Map();
let section = "setup";
const check = (name, ok, detail = "") => {
  const line = `${ok ? "✓" : "✗"} [${section}] ${name}${detail ? ` (${detail})` : ""}`;
  results.push({ section, name, ok, detail });
  const s = sections.get(section) ?? { pass: 0, fail: 0 };
  s[ok ? "pass" : "fail"]++;
  sections.set(section, s);
  console.log(line);
};
async function step(name, fn) {
  section = name;
  try {
    await fn();
  } catch (e) {
    check("finished without an exception", false, String(e?.message || e).split("\n")[0].slice(0, 300));
  }
}
const shot = (page, name, fullPage = false) => page.screenshot({ path: path.join(OUT, name), fullPage }).catch(() => {});
const visible = (loc, ms = 10000) => loc.first().waitFor({ state: "visible", timeout: ms }).then(() => true, () => false);
const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const sameSet = (a, b) => a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* ---------------------------------------------------------------- browsers and people */
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const LAPTOP = { viewport: { width: 1280, height: 860 } };
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--disable-gpu"] } : {});
let ipSeq = 20 + Math.floor(Math.random() * 150);
const nextIp = () => `203.0.113.${ipSeq++ % 250}`;
const pageErrors = [];

/** A signed-in browser for one of the seeded people. `expect4xx` lists URL parts whose 4xx answers are expected. */
async function signedIn(email, { phone = false, label = email, expect4xx = [] } = {}) {
  const ctx = await browser.newContext({ ...(phone ? PHONE : LAPTOP), acceptDownloads: true, extraHTTPHeaders: { "x-forwarded-for": nextIp() } });
  ctx.setDefaultTimeout(15000);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(`pageerror: ${e.message}`);
    pageErrors.push(`[${label}] ${e.message}`);
  });
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const url = m.location()?.url ?? "";
    if (/Failed to load resource/i.test(m.text()) && (expect4xx.some((p) => url.includes(p)) || /status of 4\d\d/.test(m.text()))) return;
    errors.push(`console: ${m.text().slice(0, 200)}`);
  });
  page.on("response", (r) => r.status() >= 500 && !r.url().includes("__test500") && errors.push(`${r.status()} ${r.url()}`));
  const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email, password: PASS }, headers: { origin: BASE } });
  if (!s.ok()) throw new Error(`sign in ${email}: ${s.status()} ${await s.text()}`);
  const api = async (method, p, data) => {
    const r = await ctx.request.fetch(BASE + p, { method, data, headers: { origin: BASE }, failOnStatusCode: false });
    const text = await r.text();
    let body = text;
    try { body = JSON.parse(text); } catch { /* text */ }
    return { status: r.status(), body };
  };
  return { ctx, page, errors, api };
}

/** Taps smaller than 44 px tall (or wide) inside <main>, leaving out links inside running text. */
async function smallTargets(page) {
  return page.evaluate(() => {
    const out = [];
    const shown = (el) => {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
    };
    const root = document.querySelector("main") ?? document.body;
    for (const el of root.querySelectorAll("button, a[href], select, summary, [role=button], input[type=checkbox], input[type=radio]")) {
      if (!shown(el)) continue;
      if (el.tagName === "A" && getComputedStyle(el).display === "inline" && el.closest("p, li")) continue; // a link in running text
      const target = (el.tagName === "INPUT" && el.closest("label")) || el;
      const r = target.getBoundingClientRect();
      if (r.height < 43.5 || r.width < 43.5) {
        const area = el.closest("[data-testid]")?.getAttribute("data-testid") || el.closest("section")?.getAttribute("aria-label") || el.closest("section,div[class*=card],form")?.querySelector("h1,h2,h3")?.textContent?.trim() || "";
        out.push(`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 40)}" ${Math.round(r.width)}x${Math.round(r.height)}${area ? ` in "${area.slice(0, 40)}"` : ""}`);
      }
    }
    return [...new Set(out)];
  });
}
const fits = (page) => page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1);

/* ---------------------------------------------------------------- CSV */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (ch !== "\r") cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
/** Cells a spreadsheet would run as a formula: they start with = + - @ (or a tab or CR) and aren't plain numbers. */
const formulaCells = (rows) => rows.flat().filter((c) => /^[=+\-@\t\r]/.test(c) && !/^-?\d+(\.\d+)?$/.test(c));
async function downloadVia(page, button, name) {
  const [d] = await Promise.all([page.waitForEvent("download", { timeout: 20000 }), button.click()]);
  const file = path.join(OUT, name);
  await d.saveAs(file);
  return { file, name: d.suggestedFilename(), text: fs.readFileSync(file, "utf8") };
}

/* ---------------------------------------------------------------- the "This week" card */
async function readWeekCard(page) {
  const card = page.getByTestId("this-week");
  await card.locator("section").first().waitFor({ timeout: 20000 });
  const showAll = card.getByRole("button", { name: /^Show all \d+$/ });
  if (await showAll.count()) await showAll.click();
  const ideas = await card.locator('section[aria-label="Ideas students got wrong most"] ol > li').evaluateAll((els) =>
    els.map((li) => ({ label: li.querySelector(".font-semibold")?.textContent?.trim() ?? "", text: li.textContent.replace(/\s+/g, " ").trim() })),
  );
  const help = await card.locator('[data-testid="needs-help"] > li').evaluateAll((els) =>
    els.map((li) => ({ name: li.querySelector(".font-semibold")?.textContent?.trim() ?? "", reasons: [...li.querySelectorAll("span")].map((s) => s.textContent.trim()).filter(Boolean) })),
  );
  const stats = Object.fromEntries(
    await card.locator('section[aria-label="AI use this week"] dl > div').evaluateAll((els) =>
      els.map((d) => [d.querySelector("dt")?.textContent?.trim(), [...d.querySelectorAll("dd")].map((x) => x.textContent.trim())]),
    ),
  );
  const topics = await card.locator('section[aria-label="AI use this week"] ul li').allInnerTexts();
  return { ideas, help, stats, topics: topics.map(norm), text: norm(await card.innerText()) };
}

function checkWeekCard(label, week, exp, extra = {}) {
  const ideas = exp.ideas;
  check(`${label}: the card lists ${ideas.length} ideas, in the seed's order`, sameOrder(week.ideas.map((i) => i.label), ideas.map((i) => i.label)), week.ideas.map((i) => i.label).join(", "));
  for (const [n, i] of ideas.entries()) {
    const li = week.ideas[n];
    const want = `${plural(i.wrong, "wrong answer")} · ${plural(i.students, "student")}`;
    check(`${label}: idea ${n + 1} "${i.label}" shows ${want}${i.repeat ? ` and ${plural(i.repeat, "repeat mistake")}` : ""}`, !!li && li.text.includes(want) && (!i.repeat || li.text.includes(plural(i.repeat, "repeat mistake"))), li?.text.slice(0, 160));
  }
  const help = { ...exp.help, ...(extra.help ?? {}) };
  const names = Object.keys(help);
  check(`${label}: "Students who need help" names exactly the ${names.length} the rule picks`, sameSet(week.help.map((h) => h.name), names), week.help.map((h) => h.name).join(", "));
  const wrongReasons = week.help.filter((h) => (help[h.name]?.length ?? -1) !== h.reasons.length).map((h) => `${h.name}: ${h.reasons.join("/")}`);
  check(`${label}: each listed student shows one badge per reason`, wrongReasons.length === 0, wrongReasons.join("; "));
  const enrolled = exp.enrolled + (extra.enrolled ?? 0);
  const s = week.stats;
  check(`${label}: Tutor questions ${exp.tutorQuestions} (${exp.tutorQuestionsLastWeek} the week before)`, s["Tutor questions"]?.[0] === String(exp.tutorQuestions) && s["Tutor questions"]?.[1] === `${exp.tutorQuestionsLastWeek} the week before`, JSON.stringify(s["Tutor questions"]));
  check(`${label}: Students using the tutor ${exp.studentsUsingTutor} of ${enrolled}`, s["Students using the tutor"]?.[0] === `${exp.studentsUsingTutor} of ${enrolled}`, JSON.stringify(s["Students using the tutor"]));
  check(`${label}: Test attempts ${exp.examAttempts}, quiz attempts ${exp.quizAttempts}, lessons used ${exp.lessonsUsed}`,
    s["Test attempts"]?.[0] === String(exp.examAttempts) && s["Quiz attempts"]?.[0] === String(exp.quizAttempts) && s["Whiteboard lessons used"]?.[0] === String(exp.lessonsUsed),
    `${s["Test attempts"]?.[0]}/${s["Quiz attempts"]?.[0]}/${s["Whiteboard lessons used"]?.[0]}`);
  check(`${label}: a busiest day is shown`, s["Busiest day"]?.[0] && s["Busiest day"][0] !== "—", JSON.stringify(s["Busiest day"]));
}
function sameOrder(a, b) {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/* ================================================================ the steps */
const studentNames = seed.accounts.students.map((s) => s.name);
const bioLecturer = seed.accounts.lecturers.bio.email;
const staLecturer = seed.accounts.lecturers.sta.email;
const accLecturer = seed.accounts.lecturers.acc.email;
// A spreadsheet-formula name, enrolled in Business Statistics two weeks ago and never active (so it is listed).
const FORMULA_NAME = "=HYPERLINK(1+1)";
const extraSta = { enrolled: 1, help: { [FORMULA_NAME]: ["inactive"] } };

await step("seed self-check", async () => {
  const bad = seed.checks.filter((c) => !c.ok);
  check(`the seed's own comparison with the app matches (${seed.checks.length - bad.length} of ${seed.checks.length})`, bad.length === 0, bad.map((b) => `${b.course} ${b.what}`).join(", "));
  check("the seed made 40 students over 3 courses", seed.accounts.students.length === 40 && Object.keys(C).length === 3);
  const inst = q(`select count(distinct sm.user_id) from space_members sm join spaces sp on sp.id = sm.space_id where sp.institution_id = '${seed.institution.id}' and sm.role = 'student'`);
  check("the database has 40 enrolled students in the sample university", inst === "40", inst);
  check("every seeded address is @example.com", [seed.accounts.owner, seed.accounts.admin, seed.accounts.headOfDepartment, ...Object.values(seed.accounts.lecturers), ...seed.accounts.students].every((a) => /@example\.com$/.test(a.email)));
  const out = (() => { try { execFileSync("npx", ["tsx", "scripts/seed-sample-class.ts"], { env: { ...process.env, DATABASE_URL: "postgres://elimora:elimora@db.example.com/elimora" }, stdio: "pipe" }); return "ran"; } catch (e) { return `${e.status}:${String(e.stderr)}`; } })();
  check("the seed refuses a database that isn't on localhost", /^2:.*Refusing to run/.test(out), out.slice(0, 120));
  // The formula-named student, registered and enrolled as the app does it; joined two weeks ago.
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": nextIp() } });
  const em = `formula.${seed.run}@example.com`;
  const post = (p, data) => ctx.request.post(BASE + p, { data, headers: { origin: BASE } });
  const r = await post("/api/register", { mode: "code", code: C.sta.joinCode, name: FORMULA_NAME, email: em, password: PASS, birthYear: 2004 });
  check("a student named like a spreadsheet formula can register (names allow '=')", r.ok(), String(r.status()));
  let link = "";
  for (let i = 0; i < 40 && !link; i++, await sleep(250)) link = q(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email='${em}' and kind='verify_email' order by created_at desc limit 1`);
  await ctx.request.get(link.replace(/^https?:\/\/[^/]+/, BASE), { maxRedirects: 0 });
  const enr = await post("/api/enroll", { code: C.sta.joinCode });
  check("…and joins Business Statistics with its code", enr.ok(), String(enr.status()));
  q(`update space_members set joined_at = now() - interval '14 days' where user_id = (select id from users where email = '${em}')`);
  await ctx.close();
});

// ---------------------------------------------------------------- 1. lecturer: teach page, this week, needs attention, CSV
await step("lecturer this week", async () => {
  const L = await signedIn(bioLecturer, { label: "bio lecturer" });
  const { page } = L;
  await page.goto(`${BASE}/app/spaces/${C.bio.id}/teach`);
  const week = await readWeekCard(page);
  await shot(page, "01-bio-teach-laptop.png", true);
  checkWeekCard("Cell Biology", week, C.bio.expected);
  check("Cell Biology: the most-missed idea is the one a few students keep failing (Anaerobic respiration)", week.ideas[0]?.label === C.bio.target, week.ideas[0]?.label);
  check("Cell Biology: a common mistake is shown for at least one idea", /Common mistake:/.test(week.text));
  check("Cell Biology: a practice link can be copied for an idea with an approved quiz", (await page.getByRole("button", { name: "Copy practice link for students" }).count()) > 0);
  check("Cell Biology: topics asked about are listed", week.topics.length > 0, week.topics.join(" | "));
  check("Cell Biology: the help list says it is not a ranking", /not ranking them/.test(week.text));
  const reasonsText = week.help.flatMap((h) => h.reasons).join(" | ");
  check("Cell Biology: reasons read in plain words (no activity / mastery / tests average)", /No activity/.test(reasonsText) && /(Last \d tests average|Last test) \d+%/.test(reasonsText), reasonsText.slice(0, 200));

  // Needs attention on the teach page uses the same rule.
  const helpNames = Object.keys(C.bio.expected.help);
  const seg = page.getByRole("button", { name: /^Needs attention \(/ });
  check(`"Needs attention (${helpNames.length})" counts the same students`, norm(await seg.innerText()) === `Needs attention (${helpNames.length})`, norm(await seg.innerText()));
  await seg.click();
  const rows = await page.locator('section[aria-labelledby="students-heading"] tbody tr').evaluateAll((trs) => trs.map((tr) => tr.querySelector(".font-semibold")?.textContent?.trim()));
  check('"Needs attention" shows exactly those students', sameSet(rows, helpNames), rows.join(", "));
  await shot(page, "02-bio-needs-attention.png");

  // The course CSV, as a lecturer (no emails).
  const csv = await downloadVia(page, page.getByTestId("this-week").getByRole("button", { name: "Download CSV" }), "bio-this-week.csv");
  const rowsCsv = parseCsv(csv.text);
  check("the CSV is named this-week-<date>.csv", /^this-week-\d{4}-\d{2}-\d{2}\.csv$/.test(csv.name), csv.name);
  const iHead = rowsCsv.findIndex((r) => r[0] === "idea");
  check("Section 1 has the right header", iHead > 0 && rowsCsv[iHead].join(",") === "idea,wrong_answers,students,repeat_mistakes,wrong_answers_week_before,change,common_mistake,common_mistake_students", rowsCsv[iHead]?.join(","));
  const ideaRows = rowsCsv.slice(iHead + 1).filter((r) => r[0] && r[0] !== "Definition" && r.length >= 6).slice(0, C.bio.expected.ideas.length);
  const ideaOk = C.bio.expected.ideas.every((i, n) => ideaRows[n]?.[0] === i.label && Number(ideaRows[n][1]) === i.wrong && Number(ideaRows[n][2]) === i.students && Number(ideaRows[n][3]) === i.repeat && Number(ideaRows[n][5]) === i.change);
  check("Section 1 rows match the seed (idea, wrong answers, students, repeats, change)", ideaOk, ideaRows.map((r) => r.slice(0, 6).join("/")).join("; "));
  const hHead = rowsCsv.findIndex((r) => r[0] === "name");
  check("Section 2 header has no email column for a lecturer", hHead > 0 && rowsCsv[hHead].join(",") === "name,reasons", rowsCsv[hHead]?.join(","));
  const helpRows = rowsCsv.slice(hHead + 1).filter((r) => r.length === 2 && r[0]);
  check("Section 2 lists the same students", sameSet(helpRows.map((r) => r[0]), helpNames), helpRows.map((r) => r[0]).join(", "));
  const tq = rowsCsv.find((r) => r[0] === "tutor_questions");
  check("Section 3 tutor_questions this week and the week before", tq && Number(tq[1]) === C.bio.expected.tutorQuestions && Number(tq[2]) === C.bio.expected.tutorQuestionsLastWeek, tq?.join(","));
  const ta = rowsCsv.find((r) => r[0] === "test_attempts");
  check("Section 3 test_attempts", ta && Number(ta[1]) === C.bio.expected.examAttempts, ta?.join(","));
  check("no cell would run as a spreadsheet formula", formulaCells(rowsCsv).length === 0, formulaCells(rowsCsv).slice(0, 3).join(" | "));
  check("no email address in a lecturer's CSV", !/@example\.com/.test(csv.text));
  check("no page errors (lecturer, laptop)", L.errors.length === 0, L.errors.slice(0, 3).join(" | "));
  await L.ctx.close();
});

await step("other courses this week", async () => {
  for (const [key, email, extra] of [["sta", staLecturer, extraSta], ["acc", accLecturer, {}]]) {
    const L = await signedIn(email, { label: `${key} lecturer` });
    await L.page.goto(`${BASE}/app/spaces/${C[key].id}/teach`);
    const week = await readWeekCard(L.page);
    checkWeekCard(C[key].name, week, C[key].expected, extra);
    check(`${C[key].name}: ${C[key].target} is among the most-missed ideas`, week.ideas.slice(0, 2).some((i) => i.label === C[key].target), week.ideas.map((i) => i.label).join(", "));
    await shot(L.page, `03-${key}-teach.png`, true);
    if (key === "sta") {
      const csv = await downloadVia(L.page, L.page.getByTestId("this-week").getByRole("button", { name: "Download CSV" }), "sta-this-week.csv");
      const rows = parseCsv(csv.text);
      const cell = rows.flat().find((c) => c.includes("HYPERLINK"));
      check("a formula-like student name is written as text ('=HYPERLINK…)", cell === `'${FORMULA_NAME}`, cell);
      check("no cell would run as a spreadsheet formula (Business Statistics)", formulaCells(rows).length === 0, formulaCells(rows).join(" | "));
    }
    check(`no page errors (${key} lecturer)`, L.errors.length === 0, L.errors.slice(0, 3).join(" | "));
    await L.ctx.close();
  }
});

// ---------------------------------------------------------------- 2. phone sizes and loading / error states on the teach page
await step("lecturer phone", async () => {
  const L = await signedIn(bioLecturer, { phone: true, label: "bio lecturer phone" });
  const { page } = L;
  await page.goto(`${BASE}/app/spaces/${C.bio.id}/teach`);
  await readWeekCard(page);
  await page.waitForTimeout(500);
  check("teach page: no sideways scroll on a phone", await fits(page));
  const small = await smallTargets(page);
  const mine = small.filter((s) => /this-week|Get your course ready|Course set-up/.test(s));
  check("teach page: every tap in the This week card and set-up checklist is at least 44 px", mine.length === 0, mine.slice(0, 6).join(" | "));
  check("teach page: every tap on the rest of the page is at least 44 px", small.length - mine.length === 0, small.filter((s) => !mine.includes(s)).slice(0, 8).join(" | "));
  await shot(page, "04-bio-teach-phone.png", true);
  // Loading: the card shows a spinner (and "Needs attention (…)") until the week arrives.
  await page.route("**/api/spaces/*/class-week", async (route) => {
    await sleep(2500);
    await route.continue();
  });
  await page.reload();
  check("loading: the card shows that it is loading", await visible(page.getByTestId("this-week").locator('[aria-busy="true"]'), 8000));
  check('loading: "Needs attention (…)" waits instead of showing a false 0', await visible(page.getByRole("button", { name: "Needs attention (…)" }), 8000));
  await shot(page, "05-loading.png");
  await page.unroute("**/api/spaces/*/class-week");
  // Error: a failed load says so and offers to try again.
  await page.route("**/api/spaces/*/class-week", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "The server is busy." }) }));
  await page.reload();
  check("error: the card says it couldn't load, with Try again", await visible(page.getByTestId("this-week").getByText("We couldn't load this week's summary", { exact: false }), 15000) && await visible(page.getByTestId("this-week").getByRole("button", { name: "Try again" })));
  check('error: "Needs attention (?)" shows the count is unknown', await visible(page.getByRole("button", { name: "Needs attention (?)" })));
  await shot(page, "06-error.png");
  await page.unroute("**/api/spaces/*/class-week");
  await page.getByTestId("this-week").getByRole("button", { name: "Try again" }).click();
  check("error: Try again loads the card", await visible(page.getByTestId("this-week").locator('section[aria-label="AI use this week"]'), 15000));
  check("no page errors (lecturer, phone)", L.errors.filter((e) => !/503/.test(e)).length === 0, L.errors.slice(0, 3).join(" | "));
  await L.ctx.close();
});

// ---------------------------------------------------------------- 7. heads of department and admins
function checkInstitutionRows(label, rows, keys, extras = {}) {
  for (const k of keys) {
    const r = rows.find((x) => x.name === C[k].name);
    const e = C[k].expected;
    const ex = extras[k] ?? {};
    const help = Object.keys(e.help).length + Object.keys(ex.help ?? {}).length;
    const enrolled = e.enrolled + (ex.enrolled ?? 0);
    check(`${label}: ${C[k].name} row shows ${help} of ${enrolled} needing help`, r && r.text.includes(`Students who need help${help} of ${enrolled}`), r?.text.slice(0, 200));
    check(`${label}: ${C[k].name} row shows ${plural(e.tutorQuestions, "tutor question")} and ${plural(e.examAttempts, "test")}`, r && r.text.includes(plural(e.tutorQuestions, "tutor question")) && r.text.includes(plural(e.examAttempts, "test")), r?.text.slice(0, 260));
    const top = e.ideas.slice(0, 3).map((i) => `${i.label} · ${plural(i.wrong, "wrong answer")}`);
    check(`${label}: ${C[k].name} row shows the top 3 ideas`, r && top.every((t) => r.text.includes(t)), r?.text.slice(0, 300));
  }
}
async function readInstitutionRows(page) {
  await page.getByTestId("institution-week").waitFor({ timeout: 20000 });
  return page.getByTestId("institution-week").locator("> li").evaluateAll((lis) =>
    lis.map((li) => ({ name: li.querySelector(".text-\\[16px\\]")?.textContent?.trim() ?? "", text: li.textContent.replace(/\s+/g, " ").trim(), href: li.querySelector("a")?.getAttribute("href") })),
  );
}
const INST_HEAD = "course,code,department,from,to,idea_1,idea_1_wrong,idea_2,idea_2_wrong,idea_3,idea_3_wrong,students_needing_help,enrolled_students,tutor_questions,students_using_tutor,marked_answers,whiteboard_lessons_used,quiz_attempts,practice_rounds,test_attempts,busiest_day";

await step("head of department", async () => {
  const H = await signedIn(seed.accounts.headOfDepartment.email, { label: "head of department" });
  const { page } = H;
  await page.goto(`${BASE}/institution/this-week`);
  const rows = await readInstitutionRows(page);
  await shot(page, "15-hod-this-week.png", true);
  const names = rows.map((r) => r.name);
  const business = [C.sta.name, C.acc.name];
  const scoped = sameSet(names, business);
  check("the head of department sees the School of Business courses only (department scoping)", scoped, names.join(", "));
  check('the role is labelled "Head of department" in the portal', /Head of department/.test(await page.locator("body").innerText()));
  check('the page says it covers "Every active course in School of Business"', await visible(page.getByText("Every active course in School of Business", { exact: false })));
  check("a head with one department gets no department filter", (await page.getByLabel("Department").count()) === 0);
  checkInstitutionRows("head of department", rows, ["sta", "acc"], { sta: extraSta });
  const body = await page.locator("main").innerText();
  check("the page names no student", !studentNames.some((n) => body.includes(n)));
  const csv = await downloadVia(page, page.getByRole("button", { name: "Download CSV" }), "hod-this-week.csv");
  const r = parseCsv(csv.text);
  check("the CSV is named this-week-courses-<date>.csv", /^this-week-courses-\d{4}-\d{2}-\d{2}\.csv$/.test(csv.name), csv.name);
  check("the CSV header is right", r[0]?.join(",") === INST_HEAD, r[0]?.join(","));
  const data = r.slice(1).filter((x) => x.length > 1);
  check("one CSV row per course shown", data.length === rows.length, `${data.length} rows, ${rows.length} courses`);
  const sta = data.find((x) => x[0] === C.sta.name);
  check("the Business Statistics row's numbers match", sta && Number(sta[11]) === Object.keys(C.sta.expected.help).length + 1 && Number(sta[12]) === C.sta.expected.enrolled + 1 && Number(sta[13]) === C.sta.expected.tutorQuestions && Number(sta[19]) === C.sta.expected.examAttempts, sta?.join(","));
  check("no student names or emails in the institution CSV", !studentNames.some((n) => csv.text.includes(n)) && !/@example\.com/.test(csv.text));
  check("no cell would run as a formula", formulaCells(r).length === 0, formulaCells(r).join(" | "));
  // A row opens that course's own week, with names, for the head.
  const link = rows.find((x) => x.name === C.sta.name)?.href;
  await page.goto(BASE + link);
  const week = await readWeekCard(page);
  check("opening a course from the list shows its This week with the help list", week.help.length === Object.keys(C.sta.expected.help).length + 1, String(week.help.length));
  check("no page errors (head of department)", H.errors.length === 0, H.errors.slice(0, 3).join(" | "));
  await H.ctx.close();
});

await step("admin", async () => {
  const A = await signedIn(seed.accounts.admin.email, { label: "admin" });
  const { page, api } = A;
  await page.goto(`${BASE}/institution/this-week`);
  const rows = await readInstitutionRows(page);
  check("the admin sees all 3 courses", sameSet(rows.map((r) => r.name), [C.bio.name, C.sta.name, C.acc.name]), rows.map((r) => r.name).join(", "));
  checkInstitutionRows("admin", rows, ["bio", "sta", "acc"], { sta: extraSta });
  const select = page.getByLabel("Department");
  const opts = await select.locator("option").allInnerTexts();
  check("the department filter lists both departments", sameSet(opts, ["All departments", "School of Business", "School of Health Sciences"]), opts.join(", "));
  await select.selectOption("School of Health Sciences");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="institution-week"] > li').length === 1, null, { timeout: 15000 }).catch(() => {});
  const filtered = await readInstitutionRows(page);
  check("filtering by School of Health Sciences shows Cell Biology only", filtered.length === 1 && filtered[0].name === C.bio.name, filtered.map((r) => r.name).join(", "));
  await shot(page, "16-admin-filtered.png", true);
  const csv = await downloadVia(page, page.getByRole("button", { name: "Download CSV" }), "admin-health.csv");
  const r = parseCsv(csv.text).filter((x) => x.length > 1);
  check("the CSV follows the filter (one row, Cell Biology)", r.length === 2 && r[1][0] === C.bio.name && r[1][2] === "School of Health Sciences", r.map((x) => x[0]).join(", "));
  // An admin may export student details: the course CSV then has emails.
  await page.goto(`${BASE}/app/spaces/${C.bio.id}/teach`);
  await readWeekCard(page);
  const course = await downloadVia(page, page.getByTestId("this-week").getByRole("button", { name: "Download CSV" }), "admin-bio.csv");
  const cr = parseCsv(course.text);
  const head = cr.find((x) => x[0] === "name");
  check("an admin's course CSV has an email column with the students' addresses", head?.join(",") === "name,email,reasons" && cr.filter((x) => x.length === 3 && /@example\.com$/.test(x[1])).length === Object.keys(C.bio.expected.help).length, head?.join(","));
  check("downloads are in the activity log", Number(q(`select count(*) from audit_log where action = 'report.export_class_week' and institution_id = '${seed.institution.id}'`)) >= 4);
  // Phone sizes on the institution page.
  const P = await signedIn(seed.accounts.admin.email, { phone: true, label: "admin phone" });
  await P.page.goto(`${BASE}/institution/this-week`);
  await readInstitutionRows(P.page);
  const small = await smallTargets(P.page);
  check("institution This week (phone): every tap is at least 44 px", small.length === 0, small.slice(0, 6).join(" | "));
  check("institution This week (phone): no sideways scroll", await fits(P.page));
  await shot(P.page, "17-admin-phone.png", true);
  // Loading, error and empty states.
  await P.page.route("**/api/institution/class-week*", async (route) => { await sleep(2500); await route.continue(); });
  await P.page.reload();
  check("institution page: loading is shown", await visible(P.page.locator('main [aria-busy="true"]'), 8000));
  await P.page.unroute("**/api/institution/class-week*");
  await P.page.route("**/api/institution/class-week*", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "The server is busy." }) }));
  await P.page.reload();
  check("institution page: an error says so with Try again", await visible(P.page.getByText("We couldn't load this week.", { exact: false }), 15000) && await visible(P.page.getByRole("button", { name: "Try again" })));
  await P.page.unroute("**/api/institution/class-week*");
  const real = await api("GET", "/api/institution/class-week");
  await P.page.route("**/api/institution/class-week*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...real.body, courses: [], departments: [] }) }));
  await P.page.reload();
  check("institution page: no courses shows a plain empty state", await visible(P.page.getByText("No active courses here"), 15000));
  await shot(P.page, "18-institution-empty.png");
  await P.ctx.close();
  // A real empty course: what the card says with no activity at all.
  const made = await api("POST", "/api/institution/courses", { name: "Introduction to Research Methods", courseCode: "RES 1001", department: "School of Health Sciences", teacherIds: [] });
  await page.goto(`${BASE}/app/spaces/${made.body.id}/teach`);
  const card = page.getByTestId("this-week");
  await card.locator('section[aria-label="AI use this week"]').waitFor({ timeout: 20000 });
  check('an empty course says "No answers yet this week."', await visible(card.getByText("No answers yet this week.")));
  check('…"Nobody needs help under this rule right now."', await visible(card.getByText("Nobody needs help under this rule right now.")));
  check('…"No topics recognised in tutor questions this week."', await visible(card.getByText("No topics recognised in tutor questions this week.")));
  check('…and the students list says "No students yet"', await visible(page.getByText("No students yet")));
  await shot(page, "19-empty-course.png", true);
  check("no page errors (admin)", A.errors.filter((e) => !/503/.test(e)).length === 0, A.errors.slice(0, 3).join(" | "));
  await A.ctx.close();
});

// ---------------------------------------------------------------- 3. exam review on the draft exam
await step("exam review", async () => {
  const L = await signedIn(accLecturer, { label: "acc lecturer" });
  const { page, api } = L;
  const id = C.acc.draft;
  await page.goto(`${BASE}/app/exams/${id}`);
  await page.getByRole("heading", { name: "Check the questions" }).waitFor({ timeout: 20000 });
  check('the draft says "Only you can see it"', await visible(page.getByText("Only you can see it")));
  const share = page.getByRole("button", { name: "Share with the class" });
  check("Share with the class is off while questions are unchecked", await share.isDisabled());
  check("the page says how many are checked", await visible(page.getByText("Check every question first: 0 of 6 checked", { exact: false })));
  check("the review list opens by itself and counts 0 of 6", await visible(page.getByText("0 of 6 checked", { exact: true })));
  const viaApi = await api("PATCH", `/api/exams/${id}`, { published: true });
  check("the server refuses to share it while questions are unchecked (409)", viaApi.status === 409 && viaApi.body?.code === "not_checked", `${viaApi.status} ${JSON.stringify(viaApi.body).slice(0, 120)}`);
  await shot(page, "07-review-start.png", true);
  const item = (n) => page.locator('section[aria-labelledby="review-heading"] > ol > li').nth(n);

  // Tick question 1.
  await item(0).getByRole("button", { name: "Mark as checked" }).click();
  check("ticking question 1 counts 1 of 6", await visible(page.getByText("1 of 6 checked", { exact: true })));
  check("question 1's button now says Checked", await visible(item(0).getByRole("button", { name: "Checked" })));

  // Edit question 2: a new wording and a topic tag; an edit counts as checked.
  await item(1).getByRole("button", { name: "Edit" }).click();
  const form = page.getByRole("form", { name: "Edit question 2" }).or(page.locator('[aria-label="Edit question 2"]'));
  await form.first().waitFor();
  await form.first().locator('textarea[id$="-prompt"]').fill("Every transaction is recorded in at least two accounts.");
  await form.first().locator('input[id$="-topic"]').fill("Double entry");
  await form.first().getByRole("button", { name: "Save and mark as checked" }).click();
  check("saving an edit says so and counts it as checked", await visible(page.getByText("Question 2 saved and marked as checked.")) && await visible(page.getByText("2 of 6 checked", { exact: true })));
  check("the edited question shows its new wording and topic tag", await visible(item(1).getByText("Every transaction is recorded in at least two accounts.")) && await visible(item(1).locator('[title="Topic: Double entry"]')));
  const stored = JSON.parse(q(`select questions->1 from exams where id = '${id}'`));
  check("the edit is stored, checked, with its topic", stored.prompt.startsWith("Every transaction") && stored.topic === "Double entry" && stored.reviewed === true, JSON.stringify(stored).slice(0, 160));

  // Delete question 6.
  await item(5).getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete question" }).click();
  check("deleting question 6 leaves 5 questions", await visible(page.getByText("Question 6 deleted.")) && await visible(page.getByText("2 of 5 checked", { exact: true })));
  check("the database has 5 questions", q(`select jsonb_array_length(questions) from exams where id = '${id}'`) === "5");

  // Replace question 3 with a new one (unchecked). The demo model always writes the same six questions, so question 3
  // is first reworded (through the same edit route) to leave the model a different question of that type to offer.
  {
    const qs = JSON.parse(q(`select questions from exams where id = '${id}'`));
    const { reviewed: _r, ...q3 } = qs[2];
    void _r;
    const r = await api("PATCH", `/api/exams/${id}/questions/2`, { count: qs.length, question: { ...q3, prompt: "Which part of the cell releases most of its energy?" } });
    if (r.status !== 200) throw new Error(`rewording question 3: ${r.status} ${JSON.stringify(r.body)}`);
    await page.reload();
    await page.getByRole("heading", { name: "Check the questions" }).waitFor({ timeout: 20000 });
  }
  const before = JSON.parse(q(`select questions->2 from exams where id = '${id}'`));
  await item(2).getByRole("button", { name: "Replace with a new question" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Replace it" }).click();
  const replaced = await visible(page.getByText("Question 3 replaced.", { exact: false }), 30000);
  const errText = replaced ? "" : norm(await page.locator('[role="alert"]').allInnerTexts().then((t) => t.join(" | ")));
  const after = JSON.parse(q(`select questions->2 from exams where id = '${id}'`));
  check("Replace with a new question writes a different, unchecked question of the same type", replaced && after.prompt !== before.prompt && after.type === before.type && after.reviewed === false, replaced ? after.prompt.slice(0, 80) : errText.slice(0, 200));
  await shot(page, "08-review-edited.png", true);

  // Mark the rest as checked, then share.
  await page.getByRole("button", { name: "Mark all as checked" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Yes, all checked" }).click();
  check('"Mark all as checked" checks the rest', await visible(page.getByText("Every question is marked as checked.")) && await visible(page.getByText("All checked", { exact: true })));
  check("Share with the class is on once all are checked", await share.isEnabled());
  await share.click();
  check('sharing works and says "Shared with the class"', await visible(page.getByText("Shared with the class")));
  check("the server recorded who approved it and when", q(`select (approved_by is not null and approved_at is not null and published)::text from exams where id = '${id}'`) === "true");
  await page.getByRole("button", { name: /Check questions and answers|See questions and answers/ }).click().catch(() => {});
  const checkedBtn = item(0).getByRole("button", { name: "Checked" });
  if (await checkedBtn.count()) check("a shared exam's questions can't be unchecked", await checkedBtn.isDisabled());
  await shot(page, "09-review-shared.png", true);
  check("no page errors (exam review)", L.errors.length === 0, L.errors.slice(0, 3).join(" | "));

  // Phone: tap sizes on the exam page with the review open.
  const P = await signedIn(accLecturer, { phone: true, label: "acc lecturer phone" });
  await P.page.goto(`${BASE}/app/exams/${C.acc.week1}`);
  await P.page.getByRole("button", { name: /questions and answers/ }).click();
  await P.page.getByRole("heading", { name: /Check the questions|Questions and answers/ }).waitFor();
  const small = await smallTargets(P.page);
  check("exam page (phone): every tap is at least 44 px", small.length === 0, small.slice(0, 8).join(" | "));
  check("exam page (phone): no sideways scroll", await fits(P.page));
  await shot(P.page, "10-exam-phone.png", true);
  await P.ctx.close();
  await L.ctx.close();
});

// ---------------------------------------------------------------- 4. marks, topics and the mark scheme
await step("marks and mark scheme", async () => {
  const L = await signedIn(accLecturer, { label: "acc lecturer" });
  const { page } = L;
  await page.goto(`${BASE}/app/exams/${C.acc.week1}`);
  await page.getByText("Students' attempts").waitFor({ timeout: 20000 });
  const marks = await page.locator("span", { hasText: /^marks$/ }).locator("xpath=preceding-sibling::span[1]").first().innerText().catch(() => "");
  check("the exam shows 10 marks in all (1+1+2+1+1+4)", marks === "10", marks);
  check("the class average by topic is shown, weakest first", await visible(page.getByText("Class average by topic")));
  const topics = await page.locator("text=Class average by topic").locator("xpath=ancestor::div[contains(@class,'grid')][1]//li").allInnerTexts();
  check("topics in the average are the exam's topics", topics.some((t) => /Foundations|Non-current assets/.test(t)), topics.map(norm).join(" | "));
  const attempts = await page.locator('section[aria-labelledby="class-attempts-heading"] li').count();
  check(`the class's attempts are listed (${C.acc.expected.enrolled - 1} took the Week 1 test)`, attempts >= 9, String(attempts));
  await page.getByRole("link", { name: "Mark scheme" }).click();
  await page.waitForURL(/mark-scheme/);
  await page.getByRole("heading", { name: /Week 1 test/ }).waitFor();
  check('the mark scheme says "6 questions · 10 marks"', await visible(page.getByText("6 questions · 10 marks")));
  check("the mark scheme totals 10 marks", await visible(page.getByText("Total: 10 marks")));
  check("each question shows its marks and topic tag", (await page.locator("li.mark-row").count()) === 6 && (await page.locator('li.mark-row [title^="Topic: "]').count()) === 6);
  check("the depreciation question shows 2 marks and its worked answer", await visible(page.locator("li.mark-row").nth(2).getByText("2 marks")) && await visible(page.getByText("200,000 RWF", { exact: false })));
  check("the written question shows its key points", await visible(page.getByText("Key points (marks shared between them)")));
  check("Print is offered", await visible(page.getByRole("button", { name: "Print" })));
  await shot(page, "11-mark-scheme.png", true);
  const P = await signedIn(accLecturer, { phone: true, label: "mark scheme phone" });
  await P.page.goto(`${BASE}/app/exams/${C.acc.week1}/mark-scheme`);
  await P.page.getByText("Total: 10 marks").waitFor();
  const small = await smallTargets(P.page);
  check("mark scheme (phone): every tap is at least 44 px", small.length === 0, small.join(" | "));
  await P.ctx.close();
  check("no page errors (mark scheme)", L.errors.length === 0, L.errors.slice(0, 3).join(" | "));
  await L.ctx.close();
});

// ---------------------------------------------------------------- 5. marking answers that wait for the lecturer
await step("marking pending answers", async () => {
  const L = await signedIn(bioLecturer, { label: "bio lecturer marking" });
  const { page, api } = L;
  const pending = C.bio.expected.pending.filter((p) => p.exam === "week1");
  await page.goto(`${BASE}/app/exams/${C.bio.week1}`);
  await page.getByText("Students' attempts").waitFor({ timeout: 20000 });
  const n = pending.length;
  check(`"${n} attempts have answers to mark"`, await visible(page.getByText(`${n} attempts have answers to mark`)));
  // Prefer a student the rule lists for a low test average, to see whether unmarked answers caused it.
  const who = (pending.find((p) => (C.bio.expected.help[p.student] ?? []).includes("tests")) ?? pending[0]).student;
  // Answers still waiting for the lecturer count as 0 in the "tests average" reason: a student can be listed only
  // because their written answers aren't marked yet. (Expected to pass once lib/classview.ts leaves them out.)
  const weekBefore = await api("GET", `/api/spaces/${C.bio.id}/class-week`);
  const listed = weekBefore.body.help.students.find((x) => x.name === who);
  const rows = q(`select string_agg(round((a.score / a.max_score)::numeric, 2)::text || '/' || coalesce(a.results->>'pendingCount', (select count(*) from jsonb_array_elements(a.results) r where (r->>'pending')::boolean)::text), ' ') from (select * from attempts where user_id = (select id from users where name = '${who}' and email like '%.${seed.run}@example.com') and submitted_at is not null order by submitted_at desc limit 3) a`);
  check(`${who} isn't listed for a low test average made only of answers not yet marked`, !listed?.reasons.some((r) => r.code === "tests"), `${listed ? listed.reasons.map((r) => r.text).join("; ") : "not listed"}; last marks/pending: ${rows}`);
  const row = page.locator('section[aria-labelledby="class-attempts-heading"] li', { hasText: who });
  await row.getByRole("button", { name: /^Mark \d+$/ }).click();
  const dialog = page.getByRole("dialog");
  check(`the marking dialog opens for ${who}`, await visible(dialog.getByText(`Written answers: ${who}`)));
  check("the waiting answer is shown with To mark", await visible(dialog.getByText("To mark")) && await visible(dialog.getByText("Muscles use lots of energy", { exact: false })));
  await dialog.getByLabel(/Mark/).first().fill("5");
  await dialog.getByRole("button", { name: "Save marks" }).click();
  check("a mark above the question's marks is refused in plain words", await visible(dialog.getByText("give a mark from 0 to 2", { exact: false })));
  await dialog.getByLabel(/Mark/).first().fill("1.5");
  await dialog.getByLabel(/Comment for the student/).fill("Good start: say that respiration makes the ATP.");
  await shot(page, "12-marking.png");
  await dialog.getByRole("button", { name: "Save marks" }).click();
  await dialog.waitFor({ state: "hidden" });
  check(`after marking, "${n - 1 === 1 ? "1 attempt has" : `${n - 1} attempts have`} answers to mark"`, await visible(page.getByText(`${n - 1 === 1 ? "1 attempt has" : `${n - 1} attempts have`} answers to mark`)));
  const data = await api("GET", `/api/exams/${C.bio.week1}`);
  const a = data.body.classAttempts.find((x) => x.name === who);
  check("the attempt no longer waits and the mark is added", a && a.pendingCount === 0 && Number(a.score) >= 1.5, JSON.stringify(a ?? {}).slice(0, 160));
  check("marking is in the activity log (ids only)", q(`select count(*) from audit_log where action = 'attempt.mark' and institution_id = '${seed.institution.id}'`) !== "0");
  check("no page errors (marking)", L.errors.length === 0, L.errors.slice(0, 3).join(" | "));
  await L.ctx.close();
});

// ---------------------------------------------------------------- 6. the mock exam, student side, and what students never see
await step("student mock and privacy", async () => {
  const me = seed.accounts.students.find((s) => s.seats[0].course === "bio" && s.seats[0].profile === "average" && !s.minor && !seed.mockTakers.includes(s.name));
  const S = await signedIn(me.email, { label: "student", expect4xx: ["/class-week", "/dashboard", "/api/institution", "/mark-scheme"] });
  const { page, api } = S;
  await page.goto(`${BASE}/app/exams/${C.bio.mock}`);
  check("the mock exam says it is timed with no tutor", await visible(page.getByText("Mock exam: timed, no tutor").first(), 20000));
  const exam = await api("GET", `/api/exams/${C.bio.mock}`);
  check("the tutor is off for the mock", exam.body.exam.helpLevel === "off", exam.body.exam.helpLevel);
  check("a student's exam has no answers or class list in it", !exam.body.classAttempts && exam.body.exam.questions.every((x) => x.answer === undefined && x.modelAnswer === undefined), Object.keys(exam.body).join(","));
  await page.getByRole("button", { name: /Start exam|Continue the exam/ }).click();
  await page.waitForURL(/\/app\/attempts\//, { timeout: 20000 });
  const attemptId = page.url().split("/attempts/")[1].split(/[?#]/)[0];
  // Answer through the autosave the page uses, then hand in on screen.
  await api("PATCH", `/api/attempts/${attemptId}`, { answers: { 0: 1, 1: false, 2: 2, 3: "dioxide", 4: true, 5: "Muscles need lots of ATP from mitochondria." } });
  await page.reload();
  await page.getByRole("button", { name: "Hand in", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Hand in now" }).click();
  const hidden = await visible(page.getByText("Mock exam: the answers and feedback open when your time is up", { exact: false }), 20000);
  check("after hand-in, the mock keeps answers and feedback hidden until the time ends", hidden);
  check("…and shows no explanation of any question yet", !(await page.getByText("Only 2 ATP per glucose.").count()));
  const ms = await api("GET", `/api/exams/${C.bio.mock}/mark-scheme`);
  check("…and the mark scheme is closed to the student (403)", ms.status === 403, `${ms.status} ${ms.body?.code}`);
  const att = await api("GET", `/api/attempts/${attemptId}`);
  check("…and the attempt's results carry no per-question feedback", att.body.attempt.results?.feedbackHidden === true && att.body.attempt.results.results.length === 0);
  await shot(page, "13-mock-hidden.png", true);
  // The time ends (moved 25 minutes back): the feedback opens.
  q(`update attempts set started_at = started_at - interval '25 minutes', submitted_at = submitted_at - interval '25 minutes' where id = '${attemptId}'`);
  await page.reload();
  check("once the time is up, the feedback opens", await visible(page.getByText("Only 2 ATP per glucose.").first(), 20000) && !(await page.getByText("open when your time is up", { exact: false }).count()));
  check("…and so does the mark scheme", (await api("GET", `/api/exams/${C.bio.mock}/mark-scheme`)).status === 200);
  await shot(page, "14-mock-open.png", true);

  // Never classmates' names or ranks: the student's own pages.
  const others = studentNames.filter((n) => n !== me.name);
  const leaks = [];
  for (const p of [`/app/spaces/${C.bio.id}`, `/app/exams/${C.bio.week1}`, `/app/exams/${C.bio.mock}`, `/app/attempts/${attemptId}`, "/app"]) {
    await page.goto(BASE + p);
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(800);
    const text = await page.locator("body").innerText();
    for (const n of others) if (text.includes(n)) leaks.push(`${p}: ${n}`);
    if (/\b(rank(ed|ing)?|leaderboard|top of the class|position in (the )?class)\b/i.test(text)) leaks.push(`${p}: rank wording`);
  }
  check("no classmate's name or rank appears on the student's pages", leaks.length === 0, leaks.slice(0, 5).join(" | "));
  const week = await api("GET", `/api/spaces/${C.bio.id}/class-week`);
  check("the course's This week is closed to students", week.status === 403 || week.status === 404, String(week.status));
  const csv = await api("GET", `/api/spaces/${C.bio.id}/class-week?format=csv`);
  check("…and so is its CSV", csv.status === 403 || csv.status === 404, String(csv.status));
  const dash = await api("GET", `/api/spaces/${C.bio.id}/dashboard`);
  check("the class dashboard is closed to students", dash.status === 403 || dash.status === 404, String(dash.status));
  const inst = await api("GET", "/api/institution/class-week");
  check("the institution's This week is closed to students", inst.status === 403 || inst.status === 404, String(inst.status));
  const read = await api("GET", `/api/spaces/${C.bio.id}/readiness`);
  check("the set-up checklist is closed to students", read.status === 403 || read.status === 404, String(read.status));
  await page.goto(`${BASE}/app/spaces/${C.bio.id}/teach`);
  check("the teach page tells a student it is for lecturers", await visible(page.getByText("This page is for the class's lecturers")));
  const text = await page.locator("body").innerText();
  check("…and shows no classmate's name", !others.some((n) => text.includes(n)));
  check("no page errors (student)", S.errors.length === 0, S.errors.slice(0, 3).join(" | "));
  await S.ctx.close();
});

// ---------------------------------------------------------------- 8. course readiness
await step("course readiness", async () => {
  const B = await signedIn(bioLecturer, { label: "bio readiness" });
  await B.page.goto(`${BASE}/app/spaces/${C.bio.id}`);
  check('Cell Biology (fully set up) says "All done"', await visible(B.page.getByText("Get your course ready").locator("xpath=..").getByText("All done"), 20000));
  await shot(B.page, "20-bio-ready.png");
  await B.ctx.close();

  const S = await signedIn(staLecturer, { label: "sta readiness" });
  const { page } = S;
  await page.goto(`${BASE}/app/spaces/${C.sta.id}`);
  const head = page.getByText("Get your course ready").locator("xpath=..");
  check('Business Statistics (no lesson yet) says "3 of 4 done"', await visible(head.getByText("3 of 4 done"), 20000));
  const prepare = page.getByRole("button", { name: "Prepare now" });
  check("its material offers Prepare now", await visible(prepare));
  await shot(page, "21-sta-not-ready.png");
  await prepare.click();
  check("after Prepare now the lesson, quiz and flashcards are being made", await visible(page.getByText(/being made|Working…/).first(), 10000));
  check("…and the checklist reaches All done by itself (polling)", await visible(head.getByText("All done"), 120000));
  await shot(page, "22-sta-ready.png");
  const sets = q(`select string_agg(kind || ':' || status, ',' order by kind) from study_sets where document_id = '${C.sta.docId}' and kind in ('whiteboard','quiz','flashcards')`);
  check("the three sets exist and are ready", sets === "flashcards:ready,quiz:ready,whiteboard:ready", sets);
  await S.ctx.close();

  // Upload with "Get it ready for students" ticked (the default).
  const A = await signedIn(accLecturer, { label: "acc upload" });
  await A.page.goto(`${BASE}/app/spaces/${C.acc.id}`);
  await A.page.getByRole("button", { name: "Add material" }).first().click();
  const dialog = A.page.getByRole("dialog");
  await dialog.getByRole("button", { name: /Paste text/ }).click();
  await dialog.getByPlaceholder("e.g. Week 3 notes").fill("Unit 3: Inventory valuation");
  await dialog.getByPlaceholder("Paste your notes here").fill("Inventory is valued at the lower of cost and net realisable value. FIFO assumes the first items bought are the first sold. ".repeat(6));
  const tick = dialog.getByRole("checkbox", { name: /Get it ready for students/ });
  check('"Get it ready for students" is offered and ticked by default', await visible(tick) && await tick.isChecked());
  await shot(A.page, "23-upload-prepare.png");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await dialog.waitFor({ state: "hidden", timeout: 20000 }).catch(() => {});
  const docId = await (async () => { for (let i = 0; i < 40; i++, await sleep(500)) { const id = q(`select id from documents where space_id = '${C.acc.id}' and title = 'Unit 3: Inventory valuation' order by created_at desc limit 1`); if (id) return id; } return ""; })();
  check("the material is added", !!docId);
  let ready = "";
  for (let i = 0; i < 120 && ready !== "flashcards:ready,quiz:ready,whiteboard:ready"; i++, await sleep(1000)) ready = q(`select coalesce(string_agg(kind || ':' || status, ',' order by kind), '') from study_sets where document_id = '${docId}' and kind in ('whiteboard','quiz','flashcards')`);
  check("its lesson, quiz and flashcards are made after it is read", ready === "flashcards:ready,quiz:ready,whiteboard:ready", ready);
  await A.page.reload();
  const row = A.page.locator("li", { hasText: "Unit 3: Inventory valuation" }).filter({ hasText: "Flashcards" }).first();
  const approved = q(`select bool_and(approved_at is not null)::text from study_sets where document_id = '${docId}' and kind in ('whiteboard','quiz','flashcards')`);
  const chips = norm(await row.innerText().catch(() => ""));
  check("the checklist shows the new material's Lesson, Quiz and Flashcards as ready", /Lesson/.test(chips) && /Quiz/.test(chips) && /Flashcards/.test(chips) && !/being made|failed|stuck/.test(chips), chips.slice(0, 160));
  check(`…marked "not checked" until the lecturer approves them (approved: ${approved})`, approved === "true" ? !/not checked/.test(chips) : (chips.match(/not checked/g) ?? []).length === 3, chips.slice(0, 160));
  await shot(A.page, "24-acc-after-upload.png", true);
  const P = await signedIn(accLecturer, { phone: true, label: "acc readiness phone" });
  await P.page.goto(`${BASE}/app/spaces/${C.acc.id}`);
  await P.page.getByText("Get your course ready").waitFor({ timeout: 20000 });
  await P.page.waitForTimeout(800);
  const small = await smallTargets(P.page);
  const mine = small.filter((s) => /Get your course ready/.test(s));
  check("the set-up checklist's taps are at least 44 px (phone)", mine.length === 0, mine.join(" | "));
  check("the course page (phone) has no sideways scroll", await fits(P.page));
  await shot(P.page, "25-acc-readiness-phone.png", true);
  await P.ctx.close();
  check("no page errors (readiness)", A.errors.length === 0 && S.errors.length === 0, [...A.errors, ...S.errors].slice(0, 3).join(" | "));
  await A.ctx.close();
});

await browser.close();

/* ---------------------------------------------------------------- report */
section = "page errors";
check("no uncaught page errors anywhere", pageErrors.length === 0, pageErrors.slice(0, 5).join(" | "));
console.log("\n=== Summary ===");
let pass = 0, fail = 0;
for (const [name, s] of sections) {
  pass += s.pass;
  fail += s.fail;
  console.log(`${s.fail ? "✗" : "✓"} ${name}: ${s.pass} passed, ${s.fail} failed`);
}
console.log(`\n${pass} passed, ${fail} failed. Screenshots in ${OUT}`);
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ pass, fail, results }, null, 2));
process.exit(fail ? 1 : 0);
