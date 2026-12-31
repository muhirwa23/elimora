import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// prepareSpeech keeps audio in Postgres; these unit tests use a stand-in that stores nothing and finds nothing.
vi.mock("@/lib/db", () => ({ db: () => () => Promise.resolve([]) }));
import {
  TEACHER_STYLE,
  GEMINI_TTS_DEFAULT_MODEL,
  GEMINI_TTS_DEFAULT_VOICE,
  TTS_MAX_CHARS,
  TtsError,
  audioFromInteraction,
  cleanSpeechText,
  encodeMp3,
  mp3SampleRate,
  pcmFromBytes,
  pcmToWav,
  rateLimitInfo,
  splitAtPauses,
  speechPath,
  speechSignatureOk,
  ttsProvider,
} from "@/lib/ai/tts";
import { startPoint } from "@/lib/client/voice";
import { groupSteps, prepareSpeech } from "@/lib/ai/tts-store";
import type { TtsProvider } from "@/lib/ai/tts";

const KEY = "AIzaTTStestKey_0123456789abcdefghijklm";

function ffmpegAvailable(): boolean {
  return spawnSync("ffmpeg", ["-version"]).status === 0;
}

describe("choosing the voice", () => {
  it("uses Gemini with the existing key, a clear voice and the light TTS model by default", () => {
    const p = ttsProvider({ GEMINI_API_KEY: KEY })!;
    expect(p.id).toBe("gemini");
    expect(p.voiceKey).toBe(`gemini:${GEMINI_TTS_DEFAULT_MODEL}:${GEMINI_TTS_DEFAULT_VOICE}:mp3-2:t2`);
  });

  it("is off without a key, or when set to the device voice", () => {
    expect(ttsProvider({})).toBeNull();
    expect(ttsProvider({ GEMINI_API_KEY: KEY, TTS_PROVIDER: "browser" })).toBeNull();
  });

  it("reads the model and voice settings, and ignores a voice name it doesn't know", () => {
    expect(ttsProvider({ GEMINI_API_KEY: KEY, GEMINI_TTS_MODEL: "gemini-3.8-flash-tts", GEMINI_TTS_VOICE: "charon" })!.voiceKey).toBe("gemini:gemini-3.8-flash-tts:Charon:mp3-2:t2");
    expect(ttsProvider({ GEMINI_API_KEY: KEY, GEMINI_TTS_VOICE: "Robot<script>" })!.voiceKey).toContain(`:${GEMINI_TTS_DEFAULT_VOICE}:`);
  });

  it("can use ElevenLabs instead, once it has a key and a voice", () => {
    expect(ttsProvider({ TTS_PROVIDER: "elevenlabs", ELEVENLABS_API_KEY: "xi-key" })).toBeNull();
    const p = ttsProvider({ TTS_PROVIDER: "elevenlabs", ELEVENLABS_API_KEY: "xi-key", ELEVENLABS_VOICE_ID: "21m00Tcm4TlvDq8ikWAM" })!;
    expect(p.id).toBe("elevenlabs");
    // Gemini stays the default when both are set and nothing is chosen.
    expect(ttsProvider({ GEMINI_API_KEY: KEY, ELEVENLABS_API_KEY: "xi-key", ELEVENLABS_VOICE_ID: "21m00Tcm4TlvDq8ikWAM" })!.id).toBe("gemini");
  });
});

describe("signed audio addresses", () => {
  it("only the signed text and voice pass", () => {
    const path = speechPath("gemini:m:Iapetus:1", "Cells  make ATP.");
    const u = new URL(path, "http://x");
    expect(u.searchParams.get("t")).toBe("Cells make ATP.");
    const s = u.searchParams.get("s")!;
    expect(speechSignatureOk("gemini:m:Iapetus:1", "Cells make ATP.", s)).toBe(true);
    expect(speechSignatureOk("gemini:m:Iapetus:1", "Cells make money.", s)).toBe(false);
    expect(speechSignatureOk("gemini:m:Kore:1", "Cells make ATP.", s)).toBe(false);
    expect(speechSignatureOk("gemini:m:Iapetus:1", "Cells make ATP.", s.slice(1))).toBe(false);
    expect(path).not.toContain(KEY);
  });

  it("cuts emails and phone numbers out of lesson text before it is spoken, signed or cached", async () => {
    const step = "Email uwase@gmail.com or call 0788 123 456 about ATP.";
    expect(cleanSpeechText(step)).toBe("Email [email] or call [phone] about ATP.");
    const path = speechPath("gemini:m:Iapetus:1", step);
    expect(decodeURIComponent(path)).not.toMatch(/uwase|gmail|0788/);
    // The cut text is what the address signs, so the audio route finds the same stored audio.
    const u = new URL(path, "http://x");
    expect(speechSignatureOk("gemini:m:Iapetus:1", u.searchParams.get("t")!, u.searchParams.get("s")!)).toBe(true);

    const sent: string[] = [];
    const tone = new Int16Array(12000).map((_, i) => Math.round(8000 * Math.sin(i / 8)));
    const provider: TtsProvider = {
      id: "gemini",
      voiceKey: "gemini:test:Iapetus:1",
      async synthesize(text) {
        sent.push(text);
        return { samples: tone, sampleRate: 24000 };
      },
    };
    const result = await prepareSpeech(provider, [step, "Cells make ATP."], { NODE_ENV: "test" });
    expect(result.ready).toEqual([true, true]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Email [email] or call [phone] about ATP.");
    expect(sent[0]).not.toMatch(/uwase|gmail|@|0788/);
  });

  it("leaves a step too long for the server voice to the device voice", () => {
    expect(cleanSpeechText("a ".repeat(TTS_MAX_CHARS))).toBe("");
    expect(cleanSpeechText(" Cells  make\nATP. ")).toBe("Cells make ATP.");
  });

  it("puts several board steps in one request, kept short", () => {
    const steps = ["a".repeat(400), "b".repeat(400), "c".repeat(400), "d".repeat(50)];
    expect(groupSteps(steps).map((g) => g.length)).toEqual([2, 2]);
    expect(groupSteps(["one", "two", "three"])).toEqual([["one", "two", "three"]]);
  });
});

/** Speech-like test audio: a tone for each step, with pauses between words and a longer pause between steps. */
function fakeSpeech(stepWords: number[], sampleRate = 24000) {
  const parts: number[] = [];
  const tone = (secs: number) => { for (let i = 0; i < secs * sampleRate; i++) parts.push(Math.round(Math.sin(i / 6) * 9000)); };
  const quiet = (secs: number) => { for (let i = 0; i < secs * sampleRate; i++) parts.push(0); };
  const ends: number[] = [];
  stepWords.forEach((n, k) => {
    for (let w = 0; w < n; w++) {
      tone(0.28);
      quiet(0.07); // short gaps between words (too short to cut at)
    }
    ends.push(parts.length);
    if (k < stepWords.length - 1) quiet(0.55);
  });
  return { pcm: { samples: Int16Array.from(parts), sampleRate }, ends };
}

// Decodes the MP3 again (with ffmpeg, where installed) and checks it sounds like what went in: same length, same
// loudness. Checking the file format alone missed audio that was almost silent.
describe.skipIf(!ffmpegAvailable())("the MP3 really sounds", () => {
  it("keeps the length and the loudness of the speech", () => {
    const rate = 24000;
    const samples = new Int16Array(rate * 2);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 16000);
    const file = path.join(os.tmpdir(), `tts-${process.pid}.mp3`);
    fs.writeFileSync(file, encodeMp3({ samples, sampleRate: rate }));
    const info = spawnSync("ffmpeg", ["-hide_banner", "-i", file, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" }).stderr;
    fs.unlinkSync(file);
    const mean = Number(/mean_volume: (-?[\d.]+) dB/.exec(info)?.[1]);
    const dur = /Duration: 00:00:(\d+\.\d+)/.exec(info)?.[1];
    expect(mean).toBeGreaterThan(-13); // a sine at half scale is about -9 dB; the broken file was -44 dB
    expect(Number(dur)).toBeGreaterThan(1.9);
    expect(Number(dur)).toBeLessThan(2.2);
  });
});

describe("cutting one request into board steps", () => {
  it("cuts at the pauses between steps, even when the words' share is a bit off", () => {
    const { pcm, ends } = fakeSpeech([6, 14, 9]);
    // Character counts that don't match the audio exactly, as with real speech.
    const pieces = splitAtPauses(pcm, [60, 120, 95]);
    expect(pieces).toHaveLength(3);
    expect(pieces.reduce((a, p) => a + p.length, 0)).toBe(pcm.samples.length);
    let at = 0;
    for (let k = 0; k < 2; k++) {
      at += pieces[k].length;
      // Each cut falls inside the 0.55 s pause after the step's last word.
      expect(at).toBeGreaterThan(ends[k]);
      expect(at).toBeLessThan(ends[k] + 0.55 * 24000);
    }
  });

  it("keeps a single step whole", () => {
    const { pcm } = fakeSpeech([4]);
    expect(splitAtPauses(pcm, [40])).toEqual([pcm.samples]);
  });
});

describe("audio handling", () => {
  it("encodes small MP3 at the speech's own sample rate: about 5 KB a second", () => {
    const { pcm } = fakeSpeech([10]); // 3.5 s
    const mp3 = encodeMp3(pcm);
    const secs = pcm.samples.length / pcm.sampleRate;
    expect(mp3.length / secs).toBeLessThan(6000);
    expect(mp3.length / secs).toBeGreaterThan(3000);
    // 24 kHz at 32 kbit/s came out labelled 22.05 kHz and almost silent; the header must match the speech.
    expect(mp3SampleRate(mp3)).toBe(24000);
    expect(mp3SampleRate(encodeMp3({ samples: pcm.samples, sampleRate: 16000 }))).toBe(16000);
    // MPEG audio frames start with 11 set bits.
    expect(mp3[0]).toBe(0xff);
    expect(mp3[1] & 0xe0).toBe(0xe0);
  });

  it("reads WAV and raw PCM", () => {
    const raw = Buffer.alloc(960);
    raw.writeInt16LE(1234, 0);
    const a = pcmFromBytes(pcmToWav(raw, 16000));
    expect(a.sampleRate).toBe(16000);
    expect(a.samples.length).toBe(480);
    expect(a.samples[0]).toBe(1234);
    expect(pcmFromBytes(raw, 24000).samples.length).toBe(480);
  });

  it("reads how long Google asks us to wait, and whether the daily quota is used up", async () => {
    const res = new Response(
      JSON.stringify({ error: { code: 429, details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }, { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "37s" }] } }),
      { status: 429 },
    );
    expect(await rateLimitInfo(res)).toEqual({ retryAfterMs: 37000, daily: true });
    expect(await rateLimitInfo(new Response("busy", { status: 429, headers: { "retry-after": "12" } }))).toEqual({ retryAfterMs: 12000, daily: false });
  });

  it("finds the audio in an Interactions reply", () => {
    const body = { steps: [{ type: "user_input", content: [{ type: "text", text: "hi" }] }, { type: "model_output", content: [{ type: "audio", mime_type: "audio/wav", data: "QUJD" }] }] };
    expect(audioFromInteraction(body)).toEqual({ data: "QUJD", mime: "audio/wav" });
    expect(audioFromInteraction({ steps: [] })).toBeNull();
    expect(audioFromInteraction(null)).toBeNull();
  });

  it("wraps raw PCM in a playable WAV header", () => {
    const wav = pcmToWav(Buffer.alloc(4800), 24000);
    expect(wav.subarray(0, 4).toString()).toBe("RIFF");
    expect(wav.subarray(8, 12).toString()).toBe("WAVE");
    expect(wav.readUInt32LE(24)).toBe(24000);
    expect(wav.readUInt32LE(40)).toBe(4800);
  });
});

// A stand-in for Google's and ElevenLabs' speech endpoints.
let server: http.Server;
let base = "";
let seen: { path: string; headers: http.IncomingHttpHeaders; body: Record<string, unknown> }[] = [];
let status = 200;
let reply: "wav" | "pcm" = "wav";
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      seen.push({ path: req.url ?? "", headers: req.headers, body: raw ? JSON.parse(raw) : {} });
      if (status !== 200) {
        res.writeHead(status, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { message: `API key ${KEY} rejected` } }));
      }
      if (req.url?.startsWith("/v1/text-to-speech/")) {
        res.writeHead(200, { "content-type": "audio/pcm" });
        return res.end(Buffer.alloc(480));
      }
      const pcm = Buffer.alloc(480);
      const data = (reply === "wav" ? pcmToWav(pcm) : pcm).toString("base64");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "audio", mime_type: reply === "wav" ? "audio/wav" : "audio/l16;rate=24000", data }] }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  seen = [];
  status = 200;
  reply = "wav";
});

describe("calling the voice providers", () => {
  it("asks Gemini for one teacher voice, with the key in a header, and reads the speech", async () => {
    const p = ttsProvider({ GEMINI_API_KEY: KEY, GEMINI_TTS_BASE_URL: `${base}/v1beta` })!;
    const out = await p.synthesize("Cells make ATP.");
    expect(out.sampleRate).toBe(24000);
    expect(out.samples.length).toBe(240);
    expect(seen[0].path).toBe("/v1beta/interactions");
    expect(seen[0].headers["x-goog-api-key"]).toBe(KEY);
    expect(seen[0].body).toMatchObject({
      model: GEMINI_TTS_DEFAULT_MODEL,
      response_format: { type: "audio" },
      generation_config: { speech_config: [{ voice: GEMINI_TTS_DEFAULT_VOICE }] },
    });
    const input = seen[0].body.input as { content: { text: string; annotations: { type: string; style: string }[] }[] }[];
    expect(input[0].content[0].text).toBe("Cells make ATP.");
    expect(input[0].content[0].annotations[0].type).toBe("speech_metadata");
    // The tutor is asked to sound like a teacher talking in person, not someone reading.
    expect(input[0].content[0].annotations[0].style).toBe(TEACHER_STYLE);
    expect(TEACHER_STYLE).toMatch(/conversational/i);
  });

  it("reads raw PCM too", async () => {
    reply = "pcm";
    const out = await ttsProvider({ GEMINI_API_KEY: KEY, GEMINI_TTS_BASE_URL: `${base}/v1beta` })!.synthesize("Hi there.");
    expect(out.samples.length).toBe(240);
  });

  it("passes on how long Google asks us to wait", async () => {
    status = 429;
    const err = await ttsProvider({ GEMINI_API_KEY: KEY, GEMINI_TTS_BASE_URL: `${base}/v1beta` })!.synthesize("Hi.").catch((e) => e);
    expect(err).toMatchObject({ status: 429 });
    expect(String(err.message)).not.toContain(KEY);
  });

  it("reports a failure by status only, never with the key", async () => {
    status = 403;
    const err = await ttsProvider({ GEMINI_API_KEY: KEY, GEMINI_TTS_BASE_URL: `${base}/v1beta` })!.synthesize("Hi.").catch((e) => e);
    expect(err).toBeInstanceOf(TtsError);
    expect(err.status).toBe(403);
    expect(String(err.message)).not.toContain(KEY);
  });

  it("asks ElevenLabs for raw speech with its own key header", async () => {
    const p = ttsProvider({ TTS_PROVIDER: "elevenlabs", ELEVENLABS_API_KEY: "xi-key", ELEVENLABS_VOICE_ID: "21m00Tcm4TlvDq8ikWAM", ELEVENLABS_BASE_URL: `${base}/v1` })!;
    const out = await p.synthesize("Hello.");
    expect(out.sampleRate).toBe(24000);
    expect(seen[0].path).toMatch(/^\/v1\/text-to-speech\/21m00Tcm4TlvDq8ikWAM\?output_format=pcm_24000/);
    expect(seen[0].headers["xi-api-key"]).toBe("xi-key");
    expect(seen[0].body).toMatchObject({ text: "Hello.", model_id: "eleven_flash_v2_5" });
  });
});

describe("resuming a sentence", () => {
  const full = "Cells need energy. Mitochondria release it from glucose. That is respiration.";
  it("restarts a cut-off sentence from its beginning", () => {
    const from = full.indexOf("release");
    const r = startPoint(full.slice(from), { full, from });
    expect(r.text.startsWith("Mitochondria release")).toBe(true);
    expect(r.shift).toBe(full.indexOf("Mitochondria") - from);
  });
  it("leaves a fresh start, or one at a sentence start, as it is", () => {
    expect(startPoint(full, { full, from: 0 })).toEqual({ text: full, shift: 0 });
    const at = full.indexOf("That");
    expect(startPoint(full.slice(at), { full, from: at })).toEqual({ text: full.slice(at), shift: 0 });
  });
});
