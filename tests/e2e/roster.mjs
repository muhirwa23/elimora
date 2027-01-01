import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/roster";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const stamp = Date.now().toString(36);
fs.mkdirSync(OUT, { recursive: true });
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
// Class lists from a spreadsheet, in the browser: a school admin adds a class of 40 from a CSV (with the usual
// mistakes in it), sees a clear preview, sends the invitations, and can't go past the school's seats.
// Run against the dev server: node tests/e2e/roster.mjs (PW_MODULE / CHROMIUM_PATH as the other browser tests).
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
const ip = "198.51.100.96";
const hdr = { origin: BASE, "x-forwarded-for": ip };
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { "x-forwarded-for": ip } });
ctx.setDefaultTimeout(20000);
const em = `roster-${stamp}@example.com`;
const pw = `RosterPass-${stamp}`;
const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: "Roster Admin", password: pw, mode: "institution", institutionName: `Roster School ${stamp}`, kind: "school", email: em, birthYear: 1985 }, headers: hdr });
if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
await sleep(500);
await ctx.request.get(BASE + mailLink(em).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0, headers: hdr });
if (!(await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: em, password: pw }, headers: hdr })).ok()) throw new Error("sign in");
const call = async (method, p, data) => (await ctx.request.fetch(BASE + p, { method, data, headers: hdr })).json().catch(() => ({}));
const course = await call("POST", "/api/spaces", { name: "S5 Biology" });
const inst = q(`select institution_id from spaces where id='${course.id}'`);
let pass = 0, fail = 0;
const check = (ok, what) => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
};
// 40 rows: 34 good (10 of them under 16), one bad email, one with no name (allowed: the student types their name
// when they join), a repeated student, the admin herself, an unknown course and a course given by its name.
const rows = [["name", "email", "birth year", "course"]];
for (let i = 1; i <= 34; i++) rows.push([`Student ${i} Uwase`, `r-${stamp}-${i}@example.com`, String(i <= 10 ? 2012 : 2008), i % 2 ? "S5 Biology" : ""]);
rows.push(["Bad Email", "not-an-email", "2008", ""]);
rows.push(["", `r-${stamp}-noname@example.com`, "2008", ""]);
rows.push(["Student 3 Uwase", `r-${stamp}-3@example.com`, "2012", ""]);
rows.push(["Roster Admin", em, "1985", ""]);
rows.push(["Lost Course", `r-${stamp}-lost@example.com`, "2008", "Chemistry 9"]);
rows.push(["Named Course", `r-${stamp}-named@example.com`, "2008", "s5 biology"]);
const csv = rows.map((x) => x.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\r\n");
fs.writeFileSync(path.join(OUT, "class.csv"), "\ufeff" + csv);

const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(`${BASE}/institution/students`);
await page.getByRole("button", { name: "Add from a spreadsheet" }).click();
await page.locator('input[type="file"]').setInputFiles(path.join(OUT, "class.csv"));
await page.getByText(/ready/).first().waitFor();
const dialog = page.getByRole("dialog");
const text = await dialog.innerText();
await page.screenshot({ path: path.join(OUT, "roster-preview.png") });
check(/36 ready/.test(text), `36 rows ready (34 good, the one with no name, the course given by its name): ${text.match(/\d+ ready/)?.[0]}`);
check(/already members/.test(text), "the admin's own row is shown as already a member");
check(/3 to fix/.test(text), "3 rows to fix (bad email, repeat, unknown course)");
check(/10 under 16|11 under 16/.test(text), `students under 16 are flagged: ${text.match(/\d+ under 16/)?.[0]}`);
check(/consent/i.test(text), "the preview says the tutor waits for a guardian's consent for under-16s");
const send = dialog.getByRole("button", { name: /^Send \d+ invitations?$/ });
check(await send.isEnabled(), `send button ready: ${await send.innerText()}`);
const t0 = Date.now();
await send.click();
await dialog.getByText(/invitations? sent/).waitFor({ timeout: 60000 });
const sendMs = Date.now() - t0;
const after = await dialog.innerText();
await page.screenshot({ path: path.join(OUT, "roster-sent.png") });
check(/36 invitations sent/.test(after), `36 invitations sent in ${(sendMs / 1000).toFixed(1)} s`);
const invites = Number(q(`select count(*) from invitations where institution_id='${inst}' and email like 'r-${stamp}-%'`));
check(invites === 36, `36 invitations saved (${invites})`);
const minors = Number(q(`select count(*) from invitations where institution_id='${inst}' and email like 'r-${stamp}-%' and stated_birth_year >= 2011`));
check(minors === 10, `the 10 under-16 birth years are kept on their invitations (${minors})`);
const inCourse = Number(q(`select count(*) from invitations where institution_id='${inst}' and email like 'r-${stamp}-%' and course_id = '${course.id}'`));
check(inCourse >= 18, `students with a course are invited into it (${inCourse})`);
const mails = Number(q(`select count(*) from mail_outbox where to_email like 'r-${stamp}-%'`));
check(mails === 36, `one email each (${mails})`);
// Seats: the trial has 50. 36 invitations hold seats, so 20 more can't all go.
await dialog.getByRole("button", { name: "Import another list" }).click();
const more = [["name", "email"], ...Array.from({ length: 20 }, (_, i) => [`Extra ${i + 1} Mugisha`, `r-${stamp}-x${i + 1}@example.com`])];
fs.writeFileSync(path.join(OUT, "more.csv"), more.map((x) => x.join(",")).join("\n"));
await page.locator('input[type="file"]').setInputFiles(path.join(OUT, "more.csv"));
await page.getByText(/ready/).first().waitFor();
const seatText = await dialog.innerText();
await page.screenshot({ path: path.join(OUT, "roster-seats.png") });
const send2 = dialog.getByRole("button", { name: /^Send \d+ invitations?$/ });
check(!(await send2.isEnabled()), "sending is blocked when the list needs more seats than the school has");
check(/free student places/i.test(seatText) && /Licence/.test(seatText), `the seat problem is explained: ${seatText.match(/You have[^.\n]*/)?.[0]}`);
// Phone: the dialog fits the screen.
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(400);
const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
check(!wide, "no sideways scroll on a phone");
await page.screenshot({ path: path.join(OUT, "roster-phone.png") });
check(errors.length === 0, `no page errors ${errors.slice(0, 3).join(" | ")}`);
console.log(`${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
