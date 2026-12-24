import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { documentAccess } from "@/lib/access";
import { route } from "@/lib/http";

/** Paragraph layout of every page: used by the text viewer and to highlight cited paragraphs. */
export const GET = route(async (_req, ctx: RouteContext<"/api/documents/[id]/pages">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await documentAccess(user, id);
  const sql = db();
  const pages = await sql`select page_no, width, height from pages where document_id = ${id} order by page_no`;
  const chunks = await sql`select id, page_no, para_no, heading, text, rects from chunks where document_id = ${id} order by page_no, para_no`;
  // Defensive: older rows may hold rects as JSON text.
  const fixed = chunks.map((c) => ({ ...c, rects: typeof c.rects === "string" ? JSON.parse(c.rects) : Array.isArray(c.rects) ? c.rects : [] }));
  return Response.json({ pages, chunks: fixed });
});
