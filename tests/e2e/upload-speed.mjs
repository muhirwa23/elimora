import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3300";
const OUT = process.env.OUT || "/tmp/upload-speed";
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
// Course upload speed: how long a lecturer waits from pressing Upload until the file is ready to learn from.
// Target (builder guide): a 100-page PDF ready in under 2 minutes; Word and PowerPoint read like any file.
// "Ready" is when the file can be opened, searched by words and asked about. Search by meaning (embeddings) is added
// after that, at the AI provider's pace: Gemini's free tier allows about 70 passages a minute for uploads here.
// Files: FILES=/tmp/fixtures (course-notes.pdf, course-notes.docx, lecture-slides.pptx, made by a script).
// Run against a production build with the demo model: BASE=http://localhost:3300 node tests/e2e/upload-speed.mjs
const FILES = process.env.FILES || "/tmp/fixtures";
const RUNS = Math.max(1, Number(process.env.RUNS || 3));
const TARGET_MS = 120_000;
const ip = "198.51.100.95";
const hdr = { origin: BASE, "x-forwarded-for": ip };
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": ip } });
const em = `upload-${stamp}@example.com`;
const pw = `UploadPass-${stamp}`;
const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: "Upload Check", password: pw, mode: "institution", institutionName: `Upload College ${stamp}`, kind: "university", email: em }, headers: hdr });
if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
await sleep(500);
await ctx.request.get(BASE + mailLink(em).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0, headers: hdr });
if (!(await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: em, password: pw }, headers: hdr })).ok()) throw new Error("sign in");
const call = async (method, p, data) => (await ctx.request.fetch(BASE + p, { method, data, headers: hdr })).json().catch(() => ({}));
if (!process.env.SERVER_MODEL)
  await call("PUT", "/api/admin/provider", { name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "Demo" }], defaultModel: "demo", embeddingModel: "demo-embed" });
const space = await call("POST", "/api/spaces", { name: "Upload biology" });
const kinds = [
  { file: "course-notes.pdf", mime: "application/pdf", label: "PDF, 101 pages" },
  { file: "course-notes.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "Word, same notes (~100 pages)" },
  { file: "lecture-slides.pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", label: "PowerPoint, 40 slides" },
];
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const results = [];
let fail = 0;
for (const k of kinds) {
  const buffer = fs.readFileSync(path.join(FILES, k.file));
  const readyMs = [];
  let info = null;
  for (let i = 0; i < RUNS; i++) {
    const t0 = Date.now();
    const up = await ctx.request.post(`${BASE}/api/spaces/${space.id}/documents`, { headers: hdr, multipart: { file: { name: k.file, mimeType: k.mime, buffer }, purpose: "material", title: `${k.file} ${i + 1}` } });
    const doc = await up.json();
    if (!doc.id) throw new Error(`upload ${k.file} ${up.status()} ${JSON.stringify(doc)}`);
    let ready = null;
    while (Date.now() - t0 < 10 * 60_000) {
      const s = q(`select status from documents where id='${doc.id}'`);
      if (s === "ready" && ready === null) ready = Date.now() - t0;
      if (s === "failed") throw new Error(`${k.file} failed: ${q(`select error from documents where id='${doc.id}'`)}`);
      if (ready !== null) break;
      await sleep(150);
    }
    readyMs.push(ready ?? Infinity);
    info = q(`select page_count || ' pages, ' || (select count(*) from chunks where document_id=d.id) || ' passages' from documents d where id='${doc.id}'`);
    // The file opens and shows its text.
    const page = await ctx.newPage();
    await page.goto(`${BASE}/app/docs/${doc.id}`);
    const shows = await page.locator("[data-page]").first().waitFor({ timeout: 30000 }).then(() => true, () => false);
    await page.close();
    if (!shows) { fail++; console.log(`FAIL ${k.label}: the document page didn't show its pages`); }
  }
  const row = { file: k.label, kb: Math.round(buffer.byteLength / 1024), size: info, readyMedianMs: median(readyMs), readyRuns: readyMs };
  results.push(row);
  const ok = row.readyMedianMs < TARGET_MS;
  if (!ok) fail++;
  console.log(`${ok ? "PASS" : "FAIL"} ${k.label}: ready in ${(row.readyMedianMs / 1000).toFixed(1)} s (runs ${readyMs.map((x) => (x / 1000).toFixed(1)).join(", ")}); ${info}`);
}
fs.writeFileSync(path.join(OUT, "upload-speed.json"), JSON.stringify(results, null, 2));
console.log(`${results.length} files timed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
