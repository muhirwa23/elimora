import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { recordActivity, studySetAccess } from "@/lib/access";
import { badRequest, notFound, readJson, route } from "@/lib/http";
import { reviewCard } from "@/lib/learning";
import { recordOutcomes, safely } from "@/lib/memory";

import { FLASHCARD_OUTCOME } from "@/lib/adaptive/model";

// Self-ratings run high, so they are read cautiously (and count for little in the adaptive model).
const SIGNAL = FLASHCARD_OUTCOME;

const body = z.object({ cardNo: z.number().int().min(0), grade: z.enum(["again", "hard", "good", "easy"]) });

export const POST = route(async (req, ctx: RouteContext<"/api/study-sets/[id]/review">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const input = body.parse(await readJson(req));
  const [set] = await db()<{ spaceId: string; documentId: string | null; kind: string; content: { cards?: { concept: string }[] } | null }[]>`
    select space_id, document_id, kind, content from study_sets where id = ${id}`;
  if (!set) throw notFound();
  await studySetAccess(user, set, id);
  const card = set.content?.cards?.[input.cardNo];
  if (set.kind !== "flashcards" || !card) throw badRequest("Card not found.");
  const out = await reviewCard({ userId: user.id, spaceId: set.spaceId, setId: id, cardNo: input.cardNo, grade: input.grade, concept: card.concept });
  await safely("flashcard", () =>
    recordOutcomes(user.id, set.spaceId, [
      {
        label: card.concept,
        outcome: SIGNAL[input.grade],
        kind: "flashcard",
        weight: 0.5,
        mistake: input.grade === "again" ? "Didn't remember this flashcard." : null,
        detail: { card: input.cardNo },
        source: { type: "study_set", id },
      },
    ]),
  );
  await recordActivity(user.id, set.spaceId);
  return Response.json(out);
});
