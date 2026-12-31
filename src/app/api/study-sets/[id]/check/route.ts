import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { recordActivity, studySetAccess } from "@/lib/access";
import { badRequest, notFound, readJson, route } from "@/lib/http";
import { recordOutcomes, safely } from "@/lib/memory";
import { describeCheckMistake } from "@/lib/memory/core";
import type { CheckQuestion } from "@/lib/study/schemas";

const body = z.object({ step: z.string().regex(/^s\d{1,3}-\d{1,3}$/), choice: z.number().int().min(0).max(5), clientId: z.string().max(64).optional() });

interface Content {
  title?: string;
  sections?: { title?: string; steps?: { check?: CheckQuestion | null }[] }[];
}

/**
 * A student's answer to a quick question in a whiteboard lesson. The right answer is read from the lesson
 * itself, never taken from the browser. The idea remembered is the lesson section the question belongs to.
 */
export const POST = route(async (req, ctx: RouteContext<"/api/study-sets/[id]/check">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const input = body.parse(await readJson(req));
  const [set] = await db()<{ spaceId: string; documentId: string | null; kind: string; title: string; content: Content | null }[]>`
    select space_id, document_id, kind, title, content from study_sets where id = ${id}`;
  if (!set || set.kind !== "whiteboard") throw notFound();
  await studySetAccess(user, set, id);
  const [s, i] = input.step.slice(1).split("-").map(Number);
  const section = set.content?.sections?.[s];
  const check = section?.steps?.[i]?.check;
  if (!check || input.choice >= check.options.length) throw badRequest("That question isn't in this lesson.");
  const right = input.choice === check.answer;
  const saved = await safely("lesson check", () =>
    recordOutcomes(user.id, set.spaceId, [
      {
        label: section?.title || set.content?.title || set.title,
        outcome: right ? 1 : 0,
        kind: "lesson_check",
        mistake: right ? null : describeCheckMistake(check.options, check.answer, input.choice, check.whyNot),
        detail: { question: check.prompt.slice(0, 160), step: input.step },
        source: { type: "study_set", id },
        items: [{ ref: `${id}:${input.step}:check`, outcome: right ? 1 : 0, type: "check", options: check.options.length }],
        clientId: input.clientId,
      },
    ]),
  );
  await recordActivity(user.id, set.spaceId);
  return Response.json({ correct: right, remembered: saved === true });
});
