import { z } from "zod";
import { aiAllowed, requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/ratelimit";
import { recordActivity, spaceAccess, visibleDocumentIds } from "@/lib/access";
import { badRequest, readJson, route } from "@/lib/http";
import { gradeAttempt, redactQuestion } from "@/lib/study/grading";
import { practiceItems, practiceQuestions, recordAttempt, safely } from "@/lib/memory";
import { assertStudyToolsAllowed } from "@/lib/integrity";

export const maxDuration = 120;

/** "Practise what's due": questions from this class's own quizzes, picked for the student's due and weak ideas. */
export const GET = route(async (req, ctx: RouteContext<"/api/spaces/[id]/practice">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { access } = await spaceAccess(user, id);
  // From a "next step": which ideas, how hard (the chance of a right answer to aim for), and how many questions.
  const q = new URL(req.url).searchParams;
  const concepts = (q.get("concepts") ?? "").split(",").map((c) => c.trim()).filter((c) => c && c.length <= 80).slice(0, 6);
  const target = Number(q.get("target"));
  const n = Number(q.get("n"));
  const items = await practiceItems(user.id, id, await visibleDocumentIds(user, id, access), Number.isInteger(n) && n >= 1 && n <= 10 ? n : 8, {
    concepts: concepts.length ? concepts : undefined,
    target: Number.isFinite(target) && target >= 0.5 && target <= 0.9 ? target : undefined,
  });
  return Response.json({
    items: items.map((it) => ({ ref: it.ref, concept: it.concept, why: it.why, question: redactQuestion(it.question) })),
  });
});

const body = z.object({
  items: z.array(z.object({ ref: z.string().regex(/^[0-9a-f-]{36}:\d{1,3}$/i), answer: z.unknown() })).min(1).max(20),
  clientId: z.string().max(64).optional(),
});

export const POST = route(async (req, ctx: RouteContext<"/api/spaces/[id]/practice">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space, access } = await spaceAccess(user, id);
  await assertStudyToolsAllowed(user, id);
  await rateLimit(`ai-practice:${user.id}`, 20, 10 * 60_000);
  const input = body.parse(await readJson(req));
  const questions = await practiceQuestions(id, input.items.map((i) => i.ref), await visibleDocumentIds(user, id, access), user.id);
  if (!questions) throw badRequest("Some of these questions aren't in this class any more. Start the practice again.");
  const answers = Object.fromEntries(input.items.map((it, i) => [String(i), it.answer]));
  // Written answers are marked by the AI, so they need the same consent as the tutor.
  if (!aiAllowed(user) && questions.some((q) => q.type === "free")) throw badRequest("Your school needs a parent or guardian's consent before written answers can be marked.");
  const graded = await gradeAttempt(questions, answers as never, { institutionId: space.institutionId, userId: user.id, spaceId: id });
  await safely("practice", () => recordAttempt(user.id, id, "practice", questions, answers, graded.results, { type: "practice", id: input.items.map((i) => i.ref).join(",").slice(0, 400) }, { refs: input.items.map((i) => i.ref), clientId: input.clientId }));
  await recordActivity(user.id, id);
  return Response.json({
    ...graded,
    review: questions.map((q, i) => ({ explanation: q.explanation, answer: "answer" in q ? q.answer : "answers" in q ? q.answers : undefined, modelAnswer: "modelAnswer" in q ? q.modelAnswer : undefined, ref: input.items[i].ref })),
  });
});
