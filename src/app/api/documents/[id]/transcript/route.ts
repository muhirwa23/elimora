import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { documentAccess } from "@/lib/access";
import { badRequest, forbidden, readJson, route } from "@/lib/http";
import { enqueue } from "@/lib/jobs";
import { kickJobs } from "@/lib/background";
import { parsePastedTranscript } from "@/lib/ingest/youtube";

const body = z.object({ transcript: z.string().min(1).max(400000) });

/** A video that couldn't be read by the AI: its transcript, pasted from YouTube, and read again from that. */
// Reading runs right after the answer, in this function: give it time (the AI may watch a whole video).
export const maxDuration = 300;

export const POST = route(async (req, ctx: RouteContext<"/api/documents/[id]/transcript">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { access } = await documentAccess(user, id);
  if (access !== "manage") throw forbidden();
  const input = body.parse(await readJson(req));
  const [doc] = await db()<{ kind: string }[]>`select kind from documents where id = ${id}`;
  if (doc?.kind !== "video") throw badRequest("Only a video takes a transcript.");
  if (!parsePastedTranscript(input.transcript).length) throw badRequest("That transcript has no words in it.");
  await db().begin(async (tx) => {
    await tx`
      insert into document_files (document_id, mime, bytes) values (${id}, 'text/plain', ${Buffer.from(input.transcript, "utf8")})
      on conflict (document_id) do update set mime = excluded.mime, bytes = excluded.bytes`;
    await tx`update documents set status = 'queued', error = null where id = ${id}`;
  });
  await enqueue("ingest", { documentId: id });
  kickJobs();
  return Response.json({ ok: true });
});
