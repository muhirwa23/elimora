import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { documentAccess } from "@/lib/access";
import { notFound, route } from "@/lib/http";
import { stripImageMetadata } from "@/lib/ingest/image-meta";

export const GET = route(async (_req, ctx: RouteContext<"/api/documents/[id]/file">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await documentAccess(user, id);
  const [file] = await db()<{ mime: string; bytes: Uint8Array }[]>`select mime, bytes from document_files where document_id = ${id}`;
  if (!file) throw notFound("This document has no stored file.");
  // A photo's hidden details never leave (in case it was stored before they were cut), and nothing is kept in a
  // browser's cache: a student's photo must not stay on a shared computer.
  const bytes = file.mime.startsWith("image/") ? stripImageMetadata(file.bytes) : file.bytes;
  return new Response(Buffer.from(bytes), {
    headers: { "content-type": file.mime, "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
  });
});
