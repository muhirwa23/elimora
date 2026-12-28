import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { badRequest, readJson, route, HttpError } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { SympyEngineError } from "@/lib/v4/sympy";
import {
  isReadinessTrack,
  READINESS_DURATION_SECONDS,
  READINESS_QUESTION_COUNT,
  READINESS_TRACKS,
  READINESS_TRACK_NAMES,
  startReadinessCheck,
  submitColdRun,
} from "@/lib/v4/readiness";

export const dynamic = "force-dynamic";

function engineFailure(err: unknown): never {
  if (err instanceof SympyEngineError) {
    throw new HttpError(503, "The grading engine is unavailable right now. Please try again shortly.", err.code);
  }
  throw err;
}

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/v4/readiness                -> supported tracks
 * GET /api/v4/readiness?track=<slug>   -> 5 cold-run questions + signed opaque bundle.
 * Works anonymously and signed-in. Never returns answer keys, hints or worked examples.
 */
export const GET = route(async (req) => {
  const track = new URL(req.url).searchParams.get("track");
  if (track === null || track === "") {
    return Response.json(
      {
        tracks: READINESS_TRACKS.map((t) => ({ track: t, name: READINESS_TRACK_NAMES[t] })),
        questionCount: READINESS_QUESTION_COUNT,
        durationSeconds: READINESS_DURATION_SECONDS,
      },
      { headers: NO_STORE },
    );
  }
  if (!isReadinessTrack(track)) throw badRequest("Unknown track.");
  await rateLimit(`v4-readiness-start:${clientIp(req)}`, 30, 10 * 60_000);
  try {
    const start = await startReadinessCheck(track);
    return Response.json(start, { headers: NO_STORE });
  } catch (err) {
    engineFailure(err);
  }
});

const ColdBody = z.object({
  bundle: z.string().min(1).max(4000),
  answers: z.array(z.string().max(300).nullable()).length(READINESS_QUESTION_COUNT),
});

/**
 * POST /api/v4/readiness  { bundle, answers: [5] }
 * Grades the cold run deterministically with SymPy, stores a readiness_checks row with a share slug,
 * and returns the cold results plus an optional worked-example retry payload for missed questions.
 * Anonymous submissions store user_id = null; a signed-in session attaches its user_id.
 */
export const POST = route(async (req) => {
  await rateLimit(`v4-readiness-submit:${clientIp(req)}`, 30, 10 * 60_000);
  const body = ColdBody.parse(await readJson(req));
  const user = await currentUser().catch(() => null);
  try {
    const result = await submitColdRun({ bundle: body.bundle, answers: body.answers, userId: user?.id ?? null });
    return Response.json(result, { headers: NO_STORE });
  } catch (err) {
    engineFailure(err);
  }
});
