import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  GEMINI_TTS_DEFAULT_MODEL,
  GEMINI_TTS_DEFAULT_VOICE,
  TTS_MAX_CHARS,
  TtsError,
  audioFromInteraction,
  cleanSpeechText,
  pcmToWav,
  speechPath,
  speechSignatureOk,
  ttsProvider,
} from "@/lib/ai/tts";
import { startPoint } from "@/lib/client/voice";

const KEY = "AIzaTTStestKey_0123456789abcdefghijklm";

describe("choosing the voice", () => {
  it("uses Gemini with the existing key, a clear voice and the light TTS model by default", () => {
    const p = ttsProvider({ GEMINI_API_KEY: KEY })!;
    expect(p.id).toBe("gemini");
    expect(p.voiceKey).toBe(`gemini:${GEMINI_TTS_DEFAULT_MODEL}:${GEMINI_TTS_DEFAULT_VOICE}:1`);
  });

  it("is off without a key, or when set to the device voice", () => {
    expect(ttsProvider({})).toBeNull();
    expect(ttsProvider({ GEMINI_API_KEY: KEY, TTS_PROVIDER: "browser" })).toBeNull();
  });

  it("reads the model and voice settings, and ignores a voice name it doesn't know", () => {
    expect(ttsProvider({ GEMINI_API_KEY: KEY, GEMINI_TTS_MODEL: "gemini-3.8-flash-tts", GEMINI_TTS_VOICE: "charon" })!.voiceKey).toBe("gemini:gemini-3.8-flash-tts:Charon:1");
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

  it("caps the length of one request", () => {
    expect(cleanSpeechText("a ".repeat(500)).length).toBeLessThanOrEqual(TTS_MAX_CHARS);
  });
});

describe("audio handling", () => {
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
        res.writeHead(200, { "content-type": "audio/mpeg" });
        return res.end(Buffer.from("ID3fake-mp3"));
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
  it("asks Gemini for one teacher voice, with the key in a header, and gets WAV back", async () => {
    const p = ttsProvider({ GEMINI_API_KEY: KEY, GEMINI_TTS_BASE_URL: `${base}/v1beta` })!;
    const out = await p.synthesize("Cells make ATP.");
    expect(out.mime).toBe("audio/wav");
    expect(out.audio.subarray(0, 4).toString()).toBe("RIFF");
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
  });

  it("turns raw PCM into WAV", async () => {
    reply = "pcm";
    const out = await ttsProvider({ GEMINI_API_KEY: KEY, GEMINI_TTS_BASE_URL: `${base}/v1beta` })!.synthesize("Hi there.");
    expect(out.audio.subarray(0, 4).toString()).toBe("RIFF");
  });

  it("reports a failure by status only, never with the key", async () => {
    status = 403;
    const err = await ttsProvider({ GEMINI_API_KEY: KEY, GEMINI_TTS_BASE_URL: `${base}/v1beta` })!.synthesize("Hi.").catch((e) => e);
    expect(err).toBeInstanceOf(TtsError);
    expect(err.status).toBe(403);
    expect(String(err.message)).not.toContain(KEY);
  });

  it("asks ElevenLabs for MP3 with its own key header", async () => {
    const p = ttsProvider({ TTS_PROVIDER: "elevenlabs", ELEVENLABS_API_KEY: "xi-key", ELEVENLABS_VOICE_ID: "21m00Tcm4TlvDq8ikWAM", ELEVENLABS_BASE_URL: `${base}/v1` })!;
    const out = await p.synthesize("Hello.");
    expect(out.mime).toBe("audio/mpeg");
    expect(seen[0].path).toMatch(/^\/v1\/text-to-speech\/21m00Tcm4TlvDq8ikWAM/);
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
