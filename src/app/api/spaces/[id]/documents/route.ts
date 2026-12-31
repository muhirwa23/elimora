import { z } from "zod";
import { stripImageMetadata } from "@/lib/ingest/image-meta";
import { db } from "@/lib/db";
import { aiAllowed, requireUser } from "@/lib/auth";
import { spaceAccess, recordActivity, audit } from "@/lib/access";
import { badRequest, forbidden, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { enqueue } from "@/lib/jobs";
import { kickJobs } from "@/lib/background";

// Queued AI work runs after the response (kickJobs), so give it room.
export const maxDuration = 300;
import { assertPublicUrl } from "@/lib/ingest/web";
import { canWatchVideos, parsePastedTranscript, watchUrl, youTubeId } from "@/lib/ingest/youtube";
import { ensureVideoKind } from "@/lib/ingest/schema-ensure";
import { VIDEO_DEFAULT_TITLE } from "@/lib/ingest/youtube";
import { VIDEO_CONSENT_MESSAGE } from "@/lib/ingest";
import { parsePrepareFlag, requestPrepare, shouldPrepareOnUpload } from "@/lib/setup";
import { imageMimeOf, MAX_VISION_BYTES, NO_VISION_PHOTO, PHOTO_CONSENT_MESSAGE, visionTarget } from "@/lib/ingest/vision";
import { ensureImageDocumentsSchema } from "@/lib/schema-0020";

const DEFAULT_MAX_UPLOAD_MB = process.env.VERCEL === "1" ? 4 : 50;
const parsedMaxUploadMb = Number(process.env.MAX_UPLOAD_MB);
const MAX_MB =
  process.env.MAX_UPLOAD_MB && Number.isFinite(parsedMaxUploadMb) && parsedMaxUploadMb > 0
    ? parsedMaxUploadMb
    : DEFAULT_MAX_UPLOAD_MB;

const KIND_BY_EXT: Record<string, "pdf" | "docx" | "pptx" | "text" | "image"> = {
  pdf: "pdf",
  docx: "docx",
  pptx: "pptx",
  txt: "text",
  md: "text",
  // Photos of notes: one photo is one page, read by a model that can see.
  jpg: "image",
  jpeg: "image",
  png: "image",
  webp: "image",
};
const MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  text: "text/plain; charset=utf-8",
};

const purpose = z.enum(["material", "past_paper", "syllabus"]).default("material");
const textBody = z.object({ kind: z.literal("text"), title: z.string().trim().min(1).max(160), text: z.string().min(20).max(400000), purpose });
const webBody = z.object({ kind: z.literal("web"), url: z.string().trim().url(), purpose });
const videoBody = z.object({ kind: z.literal("video"), url: z.string().trim().min(11).max(400), title: z.string().trim().max(160).optional(), transcript: z.string().max(400000).optional(), purpose });

function looksLike(kind: string, bytes: Uint8Array): boolean {
  if (kind === "pdf") return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
  if (kind === "docx" || kind === "pptx") return bytes[0] === 0x50 && bytes[1] === 0x4b; // zip
  if (kind === "image") return imageMimeOf(bytes) !== null;
  return true;
}

export const POST = route(async (req, ctx: RouteContext<"/api/spaces/[id]/documents">) => {
  const user = await requireUser();
  const { id: spaceId } = await ctx.params;
  const { space, access } = await spaceAccess(user, spaceId);
  if (space.kind === "class" && access === "learn") throw forbidden("Only course staff add material to a course. Add your own books to My library.");
  await rateLimit(`document-upload:${user.id}`, 20, 10 * 60_000);
  // Contributors' uploads wait as drafts for a teacher to publish; teachers choose (published by default).
  const wanted = new URL(req.url).searchParams.get("visibility") === "draft" ? "draft" : "published";
  const visibility = space.kind === "personal" ? "published" : access === "contribute" ? "draft" : wanted;
  const sql = db();
  const type = req.headers.get("content-type") || "";
  let documentId: string;
  // "Get it ready for students": the lecturer's choice, sent with the upload (only acted on for course material).
  let prepareAsked = false;
  let docPurpose: "material" | "past_paper" | "syllabus" = "material";

  if (type.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw badRequest("Choose a file to upload.");
    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    const kind = KIND_BY_EXT[ext];
    if (!kind) throw badRequest("Upload a PDF, Word (.docx), PowerPoint (.pptx) or text file, or a photo of notes (JPEG, PNG or WebP).");
    if (file.size > MAX_MB * 1024 * 1024) {
      throw badRequest(
        process.env.VERCEL === "1" && !process.env.MAX_UPLOAD_MB
          ? `Files can be up to ${MAX_MB} MB on this deployment. Try compressing or splitting larger files.`
          : `Files can be up to ${MAX_MB} MB.`,
      );
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!looksLike(kind, bytes)) throw badRequest("That file doesn't look like a real " + ext.toUpperCase() + " file.");
    // A photo is read by the AI straight away, so check now what would stop that, instead of failing later.
    const mime = kind === "image" ? imageMimeOf(bytes)! : MIME[kind];
    if (kind === "image") {
      if (!aiAllowed(user)) throw badRequest(PHOTO_CONSENT_MESSAGE);
      if (bytes.byteLength > MAX_VISION_BYTES) throw badRequest(`Photos can be up to ${Math.round(MAX_VISION_BYTES / 1024 / 1024)} MB. Take it again at a lower size, or crop it.`);
      if (!(await visionTarget(space.institutionId))) throw badRequest(NO_VISION_PHOTO);
      await ensureImageDocumentsSchema();
    }
    const p = purpose.parse(form.get("purpose") || "material");
    prepareAsked = parsePrepareFlag(form.get("prepare"));
    docPurpose = p;
    const title = String(form.get("title") || file.name).slice(0, 160);
    documentId = await sql.begin(async (tx) => {
      const [doc] = await tx<{ id: string }[]>`
        insert into documents (space_id, title, kind, purpose, uploaded_by, byte_size, visibility, published_at, published_by)
        values (${spaceId}, ${title}, ${kind}, ${p}, ${user.id}, ${file.size}, ${visibility},
                ${visibility === "published" ? new Date() : null}, ${visibility === "published" ? user.id : null}) returning id`;
      // Photos are stored without their metadata (camera, GPS location): a pupil's photo of notes can say where they live.
      await tx`insert into document_files (document_id, mime, bytes) values (${doc.id}, ${mime}, ${Buffer.from(kind === "image" ? stripImageMetadata(bytes) : bytes)})`;
      return doc.id;
    });
  } else {
    const json = await req.json().catch(() => null);
    prepareAsked = parsePrepareFlag(json?.prepare);
    if (json?.kind === "video") {
      const input = videoBody.parse(json);
      docPurpose = input.purpose;
      const id = youTubeId(input.url);
      if (!id) throw badRequest("Paste a YouTube video link, like https://www.youtube.com/watch?v=… or https://youtu.be/…");
      const pasted = input.transcript?.trim() ? parsePastedTranscript(input.transcript) : [];
      if (input.transcript?.trim() && !pasted.length) throw badRequest("That transcript has no words in it.");
      if (!pasted.length && !aiAllowed(user)) throw badRequest(VIDEO_CONSENT_MESSAGE);
      if (!pasted.length && !canWatchVideos())
        throw badRequest("Paste the video's transcript too: on YouTube, open the description, choose Show transcript, and copy it. Reading videos by link needs the Gemini AI model.");
      await ensureVideoKind();
      documentId = await sql.begin(async (tx) => {
        const [doc] = await tx<{ id: string }[]>`
          insert into documents (space_id, title, kind, purpose, source_url, uploaded_by, visibility, published_at, published_by)
          values (${spaceId}, ${input.title || VIDEO_DEFAULT_TITLE}, 'video', ${input.purpose}, ${watchUrl(id)}, ${user.id}, ${visibility},
                  ${visibility === "published" ? new Date() : null}, ${visibility === "published" ? user.id : null}) returning id`;
        if (pasted.length) await tx`insert into document_files (document_id, mime, bytes) values (${doc.id}, 'text/plain', ${Buffer.from(input.transcript!, "utf8")})`;
        return doc.id;
      });
    } else if (json?.kind === "web") {
      const input = webBody.parse(json);
      docPurpose = input.purpose;
      try {
        await assertPublicUrl(input.url);
      } catch (err) {
        throw badRequest((err as Error).message);
      }
      const [doc] = await sql<{ id: string }[]>`
        insert into documents (space_id, title, kind, purpose, source_url, uploaded_by, visibility, published_at, published_by)
        values (${spaceId}, ${new URL(input.url).hostname}, 'web', ${input.purpose}, ${input.url}, ${user.id}, ${visibility},
                ${visibility === "published" ? new Date() : null}, ${visibility === "published" ? user.id : null}) returning id`;
      documentId = doc.id;
    } else {
      const input = textBody.parse(json);
      docPurpose = input.purpose;
      const bytes = Buffer.from(input.text, "utf8");
      documentId = await sql.begin(async (tx) => {
        const [doc] = await tx<{ id: string }[]>`
          insert into documents (space_id, title, kind, purpose, uploaded_by, byte_size, visibility, published_at, published_by)
          values (${spaceId}, ${input.title}, 'text', ${input.purpose}, ${user.id}, ${bytes.length}, ${visibility},
                  ${visibility === "published" ? new Date() : null}, ${visibility === "published" ? user.id : null}) returning id`;
        await tx`insert into document_files (document_id, mime, bytes) values (${doc.id}, ${MIME.text}, ${bytes})`;
        return doc.id;
      });
    }
  }
  // Never for a student's upload, a personal library, a syllabus or past paper, or a minor without consent.
  const prepare = shouldPrepareOnUpload({ spaceKind: space.kind, access, purpose: docPurpose, aiAllowed: aiAllowed(user), requested: prepareAsked });
  if (prepare) await requestPrepare(documentId, user.id, true);
  await enqueue("ingest", { documentId });
  kickJobs();
  await recordActivity(user.id, spaceId);
  await audit(user, "document.add", { documentId, spaceId, visibility, prepare }, space.institutionId);
  return Response.json({ id: documentId, prepare });
});
