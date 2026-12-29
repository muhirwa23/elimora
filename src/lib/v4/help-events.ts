import { db } from "@/lib/db";
import { verifyInterventionToken, type HelpIntervention, type InterventionTokenPayload } from "./tokens";
import type { Intervention } from "./types";

/**
 * Window (in minutes) during which a walkthrough or worked example on a template marks subsequent
 * attempts on ANY seed of that same template as helped (not cold solo).
 */
export const HELP_WINDOW_MINUTES = 30;
export const HELP_AUDIT_ACTION = "v4_help_delivered";

const RANK: Record<Intervention, number> = {
  none: 0,
  hint: 1,
  walkthrough: 2,
  worked_example: 3,
};

export interface DerivedServerHelp {
  intervention: Intervention;
  hintShown: boolean;
  isomorphicShown: boolean;
  walkthroughViewed: boolean;
  /** True if the learner received help on this seed OR a recent walkthrough/worked example on this template. */
  helped: boolean;
  /** True only if help was recorded specifically for this (templateId, seed). */
  helpedOnThisSeed: boolean;
  token: InterventionTokenPayload | null;
}

/**
 * Record server-delivered help in the existing audit_log table (zero new tables) so that
 * POST /api/v4/grade and POST /api/v4/attempts never rely on client-supplied flags or tokens
 * to know whether a learner viewed a hint, worked example, or walkthrough.
 */
export async function recordHelpEvent(input: {
  userId: string;
  templateId: string;
  seed: number;
  intervention: HelpIntervention;
}): Promise<void> {
  const sql = db();
  await sql`
    insert into audit_log (user_id, action, detail)
    values (
      ${input.userId},
      ${HELP_AUDIT_ACTION},
      ${sql.json({
        templateId: input.templateId,
        seed: input.seed,
        intervention: input.intervention,
      })}
    )`;
}

/**
 * Derive intervention, hintShown, isomorphicShown, walkthroughViewed, and solvedSolo eligibility
 * strictly from server-side records:
 *  1) Prior attempt_submissions on (userId, templateId, seed) or recent walkthrough/worked_example
 *     on (userId, templateId) within HELP_WINDOW_MINUTES.
 *  2) Server-written audit_log help events (v4_help_delivered) on (userId, templateId, seed) or
 *     recent walkthrough/worked_example on (userId, templateId) within HELP_WINDOW_MINUTES.
 *  3) An optional server-signed interventionToken (only upgrades help, never downgrades).
 */
export async function deriveServerHelp(input: {
  userId: string;
  templateId: string;
  seed: number;
  proctored?: boolean;
  interventionToken?: string | null;
}): Promise<DerivedServerHelp> {
  if (input.proctored) {
    return {
      intervention: "none",
      hintShown: false,
      isomorphicShown: false,
      walkthroughViewed: false,
      helped: false,
      helpedOnThisSeed: false,
      token: null,
    };
  }

  const sql = db();
  const token = input.interventionToken
    ? verifyInterventionToken(input.interventionToken, { userId: input.userId, templateId: input.templateId })
    : null;

  const priorAttempts = await sql<{
    seed: number;
    intervention: Intervention;
    hintShown: boolean;
    isomorphicShown: boolean;
    walkthroughViewed: boolean;
  }[]>`
    select seed, intervention, hint_shown, isomorphic_shown, walkthrough_viewed
    from attempt_submissions
    where user_id = ${input.userId}
      and template_id = ${input.templateId}
      and quiz_id is null
      and (
        seed = ${input.seed}
        or (
          created_at > now() - make_interval(mins => ${HELP_WINDOW_MINUTES})
          and (
            walkthrough_viewed = true
            or isomorphic_shown = true
            or intervention in ('walkthrough', 'worked_example')
          )
        )
      )`;

  const auditEvents = await sql<{
    seed: number | null;
    intervention: string | null;
  }[]>`
    select
      case when (detail->>'seed') ~ '^[0-9]+$' then (detail->>'seed')::int else null end as seed,
      detail->>'intervention' as intervention
    from audit_log
    where user_id = ${input.userId}
      and action = ${HELP_AUDIT_ACTION}
      and detail->>'templateId' = ${input.templateId}
      and (
        (detail->>'seed') = ${String(input.seed)}
        or (
          created_at > now() - make_interval(mins => ${HELP_WINDOW_MINUTES})
          and detail->>'intervention' in ('walkthrough', 'worked_example')
        )
      )`;

  let intervention: Intervention = "none";
  let hintShown = false;
  let isomorphicShown = false;
  let walkthroughViewed = false;
  let helpedOnThisSeed = false;

  const apply = (iv: Intervention, sameSeed: boolean, flags?: { hint?: boolean; iso?: boolean; wt?: boolean }) => {
    if (RANK[iv] > RANK[intervention]) intervention = iv;
    if (sameSeed && (iv === "hint" || flags?.hint)) {
      hintShown = true;
      helpedOnThisSeed = true;
    }
    if (iv === "worked_example" || flags?.iso) {
      isomorphicShown = true;
      if (sameSeed) helpedOnThisSeed = true;
    }
    if (iv === "walkthrough" || flags?.wt) {
      walkthroughViewed = true;
      if (sameSeed) helpedOnThisSeed = true;
    }
    if (sameSeed && iv !== "none") helpedOnThisSeed = true;
  };

  for (const p of priorAttempts) {
    const sameSeed = p.seed === input.seed;
    apply(p.intervention, sameSeed, {
      hint: p.hintShown,
      iso: p.isomorphicShown,
      wt: p.walkthroughViewed,
    });
  }

  for (const ev of auditEvents) {
    const iv = ev.intervention;
    if (iv === "hint" || iv === "walkthrough" || iv === "worked_example") {
      apply(iv, ev.seed === input.seed);
    }
  }

  if (token) {
    apply(token.intervention, token.seed === input.seed);
  }

  if (isomorphicShown && RANK.worked_example > RANK[intervention]) intervention = "worked_example";
  else if (walkthroughViewed && RANK.walkthrough > RANK[intervention]) intervention = "walkthrough";
  else if (hintShown && RANK.hint > RANK[intervention]) intervention = "hint";

  const helped = intervention !== "none" || hintShown || isomorphicShown || walkthroughViewed;
  return {
    intervention,
    hintShown,
    isomorphicShown,
    walkthroughViewed,
    helped,
    helpedOnThisSeed,
    token,
  };
}
