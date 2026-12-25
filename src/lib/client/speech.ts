/**
 * Browser speech helper: reads text aloud with the device's own voices.
 *
 * Robust by design, because lessons must always move on:
 * - text is split into short sentence chunks and queued (Chrome stops long utterances after ~15 s);
 * - when a voice never fires word "boundary" events (many network voices), word timing is estimated;
 * - when speech is missing, muted, blocked or stuck, a word-count timer takes over and still fires
 *   onBoundary for every word and onEnd at the end.
 */

export type VoiceSlot = "a" | "b";

export interface SpeakOptions {
  rate?: number;
  voice?: VoiceSlot;
  lang?: string;
  /** Run silently on the timer (captions and lesson timing still work). */
  muted?: boolean;
  onBoundary?: (charIndex: number) => void;
  onStart?: () => void;
  onEnd?: () => void;
}

export interface SpeechHandle {
  cancel(): void;
  pause(): void;
  resume(): void;
}

/* ------------------------------------------------------------------ */
/* Pure helpers (exported for tests)                                   */
/* ------------------------------------------------------------------ */

export interface Chunk {
  text: string;
  /** Offset of this chunk in the original text. */
  start: number;
}

/**
 * Splits text into sentence-sized chunks of at most `max` characters, keeping original offsets.
 * 150 characters is about 9 s of speech at 1x (12 s at 0.75x), under Chrome's ~15 s cut-off.
 */
export function splitForSpeech(text: string, max = 150): Chunk[] {
  const out: Chunk[] = [];
  const pushPiece = (start: number, end: number) => {
    // trim but keep offsets right
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (end > start) out.push({ text: text.slice(start, end), start });
  };
  const splitLong = (start: number, end: number) => {
    let s = start;
    while (end - s > max) {
      const windowEnd = s + max;
      const slice = text.slice(s, windowEnd);
      // prefer a clause break, then a space
      let cut = -1;
      const clause = /[,;:—–)](?=\s)/g;
      let m: RegExpExecArray | null;
      while ((m = clause.exec(slice))) if (m.index > max * 0.35) cut = m.index + 1;
      if (cut < 0) {
        const sp = slice.lastIndexOf(" ");
        cut = sp > max * 0.3 ? sp : max;
      }
      pushPiece(s, s + cut);
      s += cut;
    }
    pushPiece(s, end);
  };
  // A sentence ends at . ! ? … (plus closing quotes/brackets) followed by a space or the end,
  // so "3.5" and "www.site.rw" stay whole.
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (!/[.!?…]/.test(text[i])) continue;
    let j = i + 1;
    while (j < text.length && /[.!?…"'”’)\]]/.test(text[j])) j++;
    if (j >= text.length || /\s/.test(text[j])) {
      splitLong(from, j);
      from = j;
      i = j - 1;
    }
  }
  if (from < text.length) splitLong(from, text.length);
  return out;
}

export interface TimedWord {
  /** Index of the word's first character in the text. */
  charIndex: number;
  /** Milliseconds from the start at which the word begins. */
  at: number;
}

const BASE_WPM = 170;

/** Word start times for reading `text` at `rate` (about 170 words per minute at 1x). */
export function planTimedWords(text: string, rate = 1): { words: TimedWord[]; total: number } {
  const r = Math.max(0.25, rate || 1);
  const perWord = 60000 / (BASE_WPM * r);
  const words: TimedWord[] = [];
  const re = /\S+/g;
  let t = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    words.push({ charIndex: m.index, at: Math.round(t) });
    const w = m[0];
    const letters = w.replace(/[^\p{L}\p{N}]/gu, "").length;
    // longer words take a little longer; punctuation adds a short breath
    let d = perWord * (0.72 + Math.min(letters, 14) * 0.045);
    if (/[.!?…]["'”’)]*$/.test(w)) d += 260 / r;
    else if (/[,;:—–]$/.test(w)) d += 120 / r;
    t += d;
  }
  return { words, total: Math.round(t) };
}

/** Estimated milliseconds to read `text` aloud at `rate`. */
export function estimateSpeechMs(text: string, rate = 1): number {
  return planTimedWords(text, rate).total;
}

const NOVELTY = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|ralph|kathy|princess|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

/** Higher is better. Exported for tests. */
export function scoreVoice(v: Pick<SpeechSynthesisVoice, "name" | "lang" | "localService" | "default">, lang = "en"): number {
  const vl = (v.lang || "").toLowerCase().replace("_", "-");
  const want = lang.toLowerCase();
  let s = 0;
  if (vl === want) s += 6;
  else if (vl.split("-")[0] === want.split("-")[0]) s += 4;
  else return -100;
  if (vl === "en-gb" || vl === "en-us") s += 1.5;
  const n = v.name;
  if (/natural/i.test(n)) s += 7;
  if (/online/i.test(n)) s += 3;
  if (/google/i.test(n)) s += 4;
  if (/premium|enhanced|neural/i.test(n)) s += 4;
  if (/samantha|daniel|karen|moira|serena|aria|jenny|guy|libby|sonia|ryan/i.test(n)) s += 1;
  if (NOVELTY.test(n)) s -= 12;
  if (/espeak|robot/i.test(n)) s -= 6;
  if (v.default) s += 0.5;
  return s;
}

/* ------------------------------------------------------------------ */
/* Voices                                                              */
/* ------------------------------------------------------------------ */

const hasWindow = () => typeof window !== "undefined";

export function speechSupported(): boolean {
  return hasWindow() && "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function";
}

let voicesListening = false;
let voiceCache: SpeechSynthesisVoice[] = [];
const voiceWaiters = new Set<() => void>();

function refreshVoices() {
  if (!speechSupported()) return;
  const v = window.speechSynthesis.getVoices();
  if (v.length) voiceCache = v;
  if (voiceCache.length) {
    voiceWaiters.forEach((f) => f());
    voiceWaiters.clear();
  }
}

function listenVoices() {
  if (voicesListening || !speechSupported()) return;
  voicesListening = true;
  refreshVoices();
  try {
    window.speechSynthesis.addEventListener("voiceschanged", refreshVoices);
  } catch {
    // very old engines: fall back to the property
    (window.speechSynthesis as SpeechSynthesis & { onvoiceschanged: unknown }).onvoiceschanged = refreshVoices;
  }
}

function waitForVoices(ms: number): Promise<void> {
  listenVoices();
  if (voiceCache.length) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      voiceWaiters.delete(done);
      resolve();
    };
    const t = setTimeout(done, ms);
    voiceWaiters.add(done);
  });
}

/** Voices for a language ("en" by default), best first. The list fills in once the browser has loaded its voices. */
export function listVoices(lang = "en"): SpeechSynthesisVoice[] {
  listenVoices();
  if (!voiceCache.length && speechSupported()) voiceCache = window.speechSynthesis.getVoices();
  return voiceCache
    .map((v) => ({ v, s: scoreVoice(v, lang) }))
    .filter((x) => x.s > -50)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.v);
}

function pickVoice(slot: VoiceSlot, lang: string): { voice: SpeechSynthesisVoice | null; pitch: number } {
  const list = listVoices(lang);
  if (!list.length) return { voice: null, pitch: slot === "b" ? 0.86 : 1 };
  const a = list[0];
  if (slot === "a") return { voice: a, pitch: 1 };
  // A second, clearly different voice: different name, and if possible a different "family" (first word).
  const family = (v: SpeechSynthesisVoice) => v.name.replace(/^(microsoft|google|apple)\s+/i, "").split(/[\s(]/)[0].toLowerCase();
  const b = list.find((v) => v.name !== a.name && family(v) !== family(a) && scoreVoice(v, lang) > scoreVoice(a, lang) - 8) ?? list.find((v) => v.name !== a.name);
  return b ? { voice: b, pitch: 1 } : { voice: a, pitch: 0.82 };
}

/* ------------------------------------------------------------------ */
/* Whether the device voice really speaks                              */
/* ------------------------------------------------------------------ */

/** What the device's own voice did last time: speaking (with which voice), or unavailable (and why). */
export interface DeviceVoiceStatus {
  state: "unknown" | "speaking" | "unavailable";
  voice?: string;
  reason?: "not-supported" | "never-started" | "error";
}
let deviceStatus: DeviceVoiceStatus = { state: "unknown" };
const deviceListeners = new Set<(s: DeviceVoiceStatus) => void>();

export function deviceVoiceStatus(): DeviceVoiceStatus {
  return deviceStatus;
}

export function onDeviceVoiceStatus(f: (s: DeviceVoiceStatus) => void): () => void {
  deviceListeners.add(f);
  return () => deviceListeners.delete(f);
}

function setDeviceStatus(s: DeviceVoiceStatus) {
  if (s.state === deviceStatus.state && s.voice === deviceStatus.voice && s.reason === deviceStatus.reason) return;
  deviceStatus = s;
  deviceListeners.forEach((f) => f(s));
}

/* ------------------------------------------------------------------ */
/* Speaking                                                            */
/* ------------------------------------------------------------------ */

let active: Session | null = null;

class Session implements SpeechHandle {
  private chunks: Chunk[];
  private i = 0;
  private cancelled = false;
  private paused = false;
  private finished = false;
  private started = false;
  /** Timer mode for the rest of this session (no voice, muted, or the engine misbehaved). */
  private timerMode: boolean;
  /** The voice fires real word boundaries, so no estimating is needed. */
  private realBoundaries = false;
  /** One retry when an utterance never starts (Chrome drops some after cancel). */
  private retried = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private utter: SpeechSynthesisUtterance | null = null;
  /** Timer-mode bookkeeping for pause/resume. */
  private chunkStartedAt = 0;
  private chunkElapsed = 0;
  private lastChar = 0;

  constructor(private text: string, private opts: SpeakOptions) {
    this.chunks = splitForSpeech(text);
    this.timerMode = !!opts.muted || !speechSupported();
    if (!opts.muted && !speechSupported()) setDeviceStatus({ state: "unavailable", reason: "not-supported" });
  }

  run() {
    if (!this.chunks.length) {
      this.fireStart();
      this.later(() => this.finish(), 30);
      return;
    }
    if (this.timerMode) {
      this.playChunk();
      return;
    }
    waitForVoices(800).then(() => {
      if (this.cancelled) return;
      let cleared = false;
      try {
        // Chrome can be left speaking or paused by an earlier page; clear it before we queue.
        const ss = window.speechSynthesis;
        if (ss.speaking || ss.pending) {
          ss.cancel();
          cleared = true;
        }
        if (ss.paused) ss.resume();
      } catch {
        this.timerMode = true;
      }
      // Chrome sometimes drops an utterance queued in the same tick as cancel().
      if (cleared) this.later(() => this.playChunk(), 60);
      else this.playChunk();
    });
  }

  private rate() {
    return Math.min(2, Math.max(0.5, this.opts.rate ?? 1));
  }

  private later(f: () => void, ms: number) {
    const t = setTimeout(() => {
      this.timers = this.timers.filter((x) => x !== t);
      f();
    }, ms);
    this.timers.push(t);
    return t;
  }

  private clearTimers() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }

  private fireStart() {
    if (this.started) return;
    this.started = true;
    this.opts.onStart?.();
  }

  private boundary(ch: number) {
    if (this.cancelled) return;
    this.lastChar = ch;
    this.opts.onBoundary?.(ch);
  }

  private finish() {
    if (this.finished || this.cancelled) return;
    this.finished = true;
    this.clearTimers();
    if (active === this) active = null;
    this.opts.onEnd?.();
  }

  private nextChunk() {
    if (this.cancelled) return;
    this.i++;
    this.chunkElapsed = 0;
    if (this.i >= this.chunks.length) this.finish();
    else this.playChunk();
  }

  private playChunk() {
    if (this.cancelled || this.paused) return;
    if (this.timerMode) this.playTimed(0);
    else this.playVoice();
  }

  /** Fires estimated boundaries for the current chunk, starting `from` ms in. */
  private tickWords(from: number, onDone?: () => void) {
    const c = this.chunks[this.i];
    const plan = planTimedWords(c.text, this.rate());
    for (const w of plan.words) {
      if (w.at < from) continue;
      this.later(() => {
        if (!this.realBoundaries || this.timerMode) this.boundary(c.start + w.charIndex);
      }, w.at - from);
    }
    if (onDone) this.later(onDone, Math.max(0, plan.total - from) + 40);
  }

  private playTimed(from: number) {
    this.fireStart();
    this.chunkStartedAt = Date.now() - from;
    this.tickWords(from, () => this.nextChunk());
  }

  private playVoice() {
    const c = this.chunks[this.i];
    let u: SpeechSynthesisUtterance;
    try {
      u = new SpeechSynthesisUtterance(c.text);
    } catch {
      this.timerMode = true;
      this.playTimed(0);
      return;
    }
    const { voice, pitch } = pickVoice(this.opts.voice ?? "a", this.opts.lang ?? "en");
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else if (this.opts.lang) u.lang = this.opts.lang;
    u.rate = this.rate();
    u.pitch = pitch;
    this.utter = u;
    const expected = planTimedWords(c.text, this.rate()).total;
    let chunkStarted = false;
    let chunkDone = false;
    const done = () => {
      if (chunkDone) return;
      chunkDone = true;
      this.clearTimers();
      this.utter = null;
      this.nextChunk();
    };
    const toTimer = (reason: "never-started" | "error" = "error") => {
      // The engine is stuck or refused: finish the rest silently so the lesson moves on.
      if (chunkDone || this.cancelled) return;
      setDeviceStatus({ state: "unavailable", reason });
      chunkDone = true;
      this.clearTimers();
      this.utter = null;
      this.timerMode = true;
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
      this.playTimed(0);
    };
    u.onstart = () => {
      if (this.cancelled || chunkDone) return;
      chunkStarted = true;
      setDeviceStatus({ state: "speaking", voice: u.voice?.name || "the browser's default voice" });
      this.fireStart();
      this.chunkStartedAt = Date.now();
      if (!this.realBoundaries) this.tickWords(0);
      // Watchdog: some engines never fire "end".
      this.later(() => {
        if (!chunkDone && !this.paused) done();
      }, expected * 2.6 + 4000);
    };
    u.onboundary = (e: SpeechSynthesisEvent) => {
      if (this.cancelled || chunkDone || e.name === "sentence") return;
      if (!this.realBoundaries) {
        this.realBoundaries = true;
      }
      this.boundary(c.start + (e.charIndex ?? 0));
    };
    u.onend = () => {
      if (this.cancelled) return;
      done();
    };
    u.onerror = (e: SpeechSynthesisErrorEvent) => {
      if (this.cancelled || e.error === "interrupted" || e.error === "canceled") {
        if (!this.cancelled && !this.paused) done();
        return;
      }
      toTimer();
    };
    try {
      window.speechSynthesis.speak(u);
    } catch {
      toTimer();
      return;
    }
    // If nothing starts (autoplay blocked, no voices on Android), retry once, then fall back.
    this.later(() => {
      if (chunkStarted || chunkDone || this.paused || this.cancelled) return;
      if (!this.retried) {
        this.retried = true;
        chunkDone = true;
        u.onend = u.onerror = u.onboundary = u.onstart = null;
        this.utter = null;
        try {
          window.speechSynthesis.cancel();
        } catch {
          /* ignore */
        }
        this.later(() => this.playChunk(), 120);
      } else toTimer("never-started");
    }, 2200);
  }

  cancel() {
    if (this.cancelled) return;
    this.cancelled = true;
    this.clearTimers();
    if (this.utter && speechSupported()) {
      this.utter.onend = this.utter.onerror = this.utter.onboundary = this.utter.onstart = null;
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
    }
    this.utter = null;
    if (active === this) active = null;
  }

  pause() {
    if (this.paused || this.cancelled || this.finished) return;
    this.paused = true;
    this.clearTimers();
    if (this.timerMode || !this.utter) {
      this.chunkElapsed = Date.now() - this.chunkStartedAt;
      return;
    }
    // speechSynthesis.pause() is unreliable (Chrome on Android ignores it, resume sometimes never comes),
    // so stop the voice and restart this chunk from the last word on resume.
    const u = this.utter;
    u.onend = u.onerror = u.onboundary = u.onstart = null;
    this.utter = null;
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }

  resume() {
    if (!this.paused || this.cancelled || this.finished) return;
    this.paused = false;
    if (this.timerMode) {
      this.playTimed(this.chunkElapsed);
      return;
    }
    // Restart the current chunk from the last word we reached.
    const c = this.chunks[this.i];
    const rel = Math.max(0, Math.min(c.text.length, this.lastChar - c.start));
    if (rel > 0 && rel < c.text.length - 1) {
      const rest = c.text.slice(rel);
      this.chunks[this.i] = { text: rest, start: c.start + rel };
    }
    this.playVoice();
  }
}

/** Reads `text` aloud. Only one text plays at a time: a new call stops the previous one (without its onEnd). */
export function speak(text: string, opts: SpeakOptions = {}): SpeechHandle {
  if (active) active.cancel();
  const s = new Session(text ?? "", opts);
  active = s;
  s.run();
  return s;
}

/** Stops whatever is being read. */
export function stopAll() {
  if (active) active.cancel();
  active = null;
  if (speechSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Call inside a tap/click handler before the first speak(): iOS Safari and some Android browsers
 * only allow speech that starts from a user gesture.
 */
export function unlockSpeech() {
  if (!speechSupported()) return;
  listenVoices();
  try {
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    window.speechSynthesis.speak(u);
  } catch {
    /* ignore */
  }
}
