// Browser test: the whiteboard's voice, drawing and captions stay in step, on a simulated mid-range Android phone and
// on a laptop. Uses the scripted demo model and demo voice (tests/e2e/demo-llm.mjs on port 4020); the app server must
// have the demo voice set up (GEMINI_API_KEY=demo-key, GEMINI_TTS_BASE_URL=http://localhost:4020/v1beta).
//   node tests/e2e/demo-llm.mjs &
//   BASE=http://localhost:3100 OUT=/tmp/voice-sync node tests/e2e/voice-sync.mjs
// Checks: no stroke starts before its voice plays, captions follow the audio's clock (within 300 ms), drawing and
// captions hold while the audio stalls, leaving and coming back resumes, and the time from Start to the first voice
// and the first stroke (target: under 3 s). The phone is emulated (viewport, touch, 4x CPU, 4G), not a real device.
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const DEMO = process.env.DEMO || "http://localhost:4020";
const OUT = process.env.OUT || "/tmp/voice-sync";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const PDF = process.env.PDF || "/tmp/cell-respiration.pdf";
const TTS_DELAY_MS = Number(process.env.TTS_DELAY_MS ?? 2000);
const stamp = Date.now().toString(36);
fs.mkdirSync(OUT, { recursive: true });
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const problems = [];
const timings = [];
function check(name, ok, detail = "") {
  results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) problems.push(name);
}
const mailLink = (to) => execSync(`psql "${DB}" -tAc "select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email='${to}' and kind='verify_email' order by created_at desc limit 1"`).toString().trim();
async function json(req, method, url, data) {
  const res = await req.fetch(BASE + url, { method, data, failOnStatusCode: false, headers: { origin: BASE } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok()) throw new Error(`${method} ${url} -> ${res.status()} ${JSON.stringify(body).slice(0, 200)}`);
  return body;
}
async function register(req, body) {
  await json(req, "POST", "/api/register", body);
  await sleep(600);
  await req.get(BASE + mailLink(body.email).replace(/^https?:\/\/[^/]+/, ""), { maxRedirects: 0 });
}
async function until(fn, ms = 60000, every = 250) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn()) return true;
    await sleep(every);
  }
  return false;
}
const demo = (body) => fetch(`${DEMO}/__control`, { method: "POST", body: JSON.stringify(body) }).catch(() => undefined);

/** Word start times, the same estimate the app stretches over the real audio (src/lib/client/speech.ts). */
function planTimedWords(text, rate = 1) {
  const perWord = 60000 / (170 * rate);
  const words = [];
  const re = /\S+/g;
  let t = 0;
  let m;
  while ((m = re.exec(text))) {
    words.push({ charIndex: m.index, at: Math.round(t) });
    const letters = m[0].replace(/[^\p{L}\p{N}]/gu, "").length;
    let d = perWord * (0.72 + Math.min(letters, 14) * 0.045);
    if (/[.!?…]["'”’)]*$/.test(m[0])) d += 260 / rate;
    else if (/[,;:—–]$/.test(m[0])) d += 120 / rate;
    t += d;
  }
  return { words, total: Math.round(t) };
}

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }
    : { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
);

// Set-up through the API: a school with the demo model, a course with the notes, a lesson, a student.
const api = await browser.newContext();
await register(api.request, { mode: "institution", institutionName: "Voice Sync School", kind: "school", name: "Lecturer", email: `vsync-l-${stamp}@example.com`, password: `VsyncPass-${stamp}` });
if (!process.env.SERVER_MODEL) await json(api.request, "PUT", "/api/admin/provider", { name: "Demo", baseUrl: `${DEMO}/v1`, apiKey: "demo-key", models: [{ id: "demo", label: "Demo" }], defaultModel: "demo", embeddingModel: "demo-embed" });
const spaceId = (await json(api.request, "POST", "/api/spaces", { name: "S5 Biology", subject: "Biology", level: "S5" })).id;
const joinCode = (await json(api.request, "GET", `/api/spaces/${spaceId}`)).space.joinCode;
const up = await api.request.post(`${BASE}/api/spaces/${spaceId}/documents`, { headers: { origin: BASE }, multipart: { purpose: "material", title: "Unit 3: Cell respiration", file: { name: "cell-respiration.pdf", mimeType: "application/pdf", buffer: fs.readFileSync(PDF) } } });
const docId = (await up.json()).id;
await until(async () => (await json(api.request, "GET", `/api/documents/${docId}`)).document.status === "ready", 120000, 500);
const wb = (await json(api.request, "POST", `/api/documents/${docId}/study-sets`, { kind: "whiteboard" })).id;
await until(async () => (await json(api.request, "GET", `/api/study-sets/${wb}`)).set.status === "ready", 120000, 500);
const content = (await json(api.request, "GET", `/api/study-sets/${wb}`)).set.content;
const says = content.sections.flatMap((s) => s.steps.map((st) => st.say));
// Steps that show a 3D model: this test browser draws WebGL in software (no GPU), which blocks the page for whole
// seconds, so caption timing there is reported apart.
const modelSays = new Set(content.sections.flatMap((s) => s.steps.filter((st) => (st.board ?? []).some((b) => b.type === "model3d")).map((st) => st.say)));
const stu = await browser.newContext();
await register(stu.request, { mode: "code", code: joinCode, name: "Keza", email: `vsync-s-${stamp}@example.com`, password: `VsyncPass-${stamp}s`, birthYear: 2007 });
await json(stu.request, "POST", "/api/enroll", { code: joinCode });
const state = await stu.storageState();
const voiceOn = await stu.request
  .fetch(`${BASE}/api/tts/prepare`, { method: "POST", data: { texts: ["Hello."] }, headers: { origin: BASE }, failOnStatusCode: false })
  .then((r) => r.json())
  .then((j) => j.enabled !== false)
  .catch(() => false);
if (!voiceOn) {
  console.log("This app server has no server voice set up (tts prepare says enabled: false), so voice sync can't be tested here.");
  console.log("Start it with GEMINI_API_KEY=demo-key GEMINI_TTS_BASE_URL=http://localhost:4020/v1beta (see the report).");
  await browser.close();
  process.exit(2);
}

// What the page records: every voice event, when each board step's first stroke really starts drawing (from the
// animations themselves), caption changes with the audio's clock, and the moment Start was pressed.
const instrument = () => {
  const vs = (window.__vs = { start: 0, events: [], strokes: {}, captions: [], audios: [] });
  const playingNow = () => vs.audios.some((a) => !a.paused && a.__last === "playing" && !String(a.src).startsWith("data:"));
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    if (!vs.audios.includes(this)) {
      vs.audios.push(this);
      for (const type of ["playing", "waiting", "pause", "ended"])
        this.addEventListener(type, () => {
          if (String(this.src).startsWith("data:")) return;
          this.__last = type;
          vs.events.push({ type, t: performance.now(), ct: this.currentTime });
        });
    }
    return play.apply(this, args);
  };
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!vs.start && e.target instanceof Element && e.target.closest("button")?.textContent?.match(/start lesson/i)) vs.start = performance.now();
    },
    true,
  );
  let lastChar = null;
  const frame = () => {
    const now = performance.now();
    for (const an of document.getAnimations()) {
      const el = an.effect?.target;
      // Only the board's writing (wipe, draw, fade and pop of what the tutor writes), not cards popping in.
      if (!/^wb-(wipe|draw|fade|pop)$/.test(an.animationName ?? "")) continue;
      const block = el instanceof Element ? el.closest("[data-wb-block]")?.getAttribute("data-wb-block") : null;
      if (!block || vs.strokes[block]) continue;
      const p = an.effect.getComputedTiming().progress;
      if (p != null && p > 0) vs.strokes[block] = { t: now, voice: playingNow(), ink: document.querySelector("[data-wb-ink]")?.getAttribute("data-wb-ink") };
    }
    const cap = document.querySelector("[data-wb-caption]");
    const ch = cap?.getAttribute("data-wb-char");
    if (ch != null && ch !== lastChar) {
      lastChar = ch;
      const a = vs.audios.find((x) => !x.paused && !String(x.src).startsWith("data:"));
      if (a) vs.captions.push({ char: Number(ch), t: now, ct: a.currentTime, dur: a.duration, text: cap.innerText.slice(0, 200) });
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  // Lets the test hide and show the page (a real phone does this when the student switches apps).
  let vis = "visible";
  Object.defineProperty(document, "visibilityState", { get: () => vis, configurable: true });
  Object.defineProperty(document, "hidden", { get: () => vis === "hidden", configurable: true });
  window.__setVisible = (v) => {
    vis = v ? "visible" : "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
  };
};

const ANDROID = {
  name: "android",
  ctx: { viewport: { width: 393, height: 851 }, deviceScaleFactor: 2.75, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" },
  cpu: 4,
  net: { offline: false, latency: 150, downloadThroughput: (9 * 1024 * 1024) / 8, uploadThroughput: (3 * 1024 * 1024) / 8 },
};
const LAPTOP = { name: "laptop", ctx: { viewport: { width: 1440, height: 900 } }, cpu: 1, net: null };

async function run(profile, { cold, delay }) {
  const label = `${profile.name}, ${cold ? "new audio" : "audio already made"}${delay ? `, voice ${delay / 1000} s late` : ""}`;
  if (cold) execSync(`psql "${DB}" -qc "delete from tts_audio; delete from rate_limits"`);
  await demo({ ttsDelayMs: delay });
  const ctx = await browser.newContext({ storageState: state, ...profile.ctx });
  ctx.setDefaultTimeout(20000);
  await ctx.addInitScript(instrument);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  if (profile.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
  if (profile.net) {
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", profile.net);
  }
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${BASE}/app/docs/${docId}?set=${wb}`);
  // Press Start as soon as it shows, so the first step's voice is still being made (the slow case).
  const startBtn = page.getByRole("button", { name: /start lesson/i }).first();
  const learn = page.getByRole("button", { name: /^learn/i }).first();
  await Promise.race([startBtn.waitFor({ timeout: 60000 }), learn.waitFor({ timeout: 60000 })]).catch(() => {});
  if (!(await startBtn.isVisible().catch(() => false))) await learn.click({ timeout: 3000 }).catch(() => {});
  await startBtn.waitFor({ timeout: 60000 });
  await startBtn.tap?.().catch(() => startBtn.click());
  if (!(await page.evaluate(() => window.__vs.start))) await startBtn.click().catch(() => {});
  const ev = () => page.evaluate(() => ({ start: window.__vs.start, events: window.__vs.events, strokes: window.__vs.strokes, captions: window.__vs.captions }));

  // Lesson start: Start to the first voice, and to the first stroke.
  await until(async () => (await ev()).events.some((e) => e.type === "playing"), 20000);
  await until(async () => Object.keys((await ev()).strokes).length > 0, 10000);
  let s = await ev();
  const firstPlay = s.events.find((e) => e.type === "playing");
  const firstStroke = Object.values(s.strokes).sort((a, b) => a.t - b.t)[0];
  const toVoice = firstPlay && s.start ? Math.round(firstPlay.t - s.start) : null;
  const toStroke = firstStroke && s.start ? Math.round(firstStroke.t - s.start) : null;
  timings.push({ run: label, startToVoiceMs: toVoice, startToFirstStrokeMs: toStroke });
  check(`[${label}] the first stroke waits for the voice`, !!firstPlay && !!firstStroke && firstStroke.t >= firstPlay.t, `voice ${toVoice} ms, stroke ${toStroke} ms after Start`);
  if (!delay) check(`[${label}] the lesson starts in under 3 s`, toVoice != null && toStroke != null && toVoice < 3000 && toStroke < 3000, `voice ${toVoice} ms, stroke ${toStroke} ms`);
  else check(`[${label}] with the voice ${delay / 1000} s late, it starts as soon as the voice comes (under ${(delay + 3000) / 1000} s)`, toVoice != null && toVoice < delay + 3000, `voice ${toVoice} ms, stroke ${toStroke} ms`);

  // Let two steps play, then simulate the audio stalling for 1.5 s in the middle of a step.
  await until(async () => Object.keys((await ev()).strokes).length >= 2, 30000);
  await until(async () => page.evaluate(() => window.__vs.audios.some((a) => !a.paused && a.currentTime > 0.6 && !String(a.src).startsWith("data:"))), 15000);
  const stall = await page.evaluate(async () => {
    const a = window.__vs.audios.find((x) => !x.paused && !String(x.src).startsWith("data:"));
    if (!a) return null;
    const anims = () => document.getAnimations().filter((x) => x.effect?.target instanceof Element && x.effect.target.closest("[data-wb-block]") && x.playState !== "finished");
    const root = document.querySelector("[data-wb-ink]");
    const cap = () => document.querySelector("[data-wb-caption]")?.getAttribute("data-wb-char");
    // The browser runs out of audio: playback stops and the element says it is waiting. A real stall fires no
    // "pause" event (the element isn't paused), so the one a.pause() fires is kept from the lesson's listeners.
    a.addEventListener("pause", (e) => e.stopImmediatePropagation(), { capture: true, once: true });
    a.pause();
    a.dispatchEvent(new Event("waiting"));
    await new Promise((r) => setTimeout(r, 120));
    const held = root?.getAttribute("data-wb-ink");
    const t1 = anims().map((x) => Number(x.currentTime));
    const c1 = cap();
    await new Promise((r) => setTimeout(r, 1500));
    const t2 = anims().map((x) => Number(x.currentTime));
    const c2 = cap();
    const frozen = t1.length === t2.length && t1.every((v, i) => Math.abs(v - t2[i]) < 30);
    await a.play();
    await new Promise((r) => setTimeout(r, 600));
    const t3 = anims().map((x) => Number(x.currentTime));
    return { held, frozen, anims: t1.length, captionsHeld: c1 === c2, resumed: root?.getAttribute("data-wb-ink"), moved: t3.some((v, i) => v > (t2[i] ?? 0) + 100) || t3.length === 0 };
  });
  check(`[${label}] drawing and captions hold while the audio stalls`, !!stall && stall.held === "held" && stall.frozen && stall.captionsHeld, JSON.stringify(stall));
  check(`[${label}] and go on when it plays again`, !!stall && stall.resumed === "running", JSON.stringify(stall));

  // The phone pauses the audio itself (another app takes the sound, headphones come out) while the page is on
  // screen: the lesson pauses too and asks for a tap, instead of staying "playing" with no sound.
  await until(async () => page.evaluate(() => window.__vs.audios.some((a) => !a.paused && a.currentTime > 0.3 && !String(a.src).startsWith("data:"))), 15000);
  const phonePaused = await page.evaluate(async () => {
    const a = window.__vs.audios.find((x) => !x.paused && !String(x.src).startsWith("data:"));
    if (!a) return null;
    a.pause();
    await new Promise((r) => setTimeout(r, 400));
    return { tap: !!document.querySelector("[data-wb-tap-to-continue]"), status: document.querySelector('[aria-live="polite"]')?.textContent ?? "" };
  });
  check(`[${label}] when the phone pauses the voice, the lesson pauses and asks for a tap`, !!phonePaused && phonePaused.tap, JSON.stringify(phonePaused));
  const beforeTap = (await ev()).events.length;
  await page.locator("[data-wb-tap-to-continue]").first().click().catch(() => {});
  const tapped = await until(async () => (await ev()).events.slice(beforeTap).some((e) => e.type === "playing"), 8000, 100);
  check(`[${label}] and the tap plays it on`, tapped);

  // Leave the app and come back: the lesson pauses, then plays on by itself.
  await sleep(800);
  await page.evaluate(() => window.__setVisible(false));
  await sleep(300);
  const away = await page.evaluate(() => ({ audio: window.__vs.audios.every((a) => a.paused), status: document.querySelector('[aria-live="polite"]')?.textContent ?? "" }));
  check(`[${label}] leaving the app pauses the lesson and the voice`, away.audio && /Paused/i.test(away.status), JSON.stringify(away));
  await sleep(1500);
  const before = (await ev()).events.length;
  await page.evaluate(() => window.__setVisible(true));
  const back = await until(async () => (await ev()).events.slice(before).some((e) => e.type === "playing"), 8000, 100);
  const tap = await page.locator("[data-wb-tap-to-continue]").count();
  check(`[${label}] coming back plays the lesson on by itself`, back || tap > 0, back ? "voice playing again" : tap ? "shows Tap to continue" : "nothing");

  // Play on for a while, then judge all steps so far.
  await until(async () => page.getByRole("button", { name: "Muscle cells" }).isEnabled().catch(() => false), 70000, 500);
  s = await ev();
  const strokes = Object.entries(s.strokes);
  const early = strokes.filter(([, v]) => !v.voice);
  check(`[${label}] no step starts drawing before its voice plays`, strokes.length >= 3 && early.length === 0, `${strokes.length} steps; early: ${early.map(([k, v]) => `${k}(${v.ink})`).join(", ") || "none"}`);

  // Captions against the audio's clock: the word shown must be the one the audio is at, within 300 ms.
  const lags = [];
  const outliers = [];
  const modelLags = [];
  for (const c of s.captions) {
    if (!(c.dur > 0)) continue;
    const words = c.text.split(/\s+/).filter(Boolean).slice(0, 4).join(" ");
    const say = says.find((x) => words && x.replace(/\s+/g, " ").includes(words));
    if (!say) continue;
    const plan = planTimedWords(say, 1);
    const w = plan.words.find((x) => x.charIndex === c.char);
    if (!w) continue;
    const expected = (w.at * (c.dur * 1000)) / plan.total;
    const lag = Math.round(c.ct * 1000 - expected);
    if (modelSays.has(say)) {
      modelLags.push(lag);
      continue;
    }
    lags.push(lag);
    if (Math.abs(lag) > 300) outliers.push({ ...c, expected: Math.round(expected), say: say.slice(0, 40) });
  }
  const worst = lags.length ? Math.max(...lags.map(Math.abs)) : null;
  check(`[${label}] captions stay within 300 ms of the audio`, lags.length >= 10 && worst <= 300, `${lags.length} caption changes, worst ${worst} ms, median ${lags.length ? [...lags].sort((a, b) => a - b)[lags.length >> 1] : null} ms`);
  timings[timings.length - 1].captionWorstMs = worst;
  timings[timings.length - 1].captionWorstOn3dStepMs = modelLags.length ? Math.max(...modelLags.map(Math.abs)) : null;
  timings[timings.length - 1].captionSamples = lags.length;
  if (outliers.length) timings[timings.length - 1].captionOutliers = outliers.slice(0, 5);
  check(`[${label}] no page errors`, errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.screenshot({ path: path.join(OUT, `${profile.name}-${cold ? "cold" : "warm"}.png`) });
  await ctx.close();
}

try {
  await run(ANDROID, { cold: true, delay: TTS_DELAY_MS });
  await run(ANDROID, { cold: false, delay: 0 });
  await run(LAPTOP, { cold: true, delay: TTS_DELAY_MS });
  await run(LAPTOP, { cold: false, delay: 0 });
} finally {
  await demo({ ttsDelayMs: 0 });
  await browser.close();
}

console.log(results.join("\n"));
console.log("\nTimings (ms from pressing Start):");
for (const t of timings) console.log(JSON.stringify(t));
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ results, timings }, null, 2));
console.log(problems.length ? `\n${problems.length} problem(s)` : "\nall passed");
process.exit(problems.length ? 1 : 0);
