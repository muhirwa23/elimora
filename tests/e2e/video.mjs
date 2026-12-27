// Browser test: a YouTube video as material. Add it, watch it beside its transcript, jump to moments, ask about it
// with cited moments, and make study tools from it. The video itself can't load here (no internet); the player frame,
// its address and the seeks are checked instead.
//   BASE=http://localhost:3100 OUT=/tmp/video node tests/e2e/video.mjs          (pasted transcript)
//   BASE=http://localhost:3300 SERVER_MODEL=1 node tests/e2e/video.mjs          (the AI watches the video)
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || "/tmp/video";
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
const until = async (fn, ms = 60000, every = 400) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn().catch(() => false)) return true;
    await sleep(every);
  }
  return false;
};
const mailLink = (to) => execSync(`psql "${DB}" -tAc "select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email='${to}' and kind='verify_email' order by created_at desc limit 1"`).toString().trim();

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
ctx.setDefaultTimeout(15000);
const api = ctx.request;
const em = `video-${stamp}@example.com`;
await api.post(`${BASE}/api/register`, { data: { mode: "personal", name: "Keza Video", email: em, password: `VideoPass-${stamp}` }, headers: { origin: BASE } });
await sleep(600);
await api.get(BASE + mailLink(em).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0 });
// The school provider is a demo model on 3100; on 3300 the server-wide demo "Gemini" is used.
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|youtube|ERR_/i.test(m.text()) && errors.push(m.text()));

await page.goto(`${BASE}/app`);
// Home: Link stages the YouTube link in the omnibox; submitting it adds the video. When this server needs the
// transcript pasted, the video form opens with the link filled in.
await page.getByRole("button", { name: "Link", exact: true }).click();
await page.getByRole("dialog", { name: "YouTube, Website" }).getByLabel("Web page or YouTube URL").fill("https://youtu.be/dQw4w9WgXcQ?si=share");
await page.getByRole("dialog", { name: "YouTube, Website" }).getByRole("button", { name: "Add", exact: true }).click();
await page.getByTestId("staged-material").waitFor();
await page.getByRole("button", { name: "Start learning" }).click();
await page.waitForURL(/\/app\/docs\//, { timeout: 8000 }).catch(() => {});
if (!/\/app\/docs\//.test(page.url())) {
  await page.getByPlaceholder("https://www.youtube.com/watch?v=…").waitFor();
if (!process.env.SERVER_MODEL) {
  await page.getByLabel(/Transcript/).fill(
    [
      "0:00", "0 seconds", "Plants make their own food through photosynthesis, using the energy in sunlight to do it.",
      "0:20", "20 seconds", "They take in carbon dioxide from the air through tiny holes in their leaves called stomata.",
      "0:45", "45 seconds", "Water travels up from the roots through the xylem until it reaches the leaves of the plant.",
      "1:10", "1 minute, 10 seconds", "Inside the chloroplasts, chlorophyll absorbs red and blue light and reflects green light.",
      "1:40", "1 minute, 40 seconds", "The light energy splits water and builds glucose from carbon dioxide, releasing oxygen.",
    ].join("\n"),
  );
}
  await page.screenshot({ path: path.join(OUT, "01-add-video.png") });
  await page.getByRole("dialog").getByRole("button", { name: /^add/i }).last().click();
}
const opened = await until(async () => (await page.locator('iframe[data-video-id="dQw4w9WgXcQ"]').count()) > 0 || /\/app\/docs\//.test(page.url()), 30000);
if (!/\/app\/docs\//.test(page.url())) {
  const [doc] = execSync(`psql "${DB}" -tAc "select d.id from documents d join users u on u.id = d.uploaded_by where u.email='${em}' order by d.created_at desc limit 1"`).toString().trim().split("\n");
  await page.goto(`${BASE}/app/docs/${doc}`);
}
check("adding a YouTube link makes a video in the library", opened || /\/app\/docs\//.test(page.url()));
const ready = await until(async () => (await page.locator("[data-seek]").count()) >= 2, 90000);
const paras = await page.locator("[data-chunk]").count();
const timed = await page.locator("[data-chunk] [data-seek]").count();
check("the transcript appears with a time on each paragraph", ready && timed === paras, `${timed} of ${paras} paragraphs timed`);
const frame = page.locator('iframe[data-video-id="dQw4w9WgXcQ"]');
const src = (await frame.getAttribute("src")) ?? "";
check("the video plays in YouTube's privacy-enhanced player (not downloaded)", /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/.test(src) && /enablejsapi=1/.test(src), src.slice(0, 80));
await page.screenshot({ path: path.join(OUT, "02-video-and-transcript.png") });
if (process.env.SERVER_MODEL) {
  check("the AI's chapters show and jump", (await page.getByRole("navigation", { name: "Chapters" }).getByRole("button").count()) === 3);
  check("the AI's summary shows", /photosynthesis/i.test(await page.getByText("About this video.").locator("..").innerText().catch(() => "")));
}
// Clicking a time plays from there.
const second = page.locator("[data-seek]").last();
const t = Number(await second.getAttribute("data-seek"));
await second.click();
// The player seeks through its API when YouTube answers; when it never answers it is reloaded at that time
// (start= in its address). Either way the requested moment is recorded as data-last-seek.
await sleep(2200);
check("clicking a time plays the video from there", (await frame.getAttribute("data-last-seek")) === String(t), `seek ${t} -> ${await frame.getAttribute("data-last-seek")}`);

// Ask about the video: the answer cites moments, and a citation jumps there.
const ask = page.getByPlaceholder(/ask/i).first();
await ask.fill("Where does photosynthesis happen and what does chlorophyll do?");
await ask.press("Enter");
const cited = await until(async () => (await page.getByRole("button", { name: /^\d+:\d{2}$/ }).count()) > 0, 60000);
check("chat answers cite the moment in the video", cited);
if (cited) {
  const chip = page.getByRole("button", { name: /^\d+:\d{2}$/ }).first();
  const label = await chip.innerText();
  await chip.click();
  await sleep(500);
  const [m, s] = label.trim().split(":").map(Number);
  check("a cited moment plays the video from there", Number(await frame.getAttribute("data-last-seek")) === m * 60 + s, `${label} -> ${await frame.getAttribute("data-last-seek")}`);
  await page.screenshot({ path: path.join(OUT, "03-cited-answer.png") });
}

// Study tools work on the video like on a file: a quiz and a whiteboard lesson, made and opened.
const docId = page.url().match(/\/app\/docs\/([\w-]+)/)?.[1];
for (const kind of ["quiz", "whiteboard"]) {
  const made = await api.post(`${BASE}/api/documents/${docId}/study-sets`, { data: { kind }, headers: { origin: BASE } });
  const setId = (await made.json()).id;
  let status = "";
  await until(async () => {
    status = (await (await api.get(`${BASE}/api/study-sets/${setId}`)).json()).set.status;
    return status === "ready" || status === "failed";
  }, 120000, 1000);
  check(`a ${kind === "quiz" ? "quiz" : "whiteboard lesson"} can be made from the video`, status === "ready", status);
  if (status === "ready") {
    await page.goto(`${BASE}/app/docs/${docId}?set=${setId}`);
    const shown = await until(async () => (kind === "quiz" ? (await page.getByText(/question 1|1 of \d|check/i).count()) > 0 : (await page.getByRole("button", { name: /start lesson/i }).count()) > 0), 20000);
    check(`the ${kind} opens`, shown);
    await page.screenshot({ path: path.join(OUT, `04-${kind}.png`) });
  }
}

// Phone: the video and its transcript fit.
await page.setViewportSize({ width: 390, height: 844 });
await sleep(800);
const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
check("phone: no sideways scrolling", fits);
await page.screenshot({ path: path.join(OUT, "05-phone.png") });
check("no errors on the page", errors.length === 0, errors.slice(0, 2).join(" | "));

console.log(results.join("\n"));
console.log(`\n${results.length - problems.length}/${results.length} checks passed`);
await browser.close();
process.exit(problems.length ? 1 : 0);
