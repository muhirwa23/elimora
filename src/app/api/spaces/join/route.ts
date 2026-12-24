import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { redeemCode } from "@/lib/tenancy";

const body = z.object({
  code: z.string().trim().min(4).max(20),
  birthYear: z.coerce.number().int().min(1930).max(new Date().getFullYear() - 5).optional(),
});

/** Join a course (or an institution) with an enrollment code. Returns the course to open, if the code names one. */
export const POST = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`enroll:${user.id}`, 10, 10 * 60_000);
  const input = body.parse(await readJson(req));
  const res = await redeemCode(user, input.code, input.birthYear ?? null);
  return Response.json({ id: res.courseId, institutionId: res.institutionId, institutionName: res.institutionName });
});
