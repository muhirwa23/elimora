import { requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { complete, embed, envProvider, friendlyAiError } from "@/lib/ai/provider";
import { encodeMp3, ttsProvider } from "@/lib/ai/tts";
import { voicePauseMs } from "@/lib/ai/tts-store";

export const maxDuration = 60;

type Check = { ok: boolean; ms?: number; model?: string; detail?: string };

async function timed(fn: () => Promise<Omit<Check, "ms">>): Promise<Check> {
  const started = Date.now();
  try {
    return { ...(await fn()), ms: Date.now() - started };
  } catch (err) {
    return { ok: false, ms: Date.now() - started, detail: friendlyAiError(err) };
  }
}

/**
 * Checks the server's own AI with its live key: a short answer, an embedding and one spoken sentence.
 * For signed-in users, a few times per 10 minutes; it reports times and models, never keys or replies.
 */
export const GET = route(async () => {
  const user = await requireUser();
  await rateLimit(`health-ai:${user.id}`, 5, 10 * 60_000);
  const p = envProvider();
  const meta = { institutionId: null, userId: user.id, purpose: "health" };
  const text: Check = !p
    ? { ok: false, detail: "No server AI model is set (GEMINI_API_KEY)." }
    : await timed(async () => {
        const out = await complete(p, meta, [{ role: "user", content: "Reply with the single word: ready" }], { speed: "fast", maxTokens: 300, deadlineMs: 25_000 });
        return { ok: /ready/i.test(out), model: p.defaultModel, detail: /ready/i.test(out) ? undefined : "The model answered, but not as asked." };
      });
  const embedding: Check = !p?.embeddingModel
    ? { ok: false, detail: "No embedding model; keyword search is used." }
    : await timed(async () => {
        const [v] = (await embed(p, meta, ["health check"])) ?? [];
        return { ok: Array.isArray(v) && v.length > 0, model: p.embeddingModel ?? undefined, detail: v ? `${v.length} dimensions` : undefined };
      });
  const tts = ttsProvider();
  const voice: Check = !tts
    ? { ok: false, detail: "No server voice; the device voice is used." }
    : await timed(async () => {
        const pause = await voicePauseMs();
        if (pause > 0) return { ok: false, model: tts.voiceKey, detail: `The voice provider asked us to wait ${Math.ceil(pause / 1000)} s (too many requests).` };
        const pcm = await tts.synthesize("Hello, I am your Algojua tutor.", AbortSignal.timeout(25_000));
        const mp3 = encodeMp3(pcm);
        const secs = pcm.samples.length / pcm.sampleRate;
        return { ok: secs > 0.3 && mp3.length > 500, model: tts.voiceKey, detail: `${secs.toFixed(1)} s of speech, ${(mp3.length / 1024).toFixed(1)} KB as MP3` };
      });
  const ok = text.ok && voice.ok;
  return Response.json({ ok, text, embedding, voice }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
});
