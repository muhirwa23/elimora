/**
 * Server-side text-to-speech for the tutor's voice. Keys stay on the server; the browser only ever gets audio.
 *
 * Providers (pick with TTS_PROVIDER, or the first one that has a key):
 * - gemini: Google Gemini TTS through the Interactions API, with the existing GEMINI_API_KEY.
 *   GEMINI_TTS_MODEL (default gemini-3.8-flash-lite-tts), GEMINI_TTS_VOICE (default Iapetus, "clear").
 * - elevenlabs: ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID, ELEVENLABS_MODEL (default eleven_flash_v2_5).
 *   Commercial use needs a paid ElevenLabs plan.
 * TTS_PROVIDER=browser (or no key) turns server voices off; the app then uses the device's own voice.
 *
 * Providers return raw speech (16-bit PCM). The server cuts a request that spoke several board steps into one piece
 * per step at the pauses between them, and sends each piece as small MP3 (about 4 KB a second), so a lesson costs
 * few provider requests and little mobile data.
 */
import { createHash } from "node:crypto";
import { Mp3Encoder } from "@breezystack/lamejs";
import { checkSignature, signValue } from "../crypto";
import { redactPersonal } from "./redact";

export const GEMINI_TTS_DEFAULT_MODEL = "gemini-3.8-flash-lite-tts";
/** One of Gemini's prebuilt voices; "Iapetus" is described as clear, which suits students listening in a second language. */
export const GEMINI_TTS_DEFAULT_VOICE = "Iapetus";
export const GEMINI_TTS_VOICES = [
  "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe", "Enceladus", "Iapetus",
  "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar", "Alnilam", "Schedar",
  "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi", "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
] as const;
/**
 * How the tutor should sound, sent with every request (Gemini TTS takes a plain-language style). Written to sound
 * like a real teacher at a board talking to one student, not someone reading a script. It costs no extra requests.
 */
export const TEACHER_STYLE =
  "a warm, encouraging teacher at a whiteboard, talking to one secondary school or university student in person. " +
  "Conversational and unhurried, as if explaining face to face: natural rises and falls in pitch, stress on the key words, " +
  "a little slower for new terms, numbers and formulas, a short pause after a question and before the main point, " +
  "and a smile in the voice. Clear for students listening in their second language. Never flat, rushed or read out.";
/**
 * Version of the voice's style: part of the Gemini voice key, so lessons spoken in an older style are spoken again
 * once in the new one (one request per group of steps, the same as the first time a lesson is played).
 */
const STYLE_VERSION = "t2";
export const ELEVENLABS_DEFAULT_MODEL = "eleven_flash_v2_5";
/** The longest text one board step may have for the server voice (longer steps use the device voice). */
export const TTS_MAX_CHARS = 1500;
/** Board steps spoken in one provider request are kept under this many characters, so a request stays quick. */
export const TTS_GROUP_CHARS = 1100;
/** Audio format version: part of every voice key, so a change of format never reuses old cached audio. */
// mp3-1 came out almost silent at 24 kHz (see encodeMp3), so it is never reused.
const FORMAT = "mp3-2";

/** Raw speech: mono 16-bit samples. */
export interface Pcm {
  samples: Int16Array;
  sampleRate: number;
}

export interface TtsProvider {
  id: "gemini" | "elevenlabs";
  /** Changes whenever the voice would sound different, so cached audio is never reused for another voice. */
  voiceKey: string;
  synthesize(text: string, signal?: AbortSignal): Promise<Pcm>;
}

type Env = Record<string, string | undefined>;

export class TtsError extends Error {
  constructor(
    public status: number,
    message: string,
    /** For "too many requests": how long the provider asks us to wait. */
    public retryAfterMs?: number,
    /** The provider's daily quota (not the per-minute one) is used up. */
    public daily = false,
  ) {
    super(message);
  }
}

/** Reads Retry-After and Google's RetryInfo / QuotaFailure from a refused request. Never keeps the body itself. */
export async function rateLimitInfo(res: Response): Promise<{ retryAfterMs?: number; daily: boolean }> {
  let retryAfterMs: number | undefined;
  const header = res.headers.get("retry-after");
  if (header && /^\d+(\.\d+)?$/.test(header.trim())) retryAfterMs = Number(header) * 1000;
  let daily = false;
  try {
    const body = (await res.json()) as { error?: { details?: { ["@type"]?: string; retryDelay?: string; violations?: { quotaId?: string }[] }[] } };
    for (const d of body?.error?.details ?? []) {
      const delay = /^(\d+(?:\.\d+)?)s$/.exec(d?.retryDelay ?? "");
      if (delay) retryAfterMs = Math.max(retryAfterMs ?? 0, Number(delay[1]) * 1000);
      if (d?.violations?.some((v) => /per ?day/i.test(v?.quotaId ?? ""))) daily = true;
    }
  } catch {
    /* no JSON body */
  }
  return { retryAfterMs, daily };
}

/* ------------------------------------------------------------------ audio */

/** Reads a 16-bit PCM WAV (or headerless 16-bit PCM) into samples. */
export function pcmFromBytes(bytes: Buffer, sampleRateHint = 24000): Pcm {
  let data = bytes;
  let sampleRate = sampleRateHint;
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WAVE") {
    let off = 12;
    data = Buffer.alloc(0);
    while (off + 8 <= bytes.length) {
      const id = bytes.subarray(off, off + 4).toString();
      const size = bytes.readUInt32LE(off + 4);
      if (id === "fmt ") sampleRate = bytes.readUInt32LE(off + 12);
      if (id === "data") {
        data = bytes.subarray(off + 8, Math.min(bytes.length, off + 8 + size));
        break;
      }
      off += 8 + size + (size % 2);
    }
  }
  const n = Math.floor(data.length / 2);
  const samples = new Int16Array(n);
  for (let i = 0; i < n; i++) samples[i] = data.readInt16LE(i * 2);
  return { samples, sampleRate };
}

/** The sample rate written in the first MP3 frame header, or 0 when there is no valid frame. */
export function mp3SampleRate(mp3: Buffer): number {
  for (let i = 0; i + 3 < mp3.length; i++) {
    if (mp3[i] !== 0xff || (mp3[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (mp3[i + 1] >> 3) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
    const index = (mp3[i + 2] >> 2) & 3;
    const table = version === 3 ? [44100, 48000, 32000] : version === 2 ? [22050, 24000, 16000] : version === 0 ? [11025, 12000, 8000] : null;
    return table && index < 3 ? table[index] : 0;
  }
  return 0;
}

/**
 * Small MP3 for phones: mono, about 5 KB a second of speech at 24 kHz. The encoder (lamejs) silently writes broken,
 * almost silent audio for 24 kHz at 32 kbit/s (it labels it 22.05 kHz), so 24 kHz uses 40 kbit/s, and every result
 * is checked: audio whose header doesn't match its sample rate is refused rather than kept.
 */
export function encodeMp3(pcm: Pcm, kbps = pcm.sampleRate > 22050 ? 40 : 32): Buffer {
  const enc = new Mp3Encoder(1, pcm.sampleRate, kbps);
  const parts: Uint8Array[] = [];
  const block = 1152 * 20;
  for (let i = 0; i < pcm.samples.length; i += block) {
    const out = enc.encodeBuffer(pcm.samples.subarray(i, i + block));
    if (out.length) parts.push(out);
  }
  const end = enc.flush();
  if (end.length) parts.push(end);
  const mp3 = Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.length)));
  const written = mp3SampleRate(mp3);
  if (written !== pcm.sampleRate) throw new TtsError(500, `MP3 encoding failed (${written} Hz instead of ${pcm.sampleRate} Hz)`);
  return mp3;
}

/**
 * Cuts speech of several board steps into one piece per step. Each cut goes in the middle of the pause nearest to
 * where the step should end (judged by its share of the words), so the pieces line up with the steps.
 * `weights` is each step's length in characters.
 */
export function splitAtPauses(pcm: Pcm, weights: number[]): Int16Array[] {
  const { samples, sampleRate } = pcm;
  if (weights.length <= 1) return [samples];
  const frame = Math.max(1, Math.round(sampleRate / 100)); // 10 ms
  const frames = Math.floor(samples.length / frame);
  const energy = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let i = f * frame; i < (f + 1) * frame; i++) sum += samples[i] * samples[i];
    energy[f] = Math.sqrt(sum / frame);
  }
  const sorted = Array.from(energy).sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
  const quiet = Math.max(150, loud * 0.06);
  // Pauses: runs of at least 120 ms below the quiet level.
  const pauses: { start: number; end: number }[] = [];
  for (let f = 0; f < frames; ) {
    if (energy[f] >= quiet) {
      f++;
      continue;
    }
    const start = f;
    while (f < frames && energy[f] < quiet) f++;
    if (f - start >= 12) pauses.push({ start, end: f });
  }
  const total = weights.reduce((a, b) => a + Math.max(1, b), 0);
  const cuts: number[] = [];
  let acc = 0;
  let prev = 0;
  for (let k = 0; k < weights.length - 1; k++) {
    acc += Math.max(1, weights[k]);
    const expected = (acc / total) * frames;
    const seg = (Math.max(1, weights[k]) / total) * frames;
    const window = Math.max(250, seg * 0.45);
    let best: { at: number; score: number } | null = null;
    for (const p of pauses) {
      const mid = (p.start + p.end) / 2;
      if (mid <= prev + 20 || Math.abs(mid - expected) > window) continue;
      // Near the expected point, and longer pauses (between paragraphs) count for more.
      const score = Math.abs(mid - expected) - Math.min(p.end - p.start, 80) * 2;
      if (!best || score < best.score) best = { at: mid, score };
    }
    const at = Math.round(best ? best.at : Math.max(prev + 20, expected));
    cuts.push(at);
    prev = at;
  }
  const out: Int16Array[] = [];
  let from = 0;
  for (const c of [...cuts, frames]) {
    const to = c === frames ? samples.length : Math.min(samples.length, c * frame);
    out.push(samples.slice(from, Math.max(from, to)));
    from = Math.max(from, to);
  }
  return out;
}

/* ------------------------------------------------------------------ Gemini */

/** Wraps raw 16-bit little-endian PCM in a WAV header, for providers that send headerless audio. */
export function pcmToWav(pcm: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Finds the audio in an Interactions API reply: steps[type=model_output].content[type=audio].data (base64). */
export function audioFromInteraction(body: unknown): { data: string; mime: string } | null {
  const steps = (body as { steps?: unknown[] })?.steps;
  if (!Array.isArray(steps)) return null;
  let found: { data: string; mime: string } | null = null;
  for (const step of steps as { type?: string; content?: unknown[] }[]) {
    if (step?.type && step.type !== "model_output") continue;
    for (const c of (step?.content ?? []) as { type?: string; data?: unknown; mime_type?: unknown; mimeType?: unknown }[]) {
      if (c?.type === "audio" && typeof c.data === "string" && c.data) {
        found = { data: c.data, mime: String(c.mime_type ?? c.mimeType ?? "audio/wav") };
      }
    }
  }
  return found;
}

function geminiProvider(env: Env): TtsProvider | null {
  const key = env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  const model = env.GEMINI_TTS_MODEL?.trim() || GEMINI_TTS_DEFAULT_MODEL;
  const wanted = env.GEMINI_TTS_VOICE?.trim() || GEMINI_TTS_DEFAULT_VOICE;
  // Prebuilt names are matched without case; a designed voice id ("voice_...") is passed through as is.
  const voice = GEMINI_TTS_VOICES.find((v) => v.toLowerCase() === wanted.toLowerCase()) ?? (/^voice(key)?_[\w-]+$/.test(wanted) ? wanted : GEMINI_TTS_DEFAULT_VOICE);
  const base = (env.GEMINI_TTS_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");
  return {
    id: "gemini",
    voiceKey: `gemini:${model}:${voice}:${FORMAT}:${STYLE_VERSION}`,
    async synthesize(text, signal) {
      const res = await fetch(`${base}/interactions`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          model,
          input: [{ type: "user_input", content: [{ type: "text", text, annotations: [{ type: "speech_metadata", style: TEACHER_STYLE }] }] }],
          response_format: { type: "audio" },
          generation_config: { speech_config: [{ voice }] },
        }),
        signal,
      });
      if (res.status === 429) {
        const info = await rateLimitInfo(res);
        throw new TtsError(429, "Gemini TTS: too many requests", info.retryAfterMs, info.daily);
      }
      if (!res.ok) {
        await res.text().catch(() => "");
        throw new TtsError(res.status, `Gemini TTS answered ${res.status}`);
      }
      const audio = audioFromInteraction(await res.json());
      if (!audio) throw new TtsError(502, "Gemini TTS sent no audio");
      // Unary replies are WAV (24 kHz); streamed or raw replies (audio/l16) are headerless PCM.
      const rate = Number(/rate=(\d+)/i.exec(audio.mime)?.[1]) || 24000;
      const pcm = pcmFromBytes(Buffer.from(audio.data, "base64"), rate);
      if (!pcm.samples.length) throw new TtsError(502, "Gemini TTS sent no audio");
      return pcm;
    },
  };
}

/* ------------------------------------------------------------------ ElevenLabs */

function elevenLabsProvider(env: Env): TtsProvider | null {
  const key = env.ELEVENLABS_API_KEY?.trim();
  const voice = env.ELEVENLABS_VOICE_ID?.trim();
  if (!key || !voice || !/^[\w-]{6,64}$/.test(voice)) return null;
  const model = env.ELEVENLABS_MODEL?.trim() || ELEVENLABS_DEFAULT_MODEL;
  const base = (env.ELEVENLABS_BASE_URL?.trim() || "https://api.elevenlabs.io/v1").replace(/\/$/, "");
  return {
    id: "elevenlabs",
    voiceKey: `elevenlabs:${model}:${voice}:${FORMAT}`,
    async synthesize(text, signal) {
      // Raw 24 kHz PCM, so the server can cut it per board step and encode it like Gemini's.
      const res = await fetch(`${base}/text-to-speech/${encodeURIComponent(voice)}?output_format=pcm_24000`, {
        method: "POST",
        headers: { "content-type": "application/json", "xi-api-key": key },
        body: JSON.stringify({ text, model_id: model }),
        signal,
      });
      if (res.status === 429) throw new TtsError(429, "ElevenLabs: too many requests", (await rateLimitInfo(res)).retryAfterMs);
      if (!res.ok) {
        await res.text().catch(() => "");
        throw new TtsError(res.status, `ElevenLabs answered ${res.status}`);
      }
      return pcmFromBytes(Buffer.from(await res.arrayBuffer()), 24000);
    },
  };
}

/* ------------------------------------------------------------------ choosing and signing */

/** The server voice to use, or null when the app should use the device's own voice. */
export function ttsProvider(env: Env = process.env): TtsProvider | null {
  const choice = (env.TTS_PROVIDER ?? "").trim().toLowerCase();
  if (choice === "browser" || choice === "off" || choice === "none") return null;
  if (choice === "elevenlabs") return elevenLabsProvider(env);
  if (choice === "gemini") return geminiProvider(env);
  return geminiProvider(env) ?? elevenLabsProvider(env);
}

/**
 * Speech text as it will be spoken: spaces tidied and personal details (emails, phones, ID and card numbers) cut,
 * since the text goes to an outside voice provider. Empty when too long for the server voice. Every text a provider
 * is asked to speak, every stored audio key and every signed address comes from this, so the cache works on the
 * cut text and a detail never reaches the provider or an address.
 */
export function cleanSpeechText(text: string): string {
  const t = redactPersonal(String(text ?? "").replace(/\s+/g, " ").trim());
  return t.length > TTS_MAX_CHARS ? "" : t;
}

/** The storage key of one step's audio for one voice. */
export function speechKey(voiceKey: string, text: string): string {
  return createHash("sha256").update(`${voiceKey}\n${cleanSpeechText(text)}`).digest("base64url");
}

/**
 * A signed address for one board step's audio. The signature covers the voice and the text, so the address can be
 * cached by the browser and the CDN and shared by every student of a lesson, but nobody can make the server
 * speak text it didn't sign.
 */
export function speechPath(voiceKey: string, text: string): string {
  const t = cleanSpeechText(text);
  const sig = signValue(`tts\n${voiceKey}\n${t}`);
  return `/api/tts/audio?v=${encodeURIComponent(voiceKey)}&t=${encodeURIComponent(t)}&s=${sig}`;
}

export function speechSignatureOk(voiceKey: string, text: string, sig: string): boolean {
  return checkSignature(`tts\n${voiceKey}\n${cleanSpeechText(text)}`, sig);
}
