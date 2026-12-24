import { db } from "@/lib/db";
import { route } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { checkCode } from "@/lib/tenancy";

/** What a code joins, so the sign-up form can say "You're joining …" before the account exists. Rate-limited. */
export const GET = route(async (req, ctx: RouteContext<"/api/codes/[code]">) => {
  await rateLimit(`codecheck:${clientIp(req)}`, 30, 10 * 60_000);
  const { code } = await ctx.params;
  const row = await checkCode(db(), decodeURIComponent(code));
  const [course] = row.courseId ? await db()<{ name: string }[]>`select name from spaces where id = ${row.courseId}` : [];
  return Response.json({
    institutionName: row.institutionName,
    institutionKind: row.institutionKind,
    purpose: row.purpose,
    courseName: course?.name ?? null,
    needsBirthYear: row.institutionKind === "school",
  });
});
