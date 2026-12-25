import { clientIp, rateLimit } from "@/lib/ratelimit";
import { HttpError } from "@/lib/http";
import { cleanSpeechText, speechSignatureOk, ttsProvider, TtsError } from "@/lib/ai/tts";

export const maxDuration = 60;

const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { "cache-control": "no-store" } });

/**
 * One sentence of the tutor's voice. The address is signed by /api/tts/sign, so it needs no sign-in and can be
 * cached by the browser and the CDN for a year: every student of a lesson shares the same audio, and the AI
 * provider is only asked once per sentence and voice.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const v = url.searchParams.get("v") ?? "";
  const text = cleanSpeechText(url.searchParams.get("t") ?? "");
  const sig = url.searchParams.get("s") ?? "";
  if (!text || !sig || !speechSignatureOk(v, text, sig)) return fail(403, "This audio link isn't valid.");
  const provider = ttsProvider();
  // The voice was changed since the link was made: the page asks for new links (or uses the device voice).
  if (!provider || provider.voiceKey !== v) return fail(410, "The voice has changed.");
  try {
    await rateLimit(`tts-audio:${clientIp(req)}`, 400, 10 * 60_000);
  } catch (err) {
    if (err instanceof HttpError) return fail(429, err.message);
    throw err;
  }
  try {
    const started = Date.now();
    const speech = await provider.synthesize(text, AbortSignal.timeout(25_000));
    // Timing and sizes only; never the text or the key. Each line is a cache miss (hits never reach the server).
    console.info(JSON.stringify({ tts: "ok", provider: provider.id, ms: Date.now() - started, chars: text.length, bytes: speech.audio.length }));
    return new Response(new Uint8Array(speech.audio), {
      headers: {
        "content-type": speech.mime,
        "content-length": String(speech.audio.length),
        "cache-control": "public, max-age=31536000, s-maxage=31536000, immutable",
      },
    });
  } catch (err) {
    // Status only: never the key, the request or the provider's raw reply.
    const status = err instanceof TtsError ? err.status : 0;
    console.error(`tts failed (${provider.id}, status ${status || (err instanceof Error ? err.name : "error")})`);
    return fail(503, "The voice isn't available right now.");
  }
}
