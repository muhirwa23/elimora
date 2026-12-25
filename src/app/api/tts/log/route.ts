import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";

const body = z.object({
  path: z.enum(["server", "device", "none"]),
  provider: z.string().max(20).regex(/^[\w-]*$/).optional(),
  why: z.enum(["no-server-voice", "resting", "not-ready", "blocked", "muted"]).optional(),
  deviceVoice: z.string().max(80).optional(),
});

/**
 * Which voice a lesson used in the browser (server voice, the device's own, or none), for the logs, so a silent
 * lesson can be traced. Only these labels are logged: no lesson text, no user details, no keys.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`tts-log:${user.id}`, 30, 10 * 60_000);
  const b = body.parse(await readJson(req));
  const deviceVoice = b.deviceVoice?.replace(/[^\w\s().,-]/g, "").slice(0, 60);
  console.info(JSON.stringify({ voicePath: b.path, provider: b.provider, why: b.why, deviceVoice, ua: /android/i.test(req.headers.get("user-agent") ?? "") ? "android" : /iphone|ipad/i.test(req.headers.get("user-agent") ?? "") ? "ios" : "desktop" }));
  return new Response(null, { status: 204 });
});
