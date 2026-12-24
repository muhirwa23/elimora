import { z } from "zod";
import { db } from "@/lib/db";
import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, notFound, readJson, route } from "@/lib/http";

const body = z.object({
  seats: z.number().int().min(0).max(100000).optional(),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: z.enum(["active", "suspended", "cancelled"]).optional(),
  notes: z.string().trim().max(500).optional(),
});

/** Changes a licence's places, end date or status. Lowering places below use never removes students; it only stops new joins. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/platform/licences/[id]">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  requirePlatformAdmin(user);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const input = body.parse(await readJson(req));
  const sql = db();
  const [l] = await sql<{ institutionId: string; startsOn: string; seats: number; endsOn: string; status: string; notes: string | null }[]>`
    select institution_id, starts_on::text, seats, ends_on::text, status, notes from licences where id = ${id}`;
  if (!l) throw notFound("Licence not found.");
  if (input.endsOn && input.endsOn < l.startsOn) throw badRequest("The end date must be on or after the start date.");
  await sql`update licences set seats = ${input.seats ?? l.seats}, ends_on = ${input.endsOn ?? l.endsOn}, status = ${input.status ?? l.status},
    notes = ${input.notes ?? l.notes}, updated_at = now() where id = ${id}`;
  await audit(user, "platform.licence_update", { licenceId: id, from: { seats: l.seats, endsOn: l.endsOn, status: l.status }, to: input }, l.institutionId);
  return Response.json({ ok: true });
});
