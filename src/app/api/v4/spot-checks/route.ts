import { z } from "zod";
import { db } from "@/lib/db";
import { activeMemberships, isStaff, membershipIn, requireUser, aiAllowed } from "@/lib/auth";
import { badRequest, forbidden, notFound, readJson, route, HttpError } from "@/lib/http";
import { rateLimit } from "@/lib/ratelimit";
import { checkTermCap, countMeaningfulWords, TERM_CAP_VOICE_NOTES } from "@/lib/v4/coaching";
import { callModelSlot } from "@/lib/v4/model-router";

export const MIN_TYPED_WORDS = 12;
export const VOICE_MIN_SECONDS = 45;
export const VOICE_MAX_SECONDS = 60;

const Submit = z.object({
  spotCheckId: z.string().uuid(),
  responseMode: z.enum(["voice", "typed"]),
  rawTranscript: z.string().trim().max(4000).optional(),
  /** Student-editable transcript: the student's corrected version is what gets reviewed. */
  editedTranscript: z.string().trim().max(4000).optional(),
  typedExplanation: z.string().trim().max(4000).optional(),
  durationSeconds: z.number().min(0).max(600).optional(),
  whyExplanation: z.string().trim().max(2000).optional(),
});

export function termKey(now: Date = new Date()): string {
  return String(now.getUTCFullYear());
}

/** Normalise a one-line model flag into a short snake_case misconception tag. */
export function normalizeMisconceptionTag(text: string): string {
  const line = (text ?? "").split(/\n/).map((l) => l.trim()).find(Boolean) ?? "";
  const tag = line
    .toLowerCase()
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return tag || "unclear_explanation";
}

async function flagMisconception(userId: string, institutionId: string | null, explanation: string, topic: string) {
  try {
    const res = await callModelSlot({
      slot: "spotcheck",
      institutionId,
      userId,
      maxTokens: 40,
      systemPrompt:
        "Read a student's short explanation of how they solved a problem. Reply with ONE line: a short snake_case " +
        "misconception tag (e.g. sign_error, confused_simple_compound_interest) or 'none' if the reasoning is sound. " +
        "Never grade, never give answers.",
      userPrompt: `Topic: ${topic}\nExplanation: ${explanation}`,
    });
    return { tag: normalizeMisconceptionTag(res.text), slotVersions: res.slotVersionRecord };
  } catch {
    return { tag: null, slotVersions: {} as Record<string, string> };
  }
}

/**
 * GET /api/v4/spot-checks            -> the caller's pending spot checks
 * GET /api/v4/spot-checks?digest=1&institutionId=...  -> lecturer misconception digest (staff only)
 */
export const GET = route(async (req) => {
  const user = await requireUser();
  const params = new URL(req.url).searchParams;
  const sql = db();
  if (params.get("digest") === "1") {
    const institutionId = params.get("institutionId") ?? activeMemberships(user).find((m) => isStaff(m))?.institutionId ?? null;
    if (!institutionId || !isStaff(membershipIn(user, institutionId))) throw forbidden("Only institution staff can view the digest.");
    const rows = await sql<{ misconceptionTag: string | null; n: number; learners: number }[]>`
      select s.misconception_tag, count(*)::int as n, count(distinct s.user_id)::int as learners
      from spot_checks s
      join memberships m on m.user_id = s.user_id and m.institution_id = ${institutionId} and m.status = 'active'
      where s.status in ('submitted', 'reviewed') and s.created_at > now() - interval '90 days'
      group by s.misconception_tag
      order by n desc`;
    const recent = await sql<{ id: string; misconceptionTag: string | null; responseMode: string | null; text: string | null; topic: string; submittedAt: Date | null }[]>`
      select s.id, s.misconception_tag, s.response_mode,
             coalesce(s.edited_transcript, s.typed_explanation, s.raw_transcript) as text,
             t.topic, s.submitted_at
      from spot_checks s
      join memberships m on m.user_id = s.user_id and m.institution_id = ${institutionId} and m.status = 'active'
      join attempt_submissions a on a.id = s.submission_id
      join problem_templates t on t.id = a.template_id
      where s.status in ('submitted', 'reviewed')
      order by s.submitted_at desc nulls last limit 25`;
    const [{ pending }] = await sql<{ pending: number }[]>`
      select count(*)::int as pending from spot_checks s
      join memberships m on m.user_id = s.user_id and m.institution_id = ${institutionId} and m.status = 'active'
      where s.status = 'pending'`;
    return Response.json(
      {
        institutionId,
        pending,
        misconceptions: rows.map((r) => ({ tag: r.misconceptionTag ?? "unflagged", count: r.n, learners: r.learners })),
        recent,
        note: "Spot checks never change a learner's grade automatically.",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  const pending = await sql`
    select s.id, s.submission_id, s.trigger_reason, s.created_at, t.topic, t.title
    from spot_checks s
    join attempt_submissions a on a.id = s.submission_id
    join problem_templates t on t.id = a.template_id
    where s.user_id = ${user.id} and s.status = 'pending'
    order by s.created_at desc limit 10`;
  return Response.json({ pending }, { headers: { "Cache-Control": "no-store" } });
});

/**
 * POST /api/v4/spot-checks  { spotCheckId, responseMode, ... }
 * Stores a voice note (with the student's editable transcript) or 2–3 typed sentences, then asks
 * MODEL_SPOTCHECK for a one-line misconception flag. Never changes the attempt's grade or mastery.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  await rateLimit(`v4-spot:${user.id}`, 60, 60_000);
  const body = Submit.parse(await readJson(req));
  const sql = db();
  const [sc] = await sql<{ id: string; status: string; topic: string; submissionId: string }[]>`
    select s.id, s.status, s.submission_id, t.topic
    from spot_checks s
    join attempt_submissions a on a.id = s.submission_id
    join problem_templates t on t.id = a.template_id
    where s.id = ${body.spotCheckId} and s.user_id = ${user.id}`;
  if (!sc) throw notFound("Spot check not found.");
  if (sc.status !== "pending") throw new HttpError(409, "This spot check was already submitted.", "already_submitted");

  let explanation: string;
  if (body.responseMode === "voice") {
    const d = body.durationSeconds ?? 0;
    if (d > VOICE_MAX_SECONDS + 5) throw badRequest(`Voice notes are ${VOICE_MIN_SECONDS}–${VOICE_MAX_SECONDS} seconds.`);
    explanation = (body.editedTranscript || body.rawTranscript || "").trim();
    if (countMeaningfulWords(explanation) < 5) throw badRequest("Please explain your reasoning in the transcript.");
    const key = termKey();
    // Atomic single-statement increment: parallel submissions cannot race past the 10 voice-note cap.
    const claimed = await sql<{ voiceNotes: number }[]>`
      insert into v4_term_usage (user_id, term_key, voice_notes) values (${user.id}, ${key}, 1)
      on conflict (user_id, term_key) do update set voice_notes = v4_term_usage.voice_notes + 1
        where v4_term_usage.voice_notes < ${TERM_CAP_VOICE_NOTES}
      returning voice_notes`;
    if (!claimed[0]) {
      const cap = checkTermCap({ used: TERM_CAP_VOICE_NOTES, kind: "voice_notes" });
      return Response.json({ error: cap.error, code: "term_cap_reached" }, { status: 429 });
    }
  } else {
    explanation = (body.typedExplanation || "").trim();
    if (countMeaningfulWords(explanation) < MIN_TYPED_WORDS) {
      throw badRequest(`Please write 2–3 sentences (at least ${MIN_TYPED_WORDS} meaningful words).`);
    }
  }

  // Claim the spot check atomically: only one concurrent submission can move it out of 'pending'.
  const [claimedSc] = await sql<{ id: string }[]>`
    update spot_checks set status = 'submitted', submitted_at = now()
    where id = ${sc.id} and user_id = ${user.id} and status = 'pending'
    returning id`;
  if (!claimedSc) throw new HttpError(409, "This spot check was already submitted.", "already_submitted");

  const institutionId = activeMemberships(user)[0]?.institutionId ?? null;
  const flag = aiAllowed(user)
    ? await flagMisconception(user.id, institutionId, explanation, sc.topic)
    : { tag: null, slotVersions: {} as Record<string, string> };

  await sql`
    update spot_checks set
      response_mode = ${body.responseMode},
      raw_transcript = ${body.responseMode === "voice" ? body.rawTranscript || null : null},
      edited_transcript = ${body.responseMode === "voice" ? body.editedTranscript || null : null},
      typed_explanation = ${body.responseMode === "typed" ? explanation : null},
      why_explanation = ${body.whyExplanation || null},
      misconception_tag = ${flag.tag},
      status = 'submitted',
      submitted_at = now()
    where id = ${sc.id}`;
  if (Object.keys(flag.slotVersions).length) {
    await sql`
      update attempt_submissions
      set model_slot_versions = coalesce(model_slot_versions, '{}'::jsonb) || ${sql.json(flag.slotVersions)}
      where id = ${sc.submissionId}`;
  }
  const [grade] = await sql<{ isCorrect: boolean }[]>`select is_correct from attempt_submissions where id = ${sc.submissionId}`;
  return Response.json(
    { id: sc.id, status: "submitted", misconceptionTag: flag.tag, gradeUnchanged: true, isCorrect: grade?.isCorrect ?? null },
    { headers: { "Cache-Control": "no-store" } },
  );
});
