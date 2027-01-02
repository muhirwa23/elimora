// Measures the class view and the head-of-department view at a realistic size (after scripts/seed-scale.mjs).
// Each staff screen's data calls are timed several times (median and slowest), then each screen is opened in a
// browser and timed until its main content shows. Prints a table and fails if a limit is broken.
//   BASE=http://localhost:3300 node tests/perf/scale-views.mjs
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3300";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const RUNS = Number(process.env.RUNS || 5);
const API_LIMIT_MS = Number(process.env.API_LIMIT_MS || 1500);
const PAGE_LIMIT_MS = Number(process.env.PAGE_LIMIT_MS || 4000);
const q = (s) => execFileSync("psql", [DB, "-tAc", s]).toString().trim();
q("delete from rate_limits");
const seed = JSON.parse(fs.readFileSync(process.env.SEED_JSON || "/tmp/sample-class.json", "utf8"));
const scale = q(`select id from spaces where institution_id = '${seed.institution.id}' and name like 'Scale %' order by name limit 1`);
if (!scale) throw new Error("Run scripts/seed-scale.mjs first.");
const students = Number(q(`select count(*) from space_members where space_id = '${scale}' and role = 'student'`));
const deptStudents = Number(q(`select count(distinct m.user_id) from space_members m join spaces s on s.id = m.space_id where s.institution_id = '${seed.institution.id}' and m.role = 'student'`));
const exam = q(`select id from exams where space_id = '${scale}' and title like '%Week 1%' limit 1`);
console.log(`Course: ${students} students. School: ${deptStudents} students.\n`);

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--disable-gpu"] } : {});
let ip = 40;
async function as(email) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, extraHTTPHeaders: { "x-forwarded-for": `198.18.1.${ip++}` } });
  const r = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email, password: seed.password }, headers: { origin: BASE } });
  if (!r.ok()) throw new Error(`sign in ${email}: ${r.status()}`);
  return ctx;
}
const rows = [];
let bad = 0;
async function timeApi(ctx, who, p) {
  const ms = [];
  let size = 0, status = 0;
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    const r = await ctx.request.get(BASE + p, { headers: { origin: BASE }, timeout: 60000, failOnStatusCode: false });
    const body = await r.body();
    ms.push(performance.now() - t);
    size = body.length;
    status = r.status();
  }
  ms.sort((a, b) => a - b);
  const med = ms[Math.floor(ms.length / 2)], max = ms[ms.length - 1];
  const ok = status === 200 && med <= API_LIMIT_MS;
  if (!ok) bad++;
  rows.push(`${ok ? "ok  " : "SLOW"} ${who.padEnd(9)} ${p.replace(/[0-9a-f-]{36}/g, ":id").padEnd(44)} ${status} median ${med.toFixed(0).padStart(5)} ms  slowest ${max.toFixed(0).padStart(5)} ms  ${(size / 1024).toFixed(0).padStart(5)} KB`);
}
async function timePage(ctx, who, p, ready) {
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE + p, { waitUntil: "domcontentloaded" }).catch(() => {}); // warm
  const t = performance.now();
  await page.goto(BASE + p, { waitUntil: "domcontentloaded" });
  const shown = await ready(page).then(() => true, () => false);
  const ms = performance.now() - t;
  const ok = shown && ms <= PAGE_LIMIT_MS && !errors.length;
  if (!ok) bad++;
  rows.push(`${ok ? "ok  " : "SLOW"} ${who.padEnd(9)} page ${p.replace(/[0-9a-f-]{36}/g, ":id").padEnd(39)} ${shown ? "shown" : "NOT SHOWN"} in ${ms.toFixed(0).padStart(5)} ms${errors.length ? `  errors: ${errors[0]}` : ""}`);
  await page.close();
}

const lecturer = await as(seed.accounts.lecturers.bio.email);
for (const p of [`/api/spaces/${scale}/dashboard`, `/api/spaces/${scale}/class-week`, `/api/spaces/${scale}/readiness`, `/api/spaces/${scale}/memory`, `/api/spaces/${scale}/adaptive`, `/api/exams/${exam}`]) await timeApi(lecturer, "lecturer", p);
await timePage(lecturer, "lecturer", `/app/spaces/${scale}/teach`, (pg) => pg.getByRole("heading", { name: "Students", exact: true }).waitFor({ timeout: 20000 }).then(() => pg.getByText("Ideas students got wrong most").waitFor({ timeout: 20000 })));
await timePage(lecturer, "lecturer", `/app/exams/${exam}`, (pg) => pg.getByText(/attempt|handed in/i).first().waitFor({ timeout: 20000 }));

for (const [who, email] of [["head", seed.accounts.headOfDepartment.email], ["admin", seed.accounts.admin.email]]) {
  const ctx = await as(email);
  for (const p of ["/api/institution/overview", "/api/institution/dashboard", "/api/institution/class-week", "/api/institution/reports", "/api/institution/time-saved?days=90", "/api/institution/members?group=students&sort=activity", "/api/institution/courses"]) await timeApi(ctx, who, p);
  await timePage(ctx, who, "/institution", (pg) => pg.locator("main").getByText(/students/i).first().waitFor({ timeout: 20000 }));
  await timePage(ctx, who, "/institution/this-week", (pg) => pg.locator("main h1, main h2").first().waitFor({ timeout: 20000 }));
  await timePage(ctx, who, "/institution/reports", (pg) => pg.getByTestId("time-saved-total").waitFor({ timeout: 20000 }));
  await timePage(ctx, who, "/institution/students", (pg) => pg.locator("main table, main ul").first().waitFor({ timeout: 20000 }));
}
// A school bigger than one list: the admin is told how many there are, and a search on the server finds anyone.
{
  const ctx = await as(seed.accounts.admin.email);
  const all = await (await ctx.request.get(`${BASE}/api/institution/members?group=students`, { headers: { origin: BASE } })).json();
  const total = Number(q(`select count(*) from memberships where institution_id = '${seed.institution.id}' and role = 'student'`));
  const last = q(`select u.email from memberships m join users u on u.id = m.user_id where m.institution_id = '${seed.institution.id}' and m.role = 'student' order by lower(u.name) desc, u.email desc limit 1`);
  const found = await (await ctx.request.get(`${BASE}/api/institution/members?group=students&q=${encodeURIComponent(last)}`, { headers: { origin: BASE } })).json();
  const okList = all.total === total && all.truncated === (total > all.members.length) && found.members.some((m) => m.email === last);
  if (!okList) bad++;
  rows.push(`${okList ? "ok  " : "FAIL"} admin     student list: ${all.members.length} listed of ${all.total} (school has ${total}), truncated=${all.truncated}; search finds the last student: ${found.members.some((m) => m.email === last)}`);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/institution/students`);
  const line = await page.getByTestId("students-count").innerText({ timeout: 20000 }).catch(() => "");
  const rowsDrawn = await page.locator("main tbody tr").count();
  const okPage = rowsDrawn <= 100 && /Showing 100 of/.test(line) && (!all.truncated || /search to find anyone/.test(line));
  if (!okPage) bad++;
  rows.push(`${okPage ? "ok  " : "FAIL"} admin     students page draws ${rowsDrawn} rows at first: "${line.replace(/\s+/g, " ").slice(0, 140)}"`);
}
{
  const ctx = await as(seed.accounts.lecturers.bio.email);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app/spaces/${scale}/teach`);
  await page.getByTestId("students-paging").waitFor({ timeout: 20000 }).catch(() => {});
  const drawn = await page.locator("section[aria-labelledby=students-heading] tbody tr").count();
  const name = q(`select u.name from space_members m join users u on u.id = m.user_id where m.space_id = '${scale}' and m.role = 'student' order by u.email desc limit 1`);
  await page.getByLabel("Find a student by name or email").fill(name);
  await page.waitForTimeout(400);
  const hits = await page.locator("section[aria-labelledby=students-heading] tbody tr", { hasText: name }).count();
  const okClass = drawn === 50 && hits >= 1;
  if (!okClass) bad++;
  rows.push(`${okClass ? "ok  " : "FAIL"} lecturer  class list draws ${drawn} of ${students} at first; search for "${name}" finds ${hits}`);
}
await browser.close();
console.log(rows.join("\n"));
console.log(`\n${bad ? `${bad} over the limit` : "all within the limits"} (data ${API_LIMIT_MS} ms median, screens ${PAGE_LIMIT_MS} ms)`);
process.exit(bad ? 1 : 0);
