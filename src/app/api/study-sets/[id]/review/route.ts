import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { recordActivity, studySetAccess } from "@/lib/access";
import { badRequest, HttpError, notFound, readJson, route } from "@/lib/http";
import { cleanRequestKey, onceForRequest, RequestInProgressError } from "@/lib/schema-0023";
import { reviewCard } from "@/lib/learning";
import { recordOutcomes, safely } from "@/lib/memory";

import { FLASHCARD_OUTCOME } from "@/lib/adaptive/model";

// Self-ratings run high, so they are read cautiously (and count for little in the adaptive model).
const SIGNAL = FLASHCARD_OUTCOME;

const body = z.object({ cardNo: z.number().int().min(0), grade: z.enum(["again", "hard", "good", "easy"]) });

export const POST = route(async (req, ctx: RouteContext<"/api/study-sets/[id]/review">) => {
  const user = await requireUser();
  // Queued on a shared computer by someone else: never counted for this person (the browser drops it).
  const queuedBy = req.headers.get("x-algojua-user");
  if (queuedBy && queuedBy !== user.id) throw new HttpError(409, "This rating was saved by someone else on this device.", "other_user");
  const { id } = await ctx.params;
  const input = body.parse(await readJson(req));
  const [set] = await db()<{ spaceId: string; documentId: string | null; kind: string; content: { cards?: { concept: string }[] } | null }[]>`
    select space_id, document_id, kind, content from study_sets where id = ${id}`;
  if (!set) throw notFound();
  await studySetAccess(user, set, id);
  const card = set.content?.cards?.[input.cardNo];
  if (set.kind !== "flashcards" || !card) throw badRequest("Card not found.");
  const work = () => rate(user.id, set.spaceId, id, input, card.concept);
  // The browser's request id: a rating sent again (a retry, the device's queue, two tabs) is counted once.
  const key = cleanRequestKey(req.headers.get("idempotency-key"));
  if (!key) return Response.json(await work());
  try {
    const { value } = await onceForRequest(user.id, `review:${id}`, key, work);
    return Response.json(value);
  } catch (err) {
    if (err instanceof RequestInProgressError) throw new HttpError(409, err.message, "in_progress");
    throw err;
  }
});

/** Schedules the card's next review and records the rating for the student's memory and streak. */
async function rate(userId: string, spaceId: string, setId: string, input: z.infer<typeof body>, concept: string) {
  const out = await reviewCard({ userId, spaceId, setId, cardNo: input.cardNo, grade: input.grade, concept });
  await safely("flashcard", () =>
    recordOutcomes(userId, spaceId, [
      {
        label: concept,
        outcome: SIGNAL[input.grade],
        kind: "flashcard",
        weight: 0.5,
        mistake: input.grade === "again" ? "Didn't remember this flashcard." : null,
        detail: { card: input.cardNo },
        source: { type: "study_set", id: setId },
      },
    ]),
  );
  await recordActivity(userId, spaceId);
  return out;
}
