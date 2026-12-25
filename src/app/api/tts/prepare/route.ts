import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { cleanSpeechText, speechPath, ttsProvider } from "@/lib/ai/tts";
import { prepareSpeech } from "@/lib/ai/tts-store";

export const maxDuration = 60;

const body = z.object({ texts: z.array(z.string().max(4000)).min(1).max(8) });

/**
 * The voice for the next few board steps. Signed-in users only. Makes any missing audio (several steps in one
 * provider request), then returns a signed, cacheable address per step and whether it is ready.
 * { enabled: false } means no server voice is set up, so the browser uses the device's own voice;
 * pauseMs means the provider asked us to wait, so the browser uses the device voice until then.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  const input = body.parse(await readJson(req));
  const provider = ttsProvider();
  if (!provider) return Response.json({ enabled: false });
  await rateLimit(`tts-prepare:${user.id}`, 120, 10 * 60_000);
  const { ready, pauseMs } = await prepareSpeech(provider, input.texts);
  const urls = input.texts.map((t) => (cleanSpeechText(t) ? speechPath(provider.voiceKey, t) : null));
  return Response.json({ enabled: true, provider: provider.id, urls, ready, pauseMs }, { headers: { "cache-control": "no-store" } });
});
