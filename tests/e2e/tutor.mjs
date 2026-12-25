// Browser test of the live whiteboard tutor: full-screen lesson, a 3D model, a check question, raising a hand
// mid-lesson, "explain it more simply", and carrying on. Uses the scripted demo model (tests/e2e/demo-llm.mjs).
//   node tests/e2e/demo-llm.mjs &
//   BASE=http://localhost:3100 OUT=/tmp/tutor node tests/e2e/tutor.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
const { chromium } = await import(process.env.PW_MODULE || "playwright");

const BASE = process.env.BASE || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp/tutor";
const DB = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const PDF = process.env.PDF || "/tmp/cell-respiration.pdf";
const stamp = Date.now().toString(36);
fs.mkdirSync(OUT, { recursive: true });
execSync(`psql "${DB}" -qc "delete from rate_limits"`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const problems = [];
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
async function until(fn, ms = 60000, every = 500) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn()) return true;
    await sleep(every);
  }
  return false;
}

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }
    : { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
);

// Set-up through the API: a school with the demo model, a course with the notes, a lesson, a student.
const api = await browser.newContext();
await register(api.request, { mode: "institution", institutionName: "Tutor Test School", kind: "school", name: "Lecturer", email: `tutor-l-${stamp}@example.com`, password: `TutorPass-${stamp}` });
// SERVER_MODEL=1 tests the server-wide model (GEMINI_API_KEY etc.) instead of a school's own provider.
if (!process.env.SERVER_MODEL) await json(api.request, "PUT", "/api/admin/provider", { name: "Demo", baseUrl: "http://localhost:4020/v1", apiKey: "demo-key", models: [{ id: "demo", label: "Demo" }], defaultModel: "demo", embeddingModel: "demo-embed" });
const spaceId = (await json(api.request, "POST", "/api/spaces", { name: "S5 Biology", subject: "Biology", level: "S5" })).id;
const joinCode = (await json(api.request, "GET", `/api/spaces/${spaceId}`)).space.joinCode;
const up = await api.request.post(`${BASE}/api/spaces/${spaceId}/documents`, { headers: { origin: BASE }, multipart: { purpose: "material", title: "Unit 3: Cell respiration", file: { name: "cell-respiration.pdf", mimeType: "application/pdf", buffer: fs.readFileSync(PDF) } } });
const docId = (await up.json()).id;
await until(async () => (await json(api.request, "GET", `/api/documents/${docId}`)).document.status === "ready");
const wb = (await json(api.request, "POST", `/api/documents/${docId}/study-sets`, { kind: "whiteboard" })).id;
await until(async () => (await json(api.request, "GET", `/api/study-sets/${wb}`)).set.status === "ready");
const stu = await browser.newContext();
await register(stu.request, { mode: "code", code: joinCode, name: "Keza", email: `tutor-s-${stamp}@example.com`, password: `TutorPass-${stamp}s`, birthYear: 2007 });
await json(stu.request, "POST", "/api/enroll", { code: joinCode });
const state = await stu.storageState();

async function lesson(name, ctxOpts) {
  const ctx = await browser.newContext({ storageState: state, ...ctxOpts });
  ctx.setDefaultTimeout(15000);
  // Keep a handle on every audio element that plays, to check the tutor's server voice.
  await ctx.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    window.__audios = [];
    HTMLMediaElement.prototype.play = function (...a) {
      if (!window.__audios.includes(this)) window.__audios.push(this);
      return play.apply(this, a);
    };
  });
  // FAKE_SPEECH=1: a device voice that behaves like Chrome's (a queue, async start and end, cancel drops the queue),
  // recording what it is asked to say, since this headless browser has no voices of its own.
  if (process.env.FAKE_SPEECH)
    await ctx.addInitScript(() => {
      const spoken = (window.__spoken = []);
      class U extends EventTarget {
        constructor(t) { super(); Object.assign(this, { text: t, voice: null, lang: "", rate: 1, pitch: 1, volume: 1 }); }
      }
      const voices = [{ name: "Google US English", lang: "en-US", localService: false, default: true, voiceURI: "g" }];
      let queue = [], current = null, timer = null;
      const fire = (u, name, extra = {}) => { const e = Object.assign(new Event(name), extra); u["on" + name]?.(e); };
      const next = () => {
        if (current || !queue.length) return;
        const u = (current = queue.shift());
        setTimeout(() => {
          if (current !== u) return;
          spoken.push({ text: u.text, volume: u.volume, at: Date.now() });
          fire(u, "start");
          timer = setTimeout(() => { if (current !== u) return; current = null; fire(u, "end"); next(); }, 150 + u.text.length * 15);
        }, 30);
      };
      const ss = {
        get speaking() { return !!current; }, get pending() { return queue.length > 0; }, paused: false,
        getVoices: () => voices, speak(u) { queue.push(u); next(); },
        cancel() { const c = current; current = null; clearTimeout(timer); const q = queue; queue = []; if (c) fire(c, "error", { error: "interrupted" }); q.forEach((u) => fire(u, "error", { error: "canceled" })); },
        pause() {}, resume() {}, addEventListener() {}, removeEventListener() {},
      };
      Object.defineProperty(window, "speechSynthesis", { value: ss, configurable: true });
      window.SpeechSynthesisUtterance = U;
    });
  const page = await ctx.newPage();
  page.__voice = [];
  page.__prepare = [];
  page.on("response", (r) => {
    if (r.url().includes("/api/tts/audio")) {
      const v = { url: r.url(), status: r.status(), type: r.headers()["content-type"] ?? "", cache: r.headers()["cache-control"] ?? "", bytes: 0 };
      page.__voice.push(v);
      r.body().then((b) => (v.bytes = b.length)).catch(() => undefined);
    }
    if (r.url().includes("/api/tts/prepare")) r.json().then((j) => page.__prepare.push(j)).catch(() => undefined);
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await page.goto(`${BASE}/app/docs/${docId}?set=${wb}`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /^learn/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.getByRole("button", { name: /start lesson/i }).first().click();
  return { ctx, page, errors };
}
const shot = (page, n) => page.screenshot({ path: path.join(OUT, `${n}.png`) });

// ---------- desktop
{
  const { ctx, page, errors } = await lesson("desktop", { viewport: { width: 1440, height: 900 } });
  await sleep(800);
  const full = await page.evaluate(() => {
    const r = document.querySelector('[role="region"][aria-label^="Whiteboard lesson"]');
    const box = r.getBoundingClientRect();
    return { fixed: getComputedStyle(r).position === "fixed", w: box.width, h: box.height, native: document.fullscreenElement === r };
  });
  check("the lesson opens full screen", full.fixed && full.w >= 1400 && full.h >= 880, JSON.stringify(full));
  check("the tutor panel sits beside the board", await page.getByText("Your tutor").isVisible());
  check("no video-style playback bar", (await page.getByRole("button", { name: /previous step|next step/i }).count()) === 0 && (await page.locator('[aria-label^="Lesson progress"]').count()) === 0);
  check("one clear button stops the tutor", await page.getByRole("button", { name: "Pause the tutor" }).isVisible());
  await page.getByRole("button", { name: /^more/i }).click();
  await page.getByRole("button", { name: /talking speed/i }).click(); // a bit faster
  await page.getByRole("button", { name: /talking speed/i }).click(); // faster
  check("talking speed is in the More menu", /Faster/.test(await page.getByRole("button", { name: /talking speed/i }).innerText()));
  await page.keyboard.press("Escape");
  await shot(page, "01-fullscreen-start");

  // VOICE=1: the server has a voice set up (Gemini through the demo model), so the tutor speaks real audio.
  if (process.env.VOICE_LIMIT) {
    // The provider refuses after its first request (like a free tier): the lesson goes on with the device voice.
    const told = await until(async () => page.__prepare.some((p) => p.pauseMs > 0), 30000);
    check("the app hears the provider's 'too many requests' and rests the server voice", told, JSON.stringify(page.__prepare.slice(0, 3)));
  } else if (process.env.VOICE) {
    const heard = await until(async () => page.__voice.some((v) => v.status === 200 && /audio\/mpeg/.test(v.type)), 20000);
    check("the tutor speaks with the server voice, as MP3", heard, JSON.stringify(page.__voice.slice(0, 2)));
    check("the voice can be cached by the browser and the CDN", page.__voice.some((v) => /public/.test(v.cache) && /immutable/.test(v.cache)));
    // Decode a step's audio in the browser and measure it: it must be as long as the words and clearly audible.
    const first = page.__voice.find((v) => v.status === 200)?.url;
    const sound = first
      ? await page.evaluate(async (u) => {
          const buf = await (await fetch(u)).arrayBuffer();
          const audio = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(buf);
          const d = audio.getChannelData(0);
          let sum = 0;
          for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
          return { secs: audio.duration, rate: audio.sampleRate, rmsDb: 10 * Math.log10(sum / d.length) };
        }, first)
      : null;
    // The demo voice is a quiet tone (about -32 dB on average); the broken MP3 measured about -65 dB.
    check("the voice audio decodes in the browser and is audible", !!sound && sound.secs > 1 && sound.rmsDb > -45, JSON.stringify(sound));
    const perStep = page.__voice.filter((v) => v.status === 200).map((v) => v.bytes);
    check("each step's audio is small MP3 (under 120 KB; WAV was up to 500 KB)", perStep.length > 0 && perStep.every((b) => b > 0 && b < 120_000), JSON.stringify(perStep));
    if (process.env.DEMO_TTS_LOG) {
      await sleep(4000);
      const log = JSON.parse(fs.readFileSync(process.env.DEMO_TTS_LOG, "utf8"));
      const steps = log.reduce((n, r) => n + r.text.split(/\n\n/).length, 0);
      check("several board steps share one voice request", log.some((r) => r.text.includes("\n\n")) && log.length < steps, `${log.length} requests for ${steps} steps`);
    }
    const playing = await until(async () => page.evaluate(() => window.__audios.some((a) => !a.paused && a.currentTime > 0 && !String(a.src).startsWith("data:"))), 15000);
    check("the voice audio is playing", playing);
  }

  if (process.env.FAKE_SPEECH) {
    const said = await until(async () => page.evaluate(() => window.__spoken.some((x) => x.volume > 0 && /\w{3}/.test(x.text))), 15000);
    const list = await page.evaluate(() => window.__spoken.map((x) => `${x.volume}:${x.text.slice(0, 30)}`));
    check("the device voice speaks the lesson aloud", said, JSON.stringify(list.slice(0, 4)));
  }
  // Raising a hand stops the tutor at once; pressing play carries on.
  await sleep(1500);
  await page.getByRole("button", { name: /raise your hand/i }).click();
  await sleep(300);
  const paused = await page.locator('[aria-live="polite"]').first().innerText();
  check("raising a hand stops the tutor", /Paused|listening/i.test(paused), paused);
  check("and opens the question box", await page.getByLabel("Ask the tutor a question").evaluate((el) => el === document.activeElement));
  if (process.env.VOICE) check("raising a hand stops the voice", await page.evaluate(() => window.__audios.every((a) => a.paused)));
  await page.getByRole("button", { name: "Continue" }).click();

  // The 3D model appears and draws something.
  const modelShown = await until(async () => (await page.locator("figure.wb-model canvas").count()) > 0, 90000);
  check("a 3D model appears on the board", modelShown);
  let drawn = false;
  if (modelShown) {
    await page.locator("figure.wb-model").first().scrollIntoViewIfNeeded();
    await until(async () => (await page.getByText("Drag to turn").count()) > 0, 20000);
    await sleep(1200);
    const png = await page.locator("figure.wb-model canvas").first().screenshot();
    // A blank canvas compresses to almost nothing; a drawn model doesn't.
    drawn = png.length > 12000;
    check("the 3D model is drawn (WebGL)", drawn, `${png.length} bytes`);
    const labels = await page.locator("figure.wb-model").first().innerText();
    check("the model lists its parts as text", /Cristae/.test(labels) && /Matrix/.test(labels));
    // Turning with the keyboard must not move the lesson on.
    const before = await page.evaluate(() => document.querySelector('[aria-label="Lesson progress"], [role="group"][aria-label^="Lesson progress"]')?.getAttribute("aria-label"));
    await page.locator('[aria-roledescription="3D model"]').first().focus();
    for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
    const after = await page.evaluate(() => document.querySelector('[role="group"][aria-label^="Lesson progress"]')?.getAttribute("aria-label"));
    check("arrow keys turn the model, not the lesson", before === after || !before);
    await shot(page, "02-model3d");
  }

  // The tutor's check question waits for an answer.
  const waiting = await until(async () => (await page.getByText("Quick question").count()) > 0 && (await page.getByRole("button", { name: "Muscle cells" }).isEnabled().catch(() => false)), 90000);
  check("the tutor asks a check question and waits", waiting);
  if (waiting) {
    await sleep(3000);
    check("it keeps waiting until the student answers", await page.getByRole("button", { name: "Muscle cells" }).isEnabled());
    await shot(page, "03-check-question");
    // Raising a hand during the quick question, then carrying on, brings the same question back once, still answerable.
    await page.getByRole("button", { name: /raise your hand/i }).click();
    await page.getByLabel("Ask the tutor a question").fill("Can you give me a hint?");
    await page.getByLabel("Ask the tutor a question").press("Enter");
    const hinted = await until(async () => (await page.getByRole("button", { name: "Yes, carry on" }).count()) > 0, 40000);
    if (hinted) await page.getByRole("button", { name: "Yes, carry on" }).click();
    const back = await until(async () => page.getByRole("button", { name: "Muscle cells" }).isEnabled().catch(() => false), 30000);
    const cards = await page.locator('[aria-label="Quick question from your tutor"]').count();
    check("after a question, the quick question comes back once and can be answered", hinted && back && cards === 1, `cards on the board: ${cards}`);
    // Answer with the keyboard while nothing in the lesson has focus (as after a button disappears).
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
    await page.keyboard.press("2"); // Fat cells
    let heard = "";
    // Captions show one sentence at a time, so collect them as the tutor speaks.
    await until(async () => {
      heard += " " + (await page.locator("[data-wb-caption]").innerText().catch(() => ""));
      return /Muscle cells/.test(heard);
    }, 15000, 250);
    const marked = await page.getByRole("button", { name: "Muscle cells" }).evaluate((b) => b.className.includes("bg-lime"));
    check("number keys answer without tapping the board first", marked);
    check("a wrong answer gets the right one and why", /Not quite/.test(heard) && /Muscle cells/.test(heard) && marked, heard.replace(/\s+/g, " ").slice(0, 120));
    const card = await page.locator("[data-wb-check-feedback]").innerText().catch(() => "");
    check("the card says why the wrong answer is wrong", /isn.t it/.test(card) && /store energy/.test(card) && /Muscle cells/.test(card), card.replace(/\s+/g, " ").slice(0, 140));
    await shot(page, "04-check-feedback");
  }

  // Ask a question by raising a hand.
  await page.getByRole("button", { name: /raise your hand/i }).click();
  const box = page.getByLabel("Ask the tutor a question");
  await box.fill("What shape is a water molecule?");
  await box.press("Enter");
  const answered = await until(async () => (await page.locator("figure.wb-model figcaption", { hasText: "A water molecule" }).count()) > 0, 30000);
  check("the tutor answers on the board, with a 3D molecule", answered);
  const confirm = await until(async () => (await page.getByRole("button", { name: "Yes, carry on" }).count()) > 0, 40000);
  check('then asks "Does that make sense?"', confirm);
  await shot(page, "05-answer-and-confirm");
  if (confirm) {
    await page.getByRole("button", { name: "Explain it more simply" }).click();
    const simpler = await until(async () => (await page.getByText("Can you explain that more simply?").count()) > 0, 10000);
    check("explain more simply asks again", simpler);
    const again = await until(async () => (await page.getByRole("button", { name: "Yes, carry on" }).count()) > 0, 40000);
    check("and checks again after the simpler answer", again);
    await shot(page, "06-simpler");
    if (again) {
      await page.getByRole("button", { name: "Yes, carry on" }).click();
      await sleep(400);
      const status = await page.locator('[aria-live="polite"]').first().innerText();
      check("carry on picks the lesson back up", !/Waiting/.test(status), status);
      // Space pauses even though the pressed button is gone and focus is back on the page.
      await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
      await page.keyboard.press("Space");
      await sleep(300);
      const afterSpace = await page.locator('[aria-live="polite"]').first().innerText();
      check("Space pauses without tapping the board first", /Paused/i.test(afterSpace), afterSpace);
      // A note the model wrote under another field name still shows its words.
      await page.getByRole("button", { name: /raise your hand/i }).first().click();
      const box2 = page.getByLabel("Ask the tutor a question");
      await box2.fill("What happens without oxygen?");
      await box2.press("Enter");
      const noteShown = await until(async () => /No oxygen/.test(await page.locator(".wb-board").first().innerText().catch(() => "")), 30000);
      check("the answer's note card has its words", noteShown);
      const c2 = await until(async () => (await page.getByRole("button", { name: "Yes, carry on" }).count()) > 0, 40000);
      if (c2) await page.getByRole("button", { name: "Yes, carry on" }).click();
    }
  }
  // "Test the voice" reports which voice spoke. This headless browser has no device voices, so without the server
  // voice it must say plainly that none could play (and the lesson must say so too, with captions on).
  await page.getByRole("button", { name: /^more/i }).click();
  await page.getByRole("button", { name: "Test the voice" }).click();
  const tested = await until(async () => (await page.locator("[data-wb-voice-test]").count()) > 0, 15000);
  const result = tested ? await page.locator("[data-wb-voice-test]").innerText() : "";
  if (process.env.VOICE) check("Test the voice says the server voice spoke", /Gemini voice/.test(result), result);
  else if (process.env.FAKE_SPEECH) check("Test the voice says the device voice spoke", /this device's voice \(Google US English\)/.test(result), result);
  else check("Test the voice says when no voice can play", /No voice could play/.test(result), result);
  await page.keyboard.press("Escape");
  if (!process.env.VOICE && !process.env.FAKE_SPEECH) {
    const notice = await page.locator("[data-wb-voice-notice]").getAttribute("data-wb-voice-notice").catch(() => null);
    check("a silent lesson says so on screen, with captions on", notice === "none" && (await page.locator("[data-wb-caption]").count()) > 0, String(notice));
  }
  // Leave full screen with the button.
  await page.getByRole("button", { name: /leave full screen/i }).click();
  await sleep(300);
  check("leaving full screen keeps the lesson", (await page.evaluate(() => getComputedStyle(document.querySelector('[role="region"][aria-label^="Whiteboard lesson"]')).position)) !== "fixed");
  await shot(page, "07-left-fullscreen");
  check("no errors on the page (desktop)", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ---------- phone
{
  const { ctx, page, errors } = await lesson("phone", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await sleep(2500);
  const full = await page.evaluate(() => {
    const r = document.querySelector('[role="region"][aria-label^="Whiteboard lesson"]');
    return getComputedStyle(r).position === "fixed" && document.documentElement.scrollWidth <= window.innerWidth + 1;
  });
  check("phone: full screen without sideways scrolling", full);
  check("phone: raise hand is on screen", await page.getByRole("button", { name: /raise your hand/i }).isVisible());
  await shot(page, "08-phone");
  const model = await until(async () => (await page.locator("figure.wb-model").count()) > 0, 90000);
  if (model) {
    await page.locator("figure.wb-model").first().scrollIntoViewIfNeeded();
    await sleep(2500);
    await shot(page, "09-phone-model");
  }
  check("phone: 3D model fits the screen", model && (await page.locator("figure.wb-model").first().evaluate((f) => f.getBoundingClientRect().width <= window.innerWidth)));
  check("no errors on the page (phone)", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ---------- reduced motion
{
  const { ctx, page } = await lesson("reduced", { viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  await sleep(1500);
  const animated = await page.evaluate(() => [...document.querySelectorAll(".wb-board *")].some((e) => getComputedStyle(e).animationName !== "none" && getComputedStyle(e).animationPlayState === "running" && parseFloat(getComputedStyle(e).animationDuration) > 0.05));
  check("reduced motion: the board writes without animation", !animated);
  await shot(page, "10-reduced-motion");
  await ctx.close();
}

console.log(results.join("\n"));
console.log(`\n${results.length - problems.length}/${results.length} checks passed`);
fs.writeFileSync(path.join(OUT, "results.txt"), results.join("\n") + "\n");
await browser.close();
process.exit(problems.length ? 1 : 0);
