import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { documentAccess } from "@/lib/access";
import { notFound, route } from "@/lib/http";

export const GET = route(async (_req, ctx: RouteContext<"/api/documents/[id]/file">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await documentAccess(user, id);
  const [file] = await db()<{ mime: string; bytes: Uint8Array }[]>`select mime, bytes from document_files where document_id = ${id}`;
  if (!file) throw notFound("This document has no stored file.");
  return new Response(Buffer.from(file.bytes), {
    headers: { "content-type": file.mime, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" },
  });
});
