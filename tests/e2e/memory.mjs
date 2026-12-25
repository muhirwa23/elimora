// Browser test: the tutor remembers a student. A wrong quiz answer shows up as "Since last time" in chat, practice
// picks that idea first, the student sees, changes and deletes what is remembered, and the lecturer sees the class's
// common mistakes.   BASE=http://localhost:3100 OUT=/tmp/memory node tests/e2e/memory.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/memory";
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
async function person(body, ip) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, extraHTTPHeaders: { "x-forwarded-for": ip } });
  ctx.setDefaultTimeout(15000);
  const em = body.email ?? `mem-${body.mode}-${stamp}@example.com`;
  const r = await ctx.request.post(`${BASE}/api/register`, { data: { name: body.mode === "institution" ? "Ama Lecturer" : "Keza Student", password: `MemoryPass-${stamp}`, ...body, email: em }, headers: { origin: BASE } });
  if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
  await sleep(500);
  await ctx.request.get(BASE + mailLink(em).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0 });
  const s = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: em, password: `MemoryPass-${stamp}` }, headers: { origin: BASE } });
  if (!s.ok()) throw new Error(`sign in ${s.status()}`);
  return { ctx, em, post: (p, data) => ctx.request.post(BASE + p, { data, headers: { origin: BASE } }) };
}

const lecturer = await person({ mode: "institution", institutionName: `Memory College ${stamp}`, kind: "university" }, "198.51.100.10");
const space = await (await lecturer.post("/api/spaces", { name: "Biology 101" })).json();
const code = (await (await lecturer.ctx.request.get(`${BASE}/api/spaces/${space.id}`)).json()).space.joinCode;
const doc = await (await lecturer.post(`/api/spaces/${space.id}/documents`, { kind: "text", title: "Photosynthesis", text: "Chlorophyll absorbs red and blue light and reflects green light. ".repeat(12) })).json();
for (let i = 0; i < 40 && q(`select status from documents where id='${doc.id}'`) !== "ready"; i++) await sleep(300);
const owner = q(`select uploaded_by from documents where id='${doc.id}'`);
const questions = JSON.stringify({
  questions: [
    { type: "mcq", prompt: "What colour of light does chlorophyll reflect?", options: ["Red", "Green", "Blue"], answer: 1, explanation: "It reflects green, so leaves look green.", concept: "Chlorophyll and light", pages: [1], difficulty: "easy" },
    { type: "tf", prompt: "Photosynthesis releases oxygen.", answer: true, explanation: "Oxygen is released.", concept: "Photosynthesis products", pages: [1], difficulty: "easy" },
  ],
}).replace(/'/g, "''");
const quiz = q(`insert into study_sets (space_id, document_id, kind, title, status, content, created_by, approved_at, approved_by) values ('${space.id}', '${doc.id}', 'quiz', 'Quiz: light', 'ready', '${questions}'::jsonb, '${owner}', now(), '${owner}') returning id`).split("\n")[0];

const student = await person({ mode: "personal" }, "198.51.100.11");
const joined = await student.post("/api/spaces/join", { code });
check("the student joins the class", joined.ok());
const sub = await student.post(`/api/study-sets/${quiz}/attempt`, { answers: { 0: 0, 1: true } });
check("a quiz with one wrong answer is marked", sub.ok());

const page = await student.ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/i.test(m.text()) && errors.push(m.text()));

await page.goto(`${BASE}/app/docs/${doc.id}`);
const recap = page.getByTestId("chat-recap");
await recap.waitFor({ timeout: 30000 }).catch(() => undefined);
const recapText = (await recap.innerText().catch(() => "")).replace(/\s+/g, " ");
check('chat opens with "Since last time" and the exact mistake', /Since last time/i.test(recapText) && recapText.includes('Chose "Red" instead of "Green"'), recapText.slice(0, 140));
await page.screenshot({ path: path.join(OUT, "01-chat-recap.png") });

await recap.getByRole("link", { name: /Practise what/ }).click();
await page.getByTestId("practice-item").first().waitFor({ timeout: 20000 });
const first = page.getByTestId("practice-item").first();
check("practice puts the idea got wrong first", (await first.getAttribute("data-why")) === "mistake" && /Chlorophyll and light/.test(await first.innerText()));
await page.screenshot({ path: path.join(OUT, "02-practice.png") });
const items = page.getByTestId("practice-item");
const n = await items.count();
for (let i = 0; i < n; i++) {
  const it = items.nth(i);
  const text = await it.innerText();
  if (/chlorophyll reflect/i.test(text)) await it.getByRole("radio", { name: /Green/ }).click();
  else await it.getByRole("radio", { name: /True/ }).click().catch(async () => it.getByRole("button", { name: /^True$/ }).click());
}
await page.getByRole("button", { name: "Check my answers" }).click();
const result = page.getByTestId("practice-result");
await result.waitFor({ timeout: 20000 });
check("practice is marked and saved", /Saved/.test(await result.innerText()));
await page.screenshot({ path: path.join(OUT, "03-practice-result.png") });

await page.goto(`${BASE}/app/memory`);
const concept = page.locator('[data-testid="memory-concept"][data-key="chlorophyll light"]');
await concept.waitFor();
const ct = (await concept.innerText()).replace(/\s+/g, " ");
check("the memory page shows the idea, its earlier mistake, what helped and where it came from", /Earlier mistake/.test(ct) && /What helped: practising it/.test(ct) && /From (a quiz|practice)/.test(ct), ct.slice(0, 200));
await page.getByLabel("How I like things explained").selectOption("examples");
await sleep(800);
check("the student's explanation style is saved", q(`select style from learner_profiles p join users u on u.id = p.user_id where u.email='${student.em}'`) === "examples");
await page.screenshot({ path: path.join(OUT, "04-memory-page.png"), fullPage: true });
await page.getByRole("button", { name: "Pause memory" }).click();
await page.getByRole("button", { name: "Turn memory on" }).waitFor();
check("memory can be paused and turned back on", true);
await page.getByRole("button", { name: "Turn memory on" }).click();
await page.getByRole("button", { name: "Pause memory" }).waitFor();
page.once("dialog", (d) => d.accept());
await concept.getByRole("button", { name: /Forget/ }).click();
check("forgetting an idea removes it from the page", await concept.waitFor({ state: "detached", timeout: 10000 }).then(() => true).catch(() => false));

// The lecturer's class dashboard shows the mistake (a second student makes it and keeps it).
const s2 = await person({ mode: "personal", email: `mem-s2-${stamp}@example.com` }, "198.51.100.12");
await s2.post("/api/spaces/join", { code });
await s2.post(`/api/study-sets/${quiz}/attempt`, { answers: { 0: 2, 1: true } });
const lp = await lecturer.ctx.newPage();
await lp.goto(`${BASE}/app/spaces/${space.id}/teach`);
const cm = lp.getByTestId("class-memory");
await cm.waitFor({ timeout: 20000 }).catch(() => undefined);
const cmt = (await cm.innerText().catch(() => "")).replace(/\s+/g, " ");
check("the lecturer sees the class's common mistake", cmt.includes('Chose "Blue" instead of "Green"') && /1 of 1 student struggling/.test(cmt), cmt.slice(0, 200));
await lp.screenshot({ path: path.join(OUT, "05-lecturer.png"), fullPage: true });

if (process.env.SERVER_MODEL) {
  // With an AI model: the second student's question touches the idea they got wrong, so the tutor gets that mistake.
  const sp = await s2.ctx.newPage();
  await sp.goto(`${BASE}/app/docs/${doc.id}`);
  await sp.getByTestId("chat-recap").getByRole("button", { name: /Go over/ }).click();
  const answered = await (async () => {
    for (let i = 0; i < 60; i++) {
      if (q(`select count(*) from learner_events e join users u on u.id = e.user_id where u.email='${s2.em}' and e.kind='reteach' and e.source_type='chat_message'`) === "1") return true;
      await sleep(500);
    }
    return false;
  })();
  check("going over the mistake in chat is logged as a personal reteach", answered);
  const prompt = fs.existsSync("/tmp/demo-prompt-chat.txt") ? fs.readFileSync("/tmp/demo-prompt-chat.txt", "utf8") : "";
  check("the tutor's prompt carries that exact mistake", prompt.includes('Last mistake: Chose "Blue" instead of "Green".') && prompt.includes("Address this exact mistake"), prompt ? "" : "no prompt file (start demo-llm with DEMO_DEBUG=1)");
  await sp.screenshot({ path: path.join(OUT, "06-reteach-chat.png") });
}

check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(results.join("\n"));
console.log(problems.length ? `\n${problems.length} FAILED` : `\nall ${results.length} passed`);
process.exit(problems.length ? 1 : 0);
