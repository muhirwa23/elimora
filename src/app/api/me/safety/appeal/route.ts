import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { spaceAccess } from "@/lib/access";
import { badRequest, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { ensureSafetySchema } from "@/lib/schema-0025";
import { alertRecipients, sendNotice } from "@/lib/safety/people";

const body = z.object({ spaceId: z.string().uuid(), text: z.string().trim().min(3).max(1000) });

/** A paused student asks, once per pause and in their own words, for the tutor back. The staff are told in the app. */
export const POST = route(async (req) => {
  const user = await requireUser();
  const input = body.parse(await readJson(req));
  await rateLimit(`safety-appeal:${user.id}`, 5, 60 * 60_000);
  const { space } = await spaceAccess(user, input.spaceId);
  if (!space.institutionId) throw badRequest("Nothing is paused here.");
  await ensureSafetySchema();
  const [row] = await db()`update tutor_pauses set appeal_text = ${input.text}, appeal_at = now()
    where user_id = ${user.id} and institution_id = ${space.institutionId} and appeal_at is null and (until is null or until > now())
    returning flag_id`;
  if (!row) throw badRequest("You've already sent an appeal for this pause, or the tutor isn't paused.");
  const to = await alertRecipients(space.institutionId);
  await sendNotice({
    institutionId: space.institutionId,
    to,
    kind: "safety_appeal",
    title: "A student asked for their tutor back",
    body: "A student whose tutor is paused sent an appeal. Open the Safety page to read it.",
    link: row.flagId ? `/institution/safety?flag=${row.flagId}` : "/institution/safety",
  });
  return Response.json({ ok: true });
});
