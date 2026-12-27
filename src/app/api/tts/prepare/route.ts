import { z } from "zod";
import { db } from "@/lib/db";
import { aiAllowed, requireUser } from "@/lib/auth";
import { forbidden, HttpError, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { cleanSpeechText, speechPath, ttsProvider } from "@/lib/ai/tts";
import { prepareSpeech } from "@/lib/ai/tts-store";

export const maxDuration = 60;

/** The whiteboard asks for the next 3 steps at a time; a few more leaves room without letting one call ask for many. */
export const TTS_PREPARE_MAX_TEXTS = 4;
/** Requests per user per 10 minutes. */
export const TTS_PREPARE_REQUESTS = 30;
export const TTS_PREPARE_WINDOW_MS = 10 * 60_000;
/** Characters of speech one user may ask to have prepared per day. */
export const TTS_PREPARE_DAILY_CHARS = 150_000;
const DAY_MS = 24 * 3600_000;

const body = z.object({ texts: z.array(z.string().max(4000)).min(1).max(TTS_PREPARE_MAX_TEXTS) });

/** Adds this request's characters to the user's daily budget; throws 429 once the budget is used up. */
async function chargeDailyChars(userId: string, chars: number): Promise<void> {
  if (chars <= 0) return;
  const now = Date.now();
  const key = "app:tts-chars:" + userId;
  const [row] = await db()<{ count: number; lastRequest: string }[]>`
    insert into rate_limits (key, count, last_request) values (${key}, ${chars}, ${now})
    on conflict (key) do update set
      count = case when rate_limits.last_request < ${now - DAY_MS} then ${chars} else rate_limits.count + ${chars} end,
      last_request = case when rate_limits.last_request < ${now - DAY_MS} then ${now} else rate_limits.last_request end
    returning count, last_request`;
  if (row.count > TTS_PREPARE_DAILY_CHARS) {
    const secs = Math.max(1, Math.ceil((Number(row.lastRequest) + DAY_MS - now) / 1000));
    throw new HttpError(429, "Today's voice limit is reached. Try again in " + Math.ceil(secs / 3600) + " hours.", "rate_limited");
  }
}

/**
 * The voice for the next few board steps. Signed-in users only, and only when AI is allowed for them (under-16
 * students wait for a recorded guardian consent). Makes any missing audio (several steps in one provider request),
 * then returns a signed, cacheable address per step and whether it is ready.
 * { enabled: false } means no server voice is set up, so the browser uses the device's own voice;
 * pauseMs means the provider asked us to wait, so the browser uses the device voice until then.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  if (!aiAllowed(user)) throw forbidden("Your school needs a parent or guardian's consent before you can use the AI voice.");
  const input = body.parse(await readJson(req));
  const provider = ttsProvider();
  if (!provider) return Response.json({ enabled: false });
  await rateLimit("tts-prepare:" + user.id, TTS_PREPARE_REQUESTS, TTS_PREPARE_WINDOW_MS);
  const cleaned = [...new Set(input.texts.map(cleanSpeechText).filter(Boolean))];
  await chargeDailyChars(user.id, cleaned.reduce((n, t) => n + t.length, 0));
  const { ready, pauseMs } = await prepareSpeech(provider, input.texts);
  const urls = input.texts.map((t) => (cleanSpeechText(t) ? speechPath(provider.voiceKey, t) : null));
  return Response.json({ enabled: true, provider: provider.id, urls, ready, pauseMs }, { headers: { "cache-control": "no-store" } });
});
