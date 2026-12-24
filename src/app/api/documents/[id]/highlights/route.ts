import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { documentAccess } from "@/lib/access";
import { readJson, route } from "@/lib/http";

export const GET = route(async (_req, ctx: RouteContext<"/api/documents/[id]/highlights">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await documentAccess(user, id);
  const rows = await db()`select id, page_no, rects, text, note, color, created_at from highlights where user_id = ${user.id} and document_id = ${id} order by page_no, created_at`;
  return Response.json({ highlights: rows });
});

const rect = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0).max(1), h: z.number().min(0).max(1) });
const body = z.object({
  pageNo: z.number().int().min(1),
  rects: z.array(rect).max(200),
  text: z.string().max(5000),
  note: z.string().max(2000).optional(),
  color: z.enum(["lime", "mint", "sky", "coral"]).default("lime"),
});

export const POST = route(async (req, ctx: RouteContext<"/api/documents/[id]/highlights">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await documentAccess(user, id);
  const input = body.parse(await readJson(req));
  const [row] = await db()`insert into highlights (user_id, document_id, page_no, rects, text, note, color)
    values (${user.id}, ${id}, ${input.pageNo}, ${db().json(input.rects as never)}, ${input.text}, ${input.note ?? null}, ${input.color}) returning id`;
  return Response.json({ id: row.id });
});
