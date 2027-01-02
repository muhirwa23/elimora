import { z } from "zod";
import { db } from "@/lib/db";
import { aiAllowed, requireUser } from "@/lib/auth";
import { studySetAccess } from "@/lib/access";
import { badRequest, forbidden, HttpError, notFound, readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { friendlyAiError, providerFor } from "@/lib/ai/provider";
import { assertStudyToolsAllowed } from "@/lib/integrity";
import { activePause } from "@/lib/safety/people";
import { PAUSED_TITLE } from "@/lib/safety/replies";
import { checkStudentText } from "@/lib/safety/check";
import { normaliseLab } from "@/lib/study/lab";
import { codeHash, humanText, MAX_CODE_CHARS, REVIEW_LIMIT_PER_DAY, reviewCode, type CodeReview } from "@/lib/study/code-review";
import { ensureCodeReviewSchema } from "@/lib/schema-0027";

export const maxDuration = 60;

const step = z.string().regex(/^s\d{1,3}-\d{1,3}$/);
const body = z.object({
  step,
  code: z.string().max(MAX_CODE_CHARS + 2000),
  run: z.object({
    output: z.array(z.string().max(2000)).max(200).default([]),
    error: z.string().max(4000).nullable().default(null),
    tests: z.array(z.object({ call: z.string().max(300), expect: z.string().max(300), got: z.string().max(2000).default(""), pass: z.boolean(), error: z.string().max(2000).nullish() })).max(20).default([]),
    timedOut: z.boolean().default(false),
  }),
});

interface Content { sections?: { steps?: { lab?: unknown }[] }[] }

async function load(user: Awaited<ReturnType<typeof requireUser>>, id: string, stepId: string) {
  const [set] = await db()<{ spaceId: string; documentId: string | null; kind: string; content: Content | null }[]>`
    select space_id, document_id, kind, content from study_sets where id = ${id}`;
  if (!set || set.kind !== "whiteboard") throw notFound();
  const { space } = await studySetAccess(user, set, id);
  const [si, ti] = stepId.slice(1).split("-").map(Number);
  // The lab exactly as the lesson stores it: its task and tests, never the browser's.
  const lab = normaliseLab(set.content?.sections?.[si]?.steps?.[ti]?.lab ?? null);
  if (!lab || lab.kind !== "code") throw badRequest("That code lab isn't in this lesson.");
  await ensureCodeReviewSchema();
  return { set, space, lab };
}

type Sql = ReturnType<typeof db>;

/** Reviews used for this lab in the last 24 hours, counting ones still being written (for two minutes at most). */
async function used(userId: string, id: string, stepId: string, sql: Sql = db()): Promise<number> {
  const [r] = await sql<{ n: number }[]>`select count(*)::int as n from code_reviews where user_id = ${userId} and study_set_id = ${id} and step = ${stepId}
    and created_at > now() - interval '24 hours' and (review is not null or created_at > now() - interval '2 minutes')`;
  return r?.n ?? 0;
}

/** How many reviews are left for this lab today. */
export const GET = route(async (req, ctx: RouteContext<"/api/study-sets/[id]/lab/review">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const stepId = step.parse(new URL(req.url).searchParams.get("step"));
  await load(user, id, stepId);
  return Response.json({ left: Math.max(0, REVIEW_LIMIT_PER_DAY - (await used(user.id, id, stepId))), limit: REVIEW_LIMIT_PER_DAY });
});

/**
 * "Review my code": issues tied to line numbers with hints, never corrected code. The same code gets its earlier
 * review back (no second AI call, no review used up); otherwise 3 a day per lab, and none while a test is open.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/study-sets/[id]/lab/review">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const input = body.parse(await readJson(req));
  if (input.code.length > MAX_CODE_CHARS) throw badRequest(`Your code is longer than ${MAX_CODE_CHARS.toLocaleString("en-US")} characters, too long to review here. Review a shorter part of it.`);
  if (!input.code.trim()) throw badRequest("Write some code and run it first.");
  const { set, space, lab } = await load(user, id, input.step);
  if (!aiAllowed(user)) throw forbidden("Your school needs a parent or guardian's consent before Algojua can review your code.");
  await assertStudyToolsAllowed(user, set.spaceId);
  const pause = await activePause(user.id, space.institutionId);
  if (pause) throw new HttpError(423, PAUSED_TITLE(pause.until ? pause.until.toISOString().slice(0, 10) : null), "tutor_paused");
  const sql = db();
  const hash = codeHash(lab.language, input.code);
  const [cached] = await sql<{ review: CodeReview }[]>`
    select review from code_reviews where user_id = ${user.id} and study_set_id = ${id} and step = ${input.step} and code_hash = ${hash} and review is not null
    order by created_at desc limit 1`;
  const left = () => used(user.id, id, input.step).then((n) => Math.max(0, REVIEW_LIMIT_PER_DAY - n));
  if (cached) return Response.json({ review: cached.review, cached: true, left: await left() });
  const limitReached = () => new HttpError(429, "You've used today's 3 reviews for this lab. The test results still show what to fix, and you can ask again tomorrow.", "review_limit");
  if ((await used(user.id, id, input.step)) >= REVIEW_LIMIT_PER_DAY) throw limitReached();
  await rateLimit(`code-review:${user.id}`, 20, 60 * 60_000);
  const provider = await providerFor(space.institutionId);
  // Comments and strings are the only words a person wrote for people; they get the safety check (guide 01).
  const words = humanText(input.code, lab.language);
  if (words) {
    const safety = await checkStudentText({
      user,
      institutionId: space.institutionId,
      institutionKind: (user.memberships ?? []).find((m) => m.institutionId === space.institutionId)?.institutionKind ?? null,
      spaceId: set.spaceId,
      courseName: space.name,
      text: words,
      source: "lab",
      sourceId: id,
      provider,
    });
    if (safety.action === "reply" && safety.reply) return Response.json({ review: null, safetyReply: safety.reply, left: await left() });
  }
  if (!provider) throw new HttpError(503, "Reviews aren't available right now. The test results above still show what to fix.", "ai_unavailable");
  const passed = input.run.tests.filter((t) => t.pass).length;
  // Which of the lesson's own tests the browser says failed (only named calls that are in the lesson are kept), for
  // the lecturer's counts: lesson text, never the student's code.
  const lessonCalls = new Set(lab.tests.map((t) => t.call).filter((c) => c.trim()));
  const failing = [...new Set(input.run.tests.filter((t) => !t.pass && lessonCalls.has(t.call)).map((t) => t.call))].slice(0, 6);
  // Hold a place before the AI call, under a lock, so requests sent together can't each see a free review.
  const slot = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`code-review:${user.id}:${id}:${input.step}`}))`;
    if ((await used(user.id, id, input.step, tx as unknown as Sql)) >= REVIEW_LIMIT_PER_DAY) return null;
    const [row] = await tx<{ id: string }[]>`insert into code_reviews (user_id, study_set_id, step, language, code_hash, passed, total, review, failing)
      values (${user.id}, ${id}, ${input.step}, ${lab.language}, ${hash}, ${passed}, ${lab.tests.length}, null, ${tx.json(failing as never)}) returning id`;
    return row.id;
  });
  if (!slot) throw limitReached();
  const review = await reviewCode(provider, { institutionId: space.institutionId, userId: user.id }, {
    language: lab.language,
    prompt: lab.task?.prompt ?? "",
    tests: lab.tests,
    code: input.code,
    run: { ...input.run, tests: input.run.tests.slice(0, lab.tests.length || 6) },
  }).catch(async (err) => {
    await sql`delete from code_reviews where id = ${slot}`;
    console.error("code review failed", err);
    throw new HttpError(502, `Reviews aren't available right now. The test results above still show what to fix. (${friendlyAiError(err)})`, "ai_failed");
  });
  await sql`update code_reviews set review = ${sql.json(review as never)} where id = ${slot}`;
  return Response.json({ review, cached: false, left: await left() });
});
