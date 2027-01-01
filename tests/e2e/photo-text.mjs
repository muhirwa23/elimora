// Text read from a photo shows as a real table and formula, not as pipes and LaTeX code (desktop and phone width).
// Run against the dev server with the demo model: (DEMO_DEBUG=1 node tests/e2e/demo-llm.mjs &); node tests/e2e/photo-text.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/photo-text";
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

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
const ip = "198.51.100.90";
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { "x-forwarded-for": ip } });
const hdr = { origin: BASE, "x-forwarded-for": ip };
const em = `photo-${stamp}@example.com`;
const pw = `PhotoPass-${stamp}`;
const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: "Photo Check", password: pw, mode: "institution", institutionName: `Photo College ${stamp}`, kind: "university", email: em }, headers: hdr });
if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
await sleep(500);
await ctx.request.get(BASE + mailLink(em).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0, headers: hdr });
if (!(await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: em, password: pw }, headers: hdr })).ok()) throw new Error("sign in");
const call = async (method, p, data) => (await ctx.request.fetch(BASE + p, { method, data, headers: hdr })).json().catch(() => ({}));
await call("PUT", "/api/admin/provider", { name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "Demo" }], defaultModel: "demo", embeddingModel: "demo-embed" });
await call("POST", "/api/me/onboarding", { done: true }).catch(() => undefined);
const space = await call("POST", "/api/spaces", { name: "Photo biology" });
// A tiny real PNG (1x1); the demo model answers with a page of notes holding a table and a formula.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const up = await ctx.request.post(`${BASE}/api/spaces/${space.id}/documents`, { headers: hdr, multipart: { file: { name: "notes.png", mimeType: "image/png", buffer: png }, purpose: "material", title: "Photo notes" } });
const doc = await up.json();
if (!doc.id) throw new Error(`upload ${up.status()} ${JSON.stringify(doc)}`);
if (!(await until(async () => q(`select status from documents where id='${doc.id}'`) === "ready", 120000))) throw new Error("the photo never became ready");

const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(`${BASE}/app/docs/${doc.id}`);
await page.locator("[data-chunk] table").first().waitFor({ timeout: 30000 });
let pass = 0, fail = 0;
const check = (ok, what) => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
};
const text = await page.locator("section[data-page]").first().innerText();
check(await page.locator("[data-chunk] table td").count() >= 6, "the table has real cells");
check(!/\|\s*---/.test(text) && !/\|\s*Light intensity/.test(text), "no pipe code left in the page text");
check(await page.locator("[data-chunk] .katex-display").count() === 1, "the equation is drawn as a formula");
check(!/\\xrightarrow|\$\$/.test(text), "no LaTeX code left in the page text");
check(await page.locator("img[alt^='Photo']").count() === 1, "the photo shows above its text");
// A number with a thousands comma inside a formula stays whole ("100,000", not "100, 000"): KaTeX draws a
// punctuation comma with a space (mspace) after it, a comma written as {,} without.
const inline = page.locator("[data-chunk] .katex:not(.katex-display .katex)").filter({ hasText: "100,000" });
check(await inline.count() === 1, "the inline formula with 100,000 is drawn");
check(await inline.locator(".mpunct + .mspace").count() === 0, "100,000 in a formula has no space after its comma");
check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
await page.screenshot({ path: path.join(OUT, "photo-text.png"), fullPage: false });
// Searchable: every passage has its meaning saved, and a question about the photo's table is answered from it.
await until(async () => q(`select count(*) from chunks where document_id='${doc.id}' and embedding is null`) === "0", 60000);
check(q(`select count(*) from chunks where document_id='${doc.id}' and embedding is null`) === "0", "every passage is searchable by meaning");
const { chat } = await call("POST", "/api/chats", { spaceId: space.id, documentId: doc.id });
const res = await ctx.request.post(`${BASE}/api/chats/${chat.id}/messages`, { headers: hdr, data: { content: "What happens to the rate of photosynthesis as temperature rises?", scope: "document" } });
const stream = await res.text();
const done = stream.split("\n").map((l) => l.replace(/^data:\s*/, "")).filter((l) => l.startsWith("{")).map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((m) => m?.type === "done");
if (!done) console.log("stream:", stream.slice(0, 600));
else console.log("answer:", String(done.content).slice(0, 300), JSON.stringify(done.citations).slice(0, 300));
check(!!done && (done.citations ?? []).some((c) => c.documentId === doc.id || c.document_id === doc.id || c.pageNo === 1), `the answer cites the photo (${(done?.citations ?? []).length} citations)`);
// In the chat: two passages of page 1 cited side by side show one chip; the model list offers "Auto" once; the
// upload box gives the server's own size limit.
await page.reload();
const ask = page.getByPlaceholder("Ask your tutor…");
await ask.waitFor({ timeout: 30000 });
const modelOpts = await page.locator("select[aria-label='AI model'] option").allInnerTexts();
check(modelOpts.filter((o) => o.trim() === "Auto").length === 1, `the AI model list offers Auto once (${modelOpts.join(", ")})`);
await ask.fill("What happens to the rate of photosynthesis as temperature rises?");
await page.getByRole("button", { name: "Send" }).click();
const lastAnswer = page.locator(".prose-el").filter({ hasText: "enzymes are damaged" }).last();
await lastAnswer.waitFor({ timeout: 60000 });
await page.waitForTimeout(800);
const sentence = await lastAnswer.evaluate((el) => {
  const p = [...el.querySelectorAll("p")].find((x) => x.textContent.includes("enzymes are damaged"));
  return p ? p.innerText : "";
});
console.log("answer:", sentence.replace(/\s+/g, " ").slice(0, 240));
check((sentence.match(/p\.\s1/g) ?? []).length === 2, "side-by-side citations of page 1 show one chip (and the later one its own)");
check(!/p\.\s1\s*p\.\s1/.test(sentence.replace(/\s+/g, " ")), "no \"p. 1 p. 1\" in the answer");
check(await lastAnswer.locator(".katex .mpunct + .mspace").count() === 0, "100,000 in the answer's formula has no space after its comma");
const me = await call("GET", "/api/me");
check(me.uploadLimitMb === 50, `the server's upload limit reaches the app (${me.uploadLimitMb} MB here, 4 MB on Vercel)`);
await page.screenshot({ path: path.join(OUT, "photo-chat.png") });
// Phone width: the table fits or scrolls inside its box, the page itself doesn't scroll sideways.
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(500);
const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
check(!wide, "no sideways page scroll on a phone");
await page.screenshot({ path: path.join(OUT, "photo-text-phone.png") });
console.log(`${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
