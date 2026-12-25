/**
 * The tutor's voice in the browser: real voice audio from the server (Gemini or ElevenLabs), one sentence at a time,
 * with captions kept in step. Falls back to the device's own voice (speech.ts) when the server has no voice set up,
 * a sentence can't be fetched, or the browser won't play audio.
 *
 * Audio for a sentence is fetched from a signed, cacheable address, so the browser and the CDN keep it: a lesson
 * heard twice, or by a whole class, costs one request per sentence.
 */
import { planTimedWords, speak, splitForSpeech, type Chunk } from "./speech";

export interface VoiceOptions {
  rate: number;
  muted: boolean;
  onBoundary: (charIndex: number) => void;
  onStart: () => void;
  onEnd: () => void;
  /** With from: the whole text. A resumed sentence restarts from its beginning, which sounds natural and reuses its audio. */
  full?: string;
  from?: number;
}

type Mode = "unknown" | "server" | "device";
let mode: Mode = "unknown";
const signed = new Map<string, string | null>();
const audioCache = new Map<string, Promise<string>>();
const MAX_CACHED = 80;
/** If a sentence's voice isn't ready by then, the device voice says the rest of the step, so the lesson never stalls. */
const WAIT_FOR_AUDIO_MS = 6000;
let player: HTMLAudioElement | null = null;

/** For tests: forget what was learned about the server voice. */
export function resetVoiceForTests() {
  mode = "unknown";
  signed.clear();
  audioCache.clear();
  player = null;
}

export function voiceMode(): Mode {
  return mode;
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

/** Signed addresses for these sentences, or null when the server has no voice (then the device voice is used). */
async function sign(texts: string[]): Promise<(string | null)[] | null> {
  if (mode === "device") return null;
  const missing = [...new Set(texts.filter((t) => !signed.has(t)))];
  if (missing.length) {
    try {
      const res = await fetch("/api/tts/sign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ texts: missing.slice(0, 60) }),
      });
      if (!res.ok) {
        await res.text().catch(() => "");
        return null; // e.g. too many requests: use the device voice for now, try again later
      }
      const data = (await res.json()) as { enabled?: boolean; urls?: (string | null)[] };
      if (!data.enabled) {
        mode = "device";
        return null;
      }
      mode = "server";
      missing.slice(0, 60).forEach((t, i) => signed.set(t, data.urls?.[i] ?? null));
    } catch {
      return null;
    }
  }
  return texts.map((t) => signed.get(t) ?? null);
}

function fetchAudio(path: string): Promise<string> {
  let p = audioCache.get(path);
  if (!p) {
    p = fetch(path, { credentials: "same-origin" }).then(async (res) => {
      if (!res.ok) {
        // Read the error body so the connection is released at once.
        await res.text().catch(() => "");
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

/** Fetches the voice for sentences that come next (the next step of the lesson), so there is no gap. */
export function prefetchVoice(text: string) {
  const chunks = splitForSpeech(text).map((c) => c.text);
  if (!chunks.length || mode === "device") return;
  void sign(chunks).then((paths) => paths?.forEach((p) => p && void fetchAudio(p).catch(() => undefined)));
}

/** Where to start speaking: from `from`, or from the beginning of the sentence it falls in when full text is given. */
export function startPoint(text: string, o: Pick<VoiceOptions, "full" | "from">): { text: string; shift: number } {
  if (o.full == null || !o.from) return { text, shift: 0 };
  const sentence = splitForSpeech(o.full).filter((c) => c.start <= o.from!).pop();
  if (!sentence || sentence.start >= o.from) return { text, shift: 0 };
  return { text: o.full.slice(sentence.start), shift: sentence.start - o.from };
}

/**
 * Speaks the text with the server voice when there is one. Boundaries are reported relative to `text` (they can be
 * a little negative when a resumed sentence restarts from its beginning).
 */
export function speakWithVoice(text: string, o: VoiceOptions): { cancel(): void } {
  const device = (t: string, shift: number) =>
    speak(t, { rate: o.rate, muted: o.muted, voice: "a", onBoundary: (c) => o.onBoundary(shift + c), onStart: o.onStart, onEnd: o.onEnd });
  const p = getPlayer();
  if (o.muted || mode === "device" || !p) return device(text, 0);

  const { text: said, shift } = startPoint(text, o);
  const chunks: Chunk[] = splitForSpeech(said);
  let cancelled = false;
  let started = false;
  let fallback: { cancel(): void } | null = null;
  let timers: ReturnType<typeof setTimeout>[] = [];
  let detach: (() => void) | null = null;
  const clear = () => {
    timers.forEach(clearTimeout);
    timers = [];
    detach?.();
    detach = null;
  };
  const toDevice = (fromChunk: number) => {
    if (cancelled) return;
    clear();
    const c = chunks[fromChunk];
    const rest = c ? said.slice(c.start) : "";
    if (!rest.trim()) return o.onEnd();
    fallback = device(rest, shift + (c?.start ?? 0));
  };
  const begin = () => {
    if (started) return;
    started = true;
    o.onStart();
  };

  const play = async (i: number, paths: (string | null)[]) => {
    if (cancelled) return;
    if (i >= chunks.length) {
      clear();
      o.onEnd();
      return;
    }
    const path = paths[i];
    if (!path) return toDevice(i);
    if (paths[i + 1]) void fetchAudio(paths[i + 1]!).catch(() => undefined);
    let src: string;
    try {
      src = await Promise.race([
        fetchAudio(path),
        new Promise<never>((_, reject) => timers.push(setTimeout(() => reject(new Error("voice slow")), WAIT_FOR_AUDIO_MS))),
      ]);
    } catch {
      return toDevice(i);
    }
    if (cancelled) return;
    const c = chunks[i];
    const onMeta = () => {
      const plan = planTimedWords(c.text, 1);
      const real = (Number.isFinite(p.duration) && p.duration > 0 ? p.duration * 1000 : plan.total) / Math.max(0.25, o.rate);
      const scale = plan.total > 0 ? real / plan.total : 1;
      for (const w of plan.words) timers.push(setTimeout(() => !cancelled && o.onBoundary(shift + c.start + w.charIndex), w.at * scale));
    };
    const onEnded = () => {
      clear();
      void play(i + 1, paths);
    };
    const onError = () => toDevice(i);
    p.addEventListener("ended", onEnded);
    p.addEventListener("error", onError);
    detach = () => {
      p.removeEventListener("ended", onEnded);
      p.removeEventListener("error", onError);
    };
    p.src = src;
    p.playbackRate = Math.min(2, Math.max(0.5, o.rate));
    try {
      await p.play();
    } catch {
      return toDevice(i); // autoplay blocked or the format isn't supported: the device voice takes over
    }
    if (cancelled) return;
    begin();
    onMeta();
  };

  void sign(chunks.map((c) => c.text)).then((paths) => {
    if (cancelled) return;
    if (!paths) {
      fallback = device(said, shift);
      return;
    }
    void play(0, paths);
  });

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
