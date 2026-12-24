import { z } from "zod";
import { db } from "@/lib/db";
import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { notFound, readJson, route } from "@/lib/http";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-01-31.");
const body = z.object({
  plan: z.enum(["trial", "pilot", "standard"]),
  seats: z.number().int().min(0).max(100000),
  startsOn: date,
  endsOn: date,
  notes: z.string().trim().max(500).optional(),
  requestId: z.string().uuid().optional(),
}).refine((b) => b.endsOn >= b.startsOn, { message: "The end date must be on or after the start date.", path: ["endsOn"] });

/** Issues a licence (places for a period). Optionally closes the request it answers. */
export const POST = route(async (req, ctx: RouteContext<"/api/platform/institutions/[id]/licences">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  requirePlatformAdmin(user);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const input = body.parse(await readJson(req));
  const sql = db();
  const [inst] = await sql`select id from institutions where id = ${id}`;
  if (!inst) throw notFound("Institution not found.");
  const [l] = await sql`insert into licences (institution_id, plan, seats, starts_on, ends_on, notes, created_by)
    values (${id}, ${input.plan}, ${input.seats}, ${input.startsOn}, ${input.endsOn}, ${input.notes || null}, ${user.id}) returning id`;
  if (input.requestId) {
    await sql`update licence_requests set status = 'done', handled_by = ${user.id}, handled_at = now(),
      response = coalesce(response, ${`${input.seats} places from ${input.startsOn} to ${input.endsOn}`})
      where id = ${input.requestId} and institution_id = ${id} and status = 'open'`;
  }
  await audit(user, "platform.licence_create", { licenceId: l.id, plan: input.plan, seats: input.seats, startsOn: input.startsOn, endsOn: input.endsOn }, id);
  return Response.json({ id: l.id });
});
