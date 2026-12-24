import { z } from "zod";
import { db } from "@/lib/db";
import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { notFound, readJson, route } from "@/lib/http";
import { appUrl, sendMail } from "@/lib/mail";

const body = z.object({ status: z.enum(["done", "declined"]), response: z.string().trim().max(1000).optional() });

/** Closes an institution's licence request and tells the person who asked. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/platform/requests/[id]">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  requirePlatformAdmin(user);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const input = body.parse(await readJson(req));
  const sql = db();
  const [r] = await sql<{ institutionId: string; email: string | null; institutionName: string; seats: number }[]>`
    update licence_requests r set status = ${input.status}, response = ${input.response || null}, handled_by = ${user.id}, handled_at = now()
    from institutions i where r.id = ${id} and i.id = r.institution_id and r.status = 'open'
    returning r.institution_id, i.name as institution_name, r.seats, (select email from users where id = r.requested_by) as email`;
  if (!r) throw notFound("No open request with that id.");
  await audit(user, `platform.request_${input.status}`, { requestId: id }, r.institutionId);
  if (r.email) {
    const what = input.status === "done" ? "has been answered" : "was declined";
    await sendMail(r.email, `Your Elimora licence request ${what}`,
      `Your request for ${r.seats} student places for ${r.institutionName} ${what}.${input.response ? `\n\nElimora's note: ${input.response}` : ""}\n\nSee your licence: ${appUrl("/institution/licence")}\n`,
      "notice").catch(() => {});
  }
  return Response.json({ ok: true });
});
