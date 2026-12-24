import { z } from "zod";
import { db } from "@/lib/db";
import { requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, readJson, route } from "@/lib/http";
import { notifyPlatformAdmins } from "@/lib/licensing";
import { rateLimit } from "@/lib/ratelimit";

const body = z.object({ seats: z.number().int().min(1).max(100000), message: z.string().trim().max(1000).optional() });

/** Owners and admins ask Elimora for more places or a renewal. Elimora's team answers in the platform console. */
export const POST = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  requirePermission(user, m.institutionId, { licence: ["request"] });
  await rateLimit(`licence-request:${m.institutionId}`, 5, 24 * 3600 * 1000);
  const input = body.parse(await readJson(req));
  const sql = db();
  const [open] = await sql`select id from licence_requests where institution_id = ${m.institutionId} and status = 'open'`;
  if (open) throw badRequest("You already have a request waiting. Elimora's team will answer it first.");
  const [r] = await sql`insert into licence_requests (institution_id, requested_by, seats, message)
    values (${m.institutionId}, ${user.id}, ${input.seats}, ${input.message || null}) returning id`;
  await audit(user, "licence.request", { seats: input.seats }, m.institutionId);
  await notifyPlatformAdmins(`Licence request: ${m.institutionName}`, `${user.name} asked for ${input.seats} student places for ${m.institutionName}.`);
  return Response.json({ id: r.id });
});
