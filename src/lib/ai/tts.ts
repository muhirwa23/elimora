/**
 * Server-side text-to-speech for the tutor's voice. Keys stay on the server; the browser only ever gets audio.
 *
 * Providers (pick with TTS_PROVIDER, or the first one that has a key):
 * - gemini: Google Gemini TTS through the Interactions API, with the existing GEMINI_API_KEY.
 *   GEMINI_TTS_MODEL (default gemini-3.8-flash-lite-tts), GEMINI_TTS_VOICE (default Iapetus, "clear").
 * - elevenlabs: ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID, ELEVENLABS_MODEL (default eleven_flash_v2_5).
 *   Commercial use needs a paid ElevenLabs plan.
 * TTS_PROVIDER=browser (or no key) turns server voices off; the app then uses the device's own voice.
 */
import { checkSignature, signValue } from "../crypto";

export const GEMINI_TTS_DEFAULT_MODEL = "gemini-3.8-flash-lite-tts";
/** One of Gemini's prebuilt voices; "Iapetus" is described as clear, which suits students listening in a second language. */
export const GEMINI_TTS_DEFAULT_VOICE = "Iapetus";
export const GEMINI_TTS_VOICES = [
  "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe", "Enceladus", "Iapetus",
  "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar", "Alnilam", "Schedar",
  "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi", "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
] as const;
const TEACHER_STYLE = "a patient, warm teacher speaking clearly at a steady pace to secondary school and university students";
export const ELEVENLABS_DEFAULT_MODEL = "eleven_flash_v2_5";
/** The longest piece of text one request may speak (lessons are sent a sentence at a time). */
export const TTS_MAX_CHARS = 400;

export interface Speech {
  audio: Buffer;
  mime: string;
}

export interface TtsProvider {
  id: "gemini" | "elevenlabs";
  /** Changes whenever the voice would sound different, so cached audio is never reused for another voice. */
  voiceKey: string;
  synthesize(text: string, signal?: AbortSignal): Promise<Speech>;
}

type Env = Record<string, string | undefined>;

export class TtsError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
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
    voiceKey: `gemini:${model}:${voice}:1`,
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
      if (!res.ok) throw new TtsError(res.status, `Gemini TTS answered ${res.status}`);
      const audio = audioFromInteraction(await res.json());
      if (!audio) throw new TtsError(502, "Gemini TTS sent no audio");
      const bytes = Buffer.from(audio.data, "base64");
      // Unary replies are WAV; raw PCM (audio/l16) is wrapped so every browser can play it.
      if (/l16|pcm/i.test(audio.mime) || bytes.subarray(0, 4).toString() !== "RIFF") {
        const rate = Number(/rate=(\d+)/i.exec(audio.mime)?.[1]) || 24000;
        return { audio: pcmToWav(bytes, rate), mime: "audio/wav" };
      }
      return { audio: bytes, mime: "audio/wav" };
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
    voiceKey: `elevenlabs:${model}:${voice}:1`,
    async synthesize(text, signal) {
      const res = await fetch(`${base}/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_64`, {
        method: "POST",
        headers: { "content-type": "application/json", "xi-api-key": key, accept: "audio/mpeg" },
        body: JSON.stringify({ text, model_id: model }),
        signal,
      });
      if (!res.ok) throw new TtsError(res.status, `ElevenLabs answered ${res.status}`);
      return { audio: Buffer.from(await res.arrayBuffer()), mime: "audio/mpeg" };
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

/** Speech text as it will be spoken: spaces tidied, length capped. */
export function cleanSpeechText(text: string): string {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, TTS_MAX_CHARS);
}

/**
 * A signed address for one sentence's audio. The signature covers the voice and the text, so the address can be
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
