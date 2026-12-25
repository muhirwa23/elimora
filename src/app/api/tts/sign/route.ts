import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { cleanSpeechText, speechPath, ttsProvider } from "@/lib/ai/tts";

const body = z.object({ texts: z.array(z.string().max(2000)).min(1).max(60) });

/**
 * Signed audio addresses for the sentences the tutor is about to say. Signed-in users only.
 * { enabled: false } means no server voice is set up, so the browser uses the device's own voice.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  const input = body.parse(await readJson(req));
  const provider = ttsProvider();
  if (!provider) return Response.json({ enabled: false });
  await rateLimit(`tts-sign:${user.id}`, 240, 10 * 60_000);
  const urls = input.texts.map((t) => (cleanSpeechText(t) ? speechPath(provider.voiceKey, t) : null));
  return Response.json({ enabled: true, provider: provider.id, urls }, { headers: { "cache-control": "no-store" } });
});
