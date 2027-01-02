import { z } from "zod";
import { db } from "@/lib/db";
import { aiAllowed, requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/ratelimit";
import { learnerCanSee, spaceAccess } from "@/lib/access";
import { badRequest, forbidden, readJson, route } from "@/lib/http";
import { enqueue } from "@/lib/jobs";
import { kickJobs } from "@/lib/background";
import { assertStudyToolsAllowed, HELP_LEVELS, newExamHelpLevel } from "@/lib/integrity";
import { INTEGRITY_MODES } from "@/lib/exam-integrity";

// Queued AI work runs after the response (kickJobs), so give it room.
export const maxDuration = 300;

const body = z.object({
  title: z.string().trim().min(2).max(160),
  sourceDocumentIds: z.array(z.string().uuid()).min(1).max(20),
  referenceDocumentIds: z.array(z.string().uuid()).max(3).default([]),
  settings: z.object({
    count: z.number().int().min(3).max(60).default(20),
    types: z.array(z.enum(["mcq", "multi", "tf", "fill", "free"])).min(1).default(["mcq"]),
    timeLimitMinutes: z.number().int().min(5).max(300).nullable().default(null),
    difficulty: z.enum(["easy", "medium", "hard", "mixed"]).default("mixed"),
    mode: z.enum(["material", "past_paper"]).default("material"),
    focus: z.string().max(200).optional(),
    language: z.enum(["en", "fr", "rw", "sw"]).optional(),
    // How much the tutor may help during the test. Left out: the course default, then "hints". Always stored on the exam.
    helpLevel: z.enum(HELP_LEVELS).optional(),
    // A timed mock exam: needs a time limit, keeps the tutor off and holds per-question feedback until the time ends.
    mock: z.boolean().optional(),
    // What the exam notes while students take it (lecturer exams in a class only). Left out: "record".
    integrity: z.enum(INTEGRITY_MODES).optional(),
  }),
});

export const POST = route(async (req, ctx: RouteContext<"/api/spaces/[id]/exams">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space, access } = await spaceAccess(user, id);
  if (!aiAllowed(user)) throw forbidden("Your school needs a parent or guardian's consent first.");
  // Only a lecturer sets the tutor's help level, and only for a class.
  const lecturerExam = space.kind === "class" && access === "manage";
  // Anyone else with a test open (hints or off, in any course) can't make a practice exam, with its answers, on the
  // side: not in this course, another course or their personal library.
  if (!lecturerExam) await assertStudyToolsAllowed(user, id);
  await rateLimit(`ai-exam:${user.id}`, 10, 10 * 60_000);
  const input = body.parse(await readJson(req));
  const sql = db();
  const all = [...input.sourceDocumentIds, ...input.referenceDocumentIds];
  const docs = await sql<{ id: string; status: string }[]>`select d.id, d.status from documents d where d.space_id = ${id} and d.id = any(${all}::uuid[]) and (${access !== "learn"} or ${learnerCanSee(user.id)})`;
  if (docs.length !== new Set(all).size) throw badRequest("Pick documents from this space.");
  if (docs.some((d) => d.status !== "ready")) throw badRequest("Wait until every chosen document has finished processing.");
  if (input.settings.mode === "past_paper" && !input.referenceDocumentIds.length) throw badRequest("Add the past paper you want to practise.");
  const published = space.kind === "personal" || access === "learn";
  // A lecturer's level: their pick, else the course default, else hints. A learner's own practice exam (and anything in
  // a personal space) keeps the tutor open. The level is always stored, because an exam with no level counts as open
  // (exams made before help levels existed).
  const { helpLevel, mock, integrity, ...rest } = input.settings;
  if (mock && !rest.timeLimitMinutes) throw badRequest("A mock exam needs a time limit.");
  const courseLevel = space.settings?.helpLevel;
  // A mock exam is "off" for everyone, a learner's own mock too: that is the point of practising under exam conditions.
  const level = mock ? ("off" as const) : lecturerExam ? newExamHelpLevel(helpLevel, courseLevel) : ("open" as const);
  // A staff-made class exam is written unchecked: every question is checked before it can be shared (see shareProblem).
  // A learner's own practice exam is published at once, with no review.
  const review = space.kind === "class" && access !== "learn";
  const settings = { ...rest, helpLevel: level, ...(mock ? { mock: true } : {}), ...(review ? { review: true } : {}), ...(lecturerExam && integrity ? { integrity } : {}) };
  const [exam] = await sql`insert into exams (space_id, title, settings, source_document_ids, reference_document_ids, published, created_by)
    values (${id}, ${input.title}, ${sql.json(settings as never)}, ${sql.json(input.sourceDocumentIds as never)}, ${sql.json(input.referenceDocumentIds as never)}, ${published}, ${user.id})
    returning id`;
  await enqueue("exam", { examId: exam.id });
  kickJobs();
  return Response.json({ id: exam.id });
});
