import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { redeemCode } from "@/lib/tenancy";

const body = z.object({
  code: z.string().trim().min(4).max(20),
  birthYear: z.coerce.number().int().min(1930).max(new Date().getFullYear() - 5).optional(),
});

/** A signed-in learner joins an institution (and possibly a course) with an enrollment code. */
export const POST = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`enroll:${user.id}`, 10, 10 * 60_000);
  const input = body.parse(await readJson(req));
  return Response.json(await redeemCode(user, input.code, input.birthYear ?? null));
});
