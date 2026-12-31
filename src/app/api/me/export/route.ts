import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { buildExport, exportFileName } from "@/lib/privacy/rights";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Everything Algojua holds about the signed-in person, as a JSON download. */
export const GET = route(async () => {
  const user = await requireUser();
  await rateLimit(`privacy-export:${user.id}`, 3, 60 * 60 * 1000);
  const now = new Date();
  const data = await buildExport(user, now);
  await audit(user, "privacy.export");
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${exportFileName(now)}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
});
