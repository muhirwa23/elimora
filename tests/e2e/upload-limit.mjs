// The upload box gives the server's own size limit and refuses a bigger file before sending it (Vercel takes 4 MB).
// Run against a production build started with MAX_UPLOAD_MB=4: BASE=http://localhost:3300 node tests/e2e/upload-limit.mjs
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3300";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const LIMIT = Number(process.env.EXPECT_MB || 4);
const stamp = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => execSync(`psql "${DB}" -tAc "${s.replace(/"/g, '\\"')}"`).toString().trim();
execSync(`psql "${DB}" -qc "delete from rate_limits"`);

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
const ip = "198.51.100.91";
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { "x-forwarded-for": ip } });
const hdr = { origin: BASE, "x-forwarded-for": ip };
const em = `limit-${stamp}@example.com`;
const pw = `LimitPass-${stamp}`;
const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: "Limit Check", password: pw, mode: "personal", email: em }, headers: hdr });
if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
await sleep(500);
const link = q(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email='${em}' and kind='verify_email' order by created_at desc limit 1`);
await ctx.request.get(BASE + link.replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0, headers: hdr });
if (!(await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: em, password: pw }, headers: hdr })).ok()) throw new Error("sign in");
const call = async (method, p, data) => (await ctx.request.fetch(BASE + p, { method, data, headers: hdr })).json().catch(() => ({}));
await call("POST", "/api/me/onboarding", { done: true }).catch(() => undefined);
const space = await call("POST", "/api/spaces", { name: "Size check", kind: "personal" });
if (!space.id) throw new Error(`space ${JSON.stringify(space)}`);

let pass = 0, fail = 0;
const check = (ok, what) => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
};
const page = await ctx.newPage();
let uploads = 0;
page.on("request", (req) => { if (req.method() === "POST" && /\/documents$/.test(req.url())) uploads++; });
await page.goto(`${BASE}/app/spaces/${space.id}`);
await page.waitForLoadState("networkidle").catch(() => undefined);
// The student's own empty space doesn't call itself a class.
const body = await page.locator("main").innerText();
check(!/Once this class has lessons/.test(body), "an empty personal space doesn't say \"this class\"");
const next = await call("GET", `/api/spaces/${space.id}/next`);
const nextText = JSON.stringify(next);
check(/Add some material and your next step will show here/.test(nextText) && !/this class/.test(nextText), "its next step asks for material, not for a class's lessons");
await page.getByRole("button", { name: /add material/i }).first().click();
const dialog = page.getByRole("dialog");
await dialog.getByText(new RegExp(`up to ${LIMIT} MB`)).waitFor({ timeout: 20000 });
check(true, `the upload box says "up to ${LIMIT} MB"`);
check(!(await dialog.getByText("up to 50 MB").count()), "it no longer says 50 MB");
await dialog.locator("input[type=file]").setInputFiles({ name: "big-notes.pdf", mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(5 * 1024 * 1024, 32)]) });
const err = dialog.getByText(new RegExp(`Files can be up to ${LIMIT} MB\\. This one is 5\\.0 MB`));
check(await err.waitFor({ timeout: 5000 }).then(() => true, () => false), "a 5 MB file is refused in the box with its size");
await page.waitForTimeout(800);
check(uploads === 0, "nothing was sent to the server");
const me = await call("GET", "/api/me");
check(me.uploadLimitMb === LIMIT, `the app reads ${LIMIT} MB from the server (${me.uploadLimitMb})`);
console.log(`${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
