/**
 * The tutor's voice in the browser: real voice audio from the server (Gemini or ElevenLabs), one board step at a
 * time, with captions kept in step. Falls back to the device's own voice (speech.ts) when the server has no voice,
 * a step's audio isn't ready in time, or the provider asked us to wait (free tiers allow few requests a minute).
 *
 * The next few steps are prepared ahead in one request, so the server can speak them in a single provider call.
 * Each step's audio then comes from a signed, cacheable address: a lesson heard again, or by a whole class, costs
 * nothing more.
 */
import { deviceVoiceStatus, onDeviceVoiceStatus, planTimedWords, speak, splitForSpeech, unlockSpeech, type DeviceVoiceStatus } from "./speech";

export interface VoiceOptions {
  rate: number;
  muted: boolean;
  onBoundary: (charIndex: number) => void;
  onStart: () => void;
  onEnd: () => void;
  /** With from: the whole text. A resumed step restarts at the beginning of its sentence, using the same audio. */
  full?: string;
  from?: number;
}

type Mode = "unknown" | "server" | "device";
let mode: Mode = "unknown";
/** Per step text: its signed address, and whether its audio is ready (resolves when prepare answers). */
const prepared = new Map<string, { path: string | null; ready: Promise<boolean> }>();
const audioCache = new Map<string, Promise<string>>();
const MAX_CACHED = 60;
/** Steps prepared together in one request (the server speaks them in one provider call). */
const GROUP = 3;
/** If a step's voice isn't ready by then, the device voice says that step, so the lesson never stalls. */
const WAIT_FOR_AUDIO_MS = 6000;
/** Until then the provider asked us to wait: the device voice speaks. */
let restUntil = 0;
let player: HTMLAudioElement | null = null;
let serverProvider = "";

/**
 * Which voice the tutor is using: the server's (Gemini or ElevenLabs), the device's own, or none (then the lesson
 * runs on captions). `why` says why the server voice isn't used, when it isn't.
 */
export interface VoiceStatus {
  path: "unknown" | "server" | "device" | "none";
  provider?: string;
  deviceVoice?: string;
  why?: "no-server-voice" | "resting" | "not-ready" | "blocked" | "muted";
}
let status: VoiceStatus = { path: "unknown" };
const statusListeners = new Set<(s: VoiceStatus) => void>();
let lastLogged = "";

export function voiceStatus(): VoiceStatus {
  return status;
}

export function onVoiceStatus(f: (s: VoiceStatus) => void): () => void {
  statusListeners.add(f);
  return () => statusListeners.delete(f);
}

/** Tells the server which voice path was taken (no text, no keys), once per change, for the logs. */
function logPath(s: VoiceStatus) {
  const line = `${s.path}|${s.provider ?? ""}|${s.why ?? ""}|${s.deviceVoice ?? ""}`;
  if (line === lastLogged || s.path === "unknown" || typeof fetch === "undefined") return;
  lastLogged = line;
  void fetch("/api/tts/log", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    keepalive: true,
    body: JSON.stringify({ path: s.path, provider: s.provider, why: s.why, deviceVoice: s.deviceVoice }),
  }).catch(() => undefined);
}

function setStatus(s: VoiceStatus) {
  if (JSON.stringify(s) === JSON.stringify(status)) return;
  status = s;
  statusListeners.forEach((f) => f(s));
  logPath(s);
}

/** While the device voice is the one in use, its own report (speaking, or unavailable) decides the status. */
let deviceWhy: VoiceStatus["why"];
function fromDevice(d: DeviceVoiceStatus) {
  if (d.state === "speaking") setStatus({ path: "device", deviceVoice: d.voice, why: deviceWhy });
  else if (d.state === "unavailable") setStatus({ path: "none", why: deviceWhy });
}
onDeviceVoiceStatus((d) => status.path !== "server" && deviceWhy !== undefined && fromDevice(d));

/** For tests: forget what was learned about the server voice. */
export function resetVoiceForTests() {
  mode = "unknown";
  prepared.clear();
  audioCache.clear();
  restUntil = 0;
  player = null;
  status = { path: "unknown" };
  lastLogged = "";
}

export function voiceMode(): Mode {
  return mode;
}

/** The server voice is resting (the provider said "too many requests"); the device voice is used meanwhile. */
export function voiceResting(now = Date.now()): boolean {
  return restUntil > now;
}

function getPlayer(): HTMLAudioElement | null {
  if (typeof window === "undefined" || typeof Audio === "undefined") return null;
  if (!player) {
    player = new Audio();
    player.preload = "auto";
  }
  return player;
}

// A few milliseconds of silence, played inside a tap so phones allow the voice to play later on its own.
const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

/** Call from a tap or click (Start, Continue): lets the browser play the tutor's voice afterwards. */
export function unlockVoice() {
  const p = getPlayer();
  if (!p || !p.paused) return;
  try {
    p.src = SILENT_WAV;
    void p.play().catch(() => undefined);
  } catch {
    /* ignore */
  }
}

const clean = (t: string) => t.replace(/\s+/g, " ").trim();

/** Asks the server to get these steps' audio ready (one request for all of them). */
function prepare(texts: string[]) {
  const list = [...new Set(texts.map(clean).filter((t) => t && !prepared.has(t)))];
  // Asked during a rest too: the server answers from audio it already has, without asking the provider.
  if (!list.length || mode === "device") return;
  const answer = fetch("/api/tts/prepare", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ texts: list }),
  })
    .then(async (res) => {
      if (!res.ok) {
        await res.text().catch(() => "");
        if (res.status === 429) restUntil = Date.now() + 60_000;
        return null;
      }
      return (await res.json()) as { enabled?: boolean; provider?: string; urls?: (string | null)[]; ready?: boolean[]; pauseMs?: number };
    })
    .catch(() => null);
  list.forEach((t, i) => {
    const entry: { path: string | null; ready: Promise<boolean> } = { path: null, ready: Promise.resolve(false) };
    entry.ready = answer.then((data): boolean => {
        if (!data) return false;
        if (data.enabled === false) {
          mode = "device";
          return false;
        }
        mode = "server";
        serverProvider = data.provider ?? serverProvider;
        if (data.pauseMs) restUntil = Math.max(restUntil, Date.now() + data.pauseMs);
        entry.path = data.urls?.[i] ?? null;
        return !!(entry.path && data.ready?.[i]);
      });
    prepared.set(t, entry);
    // A step that couldn't be made is asked for again later (after any rest).
    void entry.ready.then((ok) => {
      if (!ok && prepared.get(t) === entry) prepared.delete(t);
      else if (entry.path) void fetchAudio(entry.path).catch(() => undefined);
    });
  });
}

/**
 * Gets the voice ready for the steps that come next. Pass the upcoming steps' texts in order; when one of the next
 * few has no audio yet, the next few without audio are prepared together, so requests stay few and early.
 */
export function prepareVoiceAhead(upcoming: string[]) {
  if (mode === "device") return;
  const steps = upcoming.map(clean).filter(Boolean);
  if (!steps.slice(0, GROUP).some((t) => !prepared.has(t))) return;
  prepare(steps.filter((t) => !prepared.has(t)).slice(0, GROUP));
}

/** Older name: gets one step ready. */
export function prefetchVoice(text: string) {
  prepareVoiceAhead([text]);
}

function fetchAudio(path: string): Promise<string> {
  let p = audioCache.get(path);
  if (!p) {
    p = fetch(path, { credentials: "same-origin" }).then(async (res) => {
      if (!res.ok) {
        // Read the error body so the connection is released at once.
        await res.text().catch(() => "");
        if (res.status === 429) restUntil = Math.max(restUntil, Date.now() + (Number(res.headers.get("retry-after")) || 60) * 1000);
        throw new Error(`voice ${res.status}`);
      }
      return URL.createObjectURL(await res.blob());
    });
    p.catch(() => audioCache.delete(path));
    audioCache.set(path, p);
    if (audioCache.size > MAX_CACHED) {
      const oldest = audioCache.keys().next().value as string;
      const old = audioCache.get(oldest);
      audioCache.delete(oldest);
      void old?.then((u) => URL.revokeObjectURL(u)).catch(() => undefined);
    }
  }
  return p;
}

/** Where to start speaking: from `from`, or from the beginning of the sentence it falls in when full text is given. */
export function startPoint(text: string, o: Pick<VoiceOptions, "full" | "from">): { text: string; shift: number } {
  if (o.full == null || !o.from) return { text, shift: 0 };
  const sentence = splitForSpeech(o.full).filter((c) => c.start <= o.from!).pop();
  if (!sentence || sentence.start >= o.from) return { text, shift: 0 };
  return { text: o.full.slice(sentence.start), shift: sentence.start - o.from };
}

const withTimeout = <T,>(p: Promise<T>, ms: number, timers: ReturnType<typeof setTimeout>[]) =>
  Promise.race([p, new Promise<never>((_, reject) => timers.push(setTimeout(() => reject(new Error("voice slow")), ms)))]);

/**
 * Speaks one board step with the server voice when there is one. Boundaries are reported relative to `text` (they
 * can be a little negative when a resumed step restarts at the beginning of its sentence).
 */
export function speakWithVoice(text: string, o: VoiceOptions): { cancel(): void } {
  const { text: said, shift } = startPoint(text, o);
  const device = (t: string, sh: number, why: VoiceStatus["why"]) => {
    deviceWhy = why;
    if (o.muted) setStatus({ path: "none", why: "muted" });
    else {
      const d = deviceVoiceStatus();
      if (d.state !== "unknown") fromDevice(d);
    }
    return speak(t, { rate: o.rate, muted: o.muted, voice: "a", onBoundary: (c) => o.onBoundary(sh + c), onStart: o.onStart, onEnd: o.onEnd });
  };
  const p = getPlayer();
  // The audio is for the whole step; a resumed step plays it from the sentence it stopped in.
  const whole = clean(o.full ?? text);
  const offset = o.full != null ? o.full.length - said.length : 0; // where `said` starts in the whole step
  if (o.muted || mode === "device" || !p || !whole) return device(said, shift, o.muted ? "muted" : "no-server-voice");

  let cancelled = false;
  let fallback: { cancel(): void } | null = null;
  let timers: ReturnType<typeof setTimeout>[] = [];
  let detach: (() => void) | null = null;
  const clear = () => {
    timers.forEach(clearTimeout);
    timers = [];
    detach?.();
    detach = null;
  };
  let why: VoiceStatus["why"] = "not-ready";
  const toDevice = () => {
    if (cancelled) return;
    clear();
    if (!said.trim()) return o.onEnd();
    fallback = device(said, shift, voiceResting() ? "resting" : mode === "device" ? "no-server-voice" : why);
  };

  const run = async () => {
    if (!prepared.has(whole)) prepare([whole]);
    const entry = prepared.get(whole);
    let src: string;
    try {
      // While the provider asks us to wait, only audio that is already made is used; the rest goes to the device voice.
      const wait = voiceResting() ? 1500 : WAIT_FOR_AUDIO_MS;
      if (!entry || !(await withTimeout(entry.ready, wait, timers)) || !entry.path) return toDevice();
      src = await withTimeout(fetchAudio(entry.path), wait, timers);
    } catch {
      return toDevice();
    }
    if (cancelled) return;
    clear();
    const full = o.full ?? text;
    const plan = planTimedWords(full, 1);
    const startAt = offset > 0 ? (plan.words.find((w) => w.charIndex >= offset)?.at ?? 0) : 0;
    const onEnded = () => {
      clear();
      o.onEnd();
    };
    p.addEventListener("ended", onEnded);
    p.addEventListener("error", toDevice);
    detach = () => {
      p.removeEventListener("ended", onEnded);
      p.removeEventListener("error", toDevice);
    };
    p.src = src;
    p.playbackRate = Math.min(2, Math.max(0.5, o.rate));
    const durationMs = () => (Number.isFinite(p.duration) && p.duration > 0 ? p.duration * 1000 : plan.total);
    try {
      if (startAt > 0) {
        await new Promise<void>((resolve) => {
          if (p.readyState >= 1) return resolve();
          p.addEventListener("loadedmetadata", () => resolve(), { once: true });
          timers.push(setTimeout(resolve, 1500));
        });
        const scale = plan.total > 0 ? durationMs() / plan.total : 1;
        p.currentTime = (startAt * scale) / 1000;
      }
      await p.play();
    } catch {
      why = "blocked";
      return toDevice(); // autoplay blocked or the format isn't supported: the device voice takes over
    }
    if (cancelled) return;
    setStatus({ path: "server", provider: serverProvider || "server" });
    o.onStart();
    // Captions: the words' estimated times, stretched to the real length of the audio.
    const scale = plan.total > 0 ? durationMs() / plan.total : 1;
    const rate = Math.max(0.25, o.rate);
    for (const w of plan.words) {
      if (w.charIndex < offset) continue;
      const at = ((w.at - startAt) * scale) / rate;
      timers.push(setTimeout(() => !cancelled && o.onBoundary(shift + w.charIndex - offset), Math.max(0, at)));
    }
  };
  void run();

  return {
    cancel() {
      if (cancelled) return;
      cancelled = true;
      clear();
      fallback?.cancel();
      try {
        p.pause();
      } catch {
        /* ignore */
      }
    },
  };
}

/**
 * "Test the voice": says one sentence the way the lesson would, and reports which voice spoke (or that none could).
 * Call it from a tap, so the browser allows sound.
 */
export function testVoice(rate = 1): Promise<VoiceStatus> {
  unlockSpeech();
  unlockVoice();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      off();
      clearTimeout(t);
      resolve(voiceStatus());
    };
    const off = onVoiceStatus((s) => (s.path === "server" || s.path === "none" || s.path === "device") && finish());
    const t = setTimeout(finish, 9000);
    speakWithVoice("Hello! This is your Algojua tutor. Can you hear me?", { rate, muted: false, onBoundary: () => undefined, onStart: () => setTimeout(finish, 0), onEnd: finish });
  });
}
