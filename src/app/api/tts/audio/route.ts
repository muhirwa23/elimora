import { clientIp, rateLimit } from "@/lib/ratelimit";
import { HttpError } from "@/lib/http";
import { cleanSpeechText, speechKey, speechSignatureOk, ttsProvider } from "@/lib/ai/tts";
import { prepareSpeech, storedSpeech } from "@/lib/ai/tts-store";

export const maxDuration = 60;

const fail = (status: number, error: string, extra: Record<string, string> = {}) =>
  Response.json({ error }, { status, headers: { "cache-control": "no-store", ...extra } });

/**
 * One board step of the tutor's voice, as MP3. The address is signed by /api/tts/prepare, so it needs no sign-in
 * and can be cached by the browser and the CDN for a year. The audio is normally made already (by prepare) and kept
 * in the database; if not, it is made here, on its own.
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
    await rateLimit(`tts-audio:${clientIp(req)}`, 600, 10 * 60_000);
  } catch (err) {
    if (err instanceof HttpError) return fail(429, err.message);
    throw err;
  }
  const key = speechKey(v, text);
  let speech = await storedSpeech(key);
  if (!speech) {
    const r = await prepareSpeech(provider, [text]);
    if (r.pauseMs) return fail(429, "The voice is busy. Try again soon.", { "retry-after": String(Math.ceil(r.pauseMs / 1000)) });
    speech = r.ready[0] ? await storedSpeech(key) : null;
  }
  if (!speech) return fail(503, "The voice isn't available right now.");
  return new Response(new Uint8Array(speech.bytes), {
    headers: {
      "content-type": speech.mime,
      "content-length": String(speech.bytes.length),
      "cache-control": "public, max-age=31536000, s-maxage=31536000, immutable",
    },
  });
}
