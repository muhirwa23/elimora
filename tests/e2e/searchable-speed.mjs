// How long a 101-page PDF takes to become fully searchable by meaning, without anyone opening it after the upload.
// Before Jan 2 the work stopped when one background run ran out of time and waited for the next visit or the daily
// cron. Now each run starts the next one by itself (lib/continue-run.ts), so it finishes on its own.
// Run against a production build started with ELIMORA_SELF_CONTINUE=1 (short runs: ELIMORA_LEFTOVER_RUN_MS=40000)
// and the demo model standing in for Gemini (SERVER_MODEL). EMBED_REQUESTS_PER_MINUTE on the server sets the pace:
// unset = Google's free tier (about 71 passages a minute for uploads), a paid tier allows far more.
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3300";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const FILE = process.env.FILE || "/tmp/fixtures/course-notes.pdf";
const LIMIT_MS = Number(process.env.LIMIT_MS || 15 * 60_000);
const EXPECT_MS = Number(process.env.EXPECT_MS || 0);
const stamp = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => execSync(`psql "${DB}" -tAc "${s.replace(/"/g, '\\"')}"`).toString().trim();
execSync(`psql "${DB}" -qc "delete from rate_limits"`);

const ip = "198.51.100.96";
const hdr = { origin: BASE, "x-forwarded-for": ip };
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": ip } });
const em = `searchable-${stamp}@example.com`;
const pw = `SearchPass-${stamp}`;
const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: "Search Check", password: pw, mode: "personal", email: em }, headers: hdr });
if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
await sleep(500);
const link = q(`select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email='${em}' and kind='verify_email' order by created_at desc limit 1`);
await ctx.request.get(BASE + link.replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0, headers: hdr });
if (!(await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: em, password: pw }, headers: hdr })).ok()) throw new Error("sign in");
const call = async (method, p, data) => (await ctx.request.fetch(BASE + p, { method, data, headers: hdr })).json().catch(() => ({}));
const space = await call("POST", "/api/spaces", { name: "Searchable speed", kind: "personal" });
const t0 = Date.now();
const up = await ctx.request.post(`${BASE}/api/spaces/${space.id}/documents`, { headers: hdr, multipart: { file: { name: path.basename(FILE), mimeType: "application/pdf", buffer: fs.readFileSync(FILE) }, purpose: "material", title: "Searchable speed" } });
const doc = await up.json();
if (!doc.id) throw new Error(`upload ${up.status()} ${JSON.stringify(doc)}`);
// Nobody opens the document from here on: only the database is read.
let ready = null, done = null, last = "";
const marks = [];
while (Date.now() - t0 < LIMIT_MS) {
  const [status, total, left] = q(`select status, (select count(*) from chunks where document_id=d.id), (select count(*) from chunks where document_id=d.id and embedding is null) from documents d where id='${doc.id}'`).split("|");
  if (status === "failed") throw new Error("the upload failed");
  if (status === "ready" && ready === null) ready = Date.now() - t0;
  const line = `${status} ${Number(total) - Number(left)}/${total}`;
  if (line !== last) { marks.push([Math.round((Date.now() - t0) / 1000), line]); last = line; }
  if (status === "ready" && Number(total) > 0 && Number(left) === 0) { done = Date.now() - t0; break; }
  await sleep(2000);
}
const total = q(`select count(*) from chunks where document_id='${doc.id}'`);
console.log("progress (seconds, searchable passages):", marks.filter((_, i) => i % 5 === 0 || i === marks.length - 1).map(([s, l]) => `${s}s ${l}`).join(" | "));
let fail = 0;
const check = (ok, what) => { if (!ok) fail++; console.log(`${ok ? "PASS" : "FAIL"} ${what}`); };
check(ready !== null && ready < 120_000, `ready to read and ask about in ${(ready / 1000).toFixed(1)} s (target under 2 minutes)`);
check(done !== null, done !== null ? `all ${total} passages searchable by meaning after ${(done / 60000).toFixed(1)} minutes, with nobody opening the document` : `not fully searchable within ${LIMIT_MS / 60000} minutes`);
if (EXPECT_MS) check(done !== null && done <= EXPECT_MS, `within the expected ${(EXPECT_MS / 60000).toFixed(1)} minutes for this pace`);
console.log(`${fail ? "FAILED" : "passed"}`);
await browser.close();
process.exit(fail ? 1 : 0);
