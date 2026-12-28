import { db } from "@/lib/db";
import { activeMemberships, type Viewer } from "@/lib/auth";
import { STAFF_ROLES } from "@/lib/identity/permissions";
import type { TemplateSummary } from "./types";

/**
 * Load a template only if this viewer may see it:
 * Tier-A Algojua IP and public NESA templates are shared; a private upload is visible
 * only to members of the institution that uploaded it; a personal upload (learner-owned custom
 * study list / private upload, routing only) is visible only to the learner who owns it.
 */
export async function loadVisibleTemplate(user: Viewer, id: string): Promise<TemplateSummary | null> {
  if (!id || id.length > 200) return null;
  const institutionIds = activeMemberships(user).map((m) => m.institutionId);
  const [row] = await db()<TemplateSummary[]>`
    select id, syllabus_code, subject, topic, title, tier, institution_id, owner_user_id, template_key, difficulty,
           method_tags, is_proof, track_tags, unverified_track_tags
    from problem_templates
    where id = ${id}
      and (tier in ('algojua_ip', 'nesa_public')
           or (tier = 'private_upload' and institution_id = any(${institutionIds}::uuid[]))
           or (tier = 'personal_upload' and owner_user_id = ${user.id}))`;
  return row ?? null;
}

export interface ListTemplatesOptions {
  /** Keep templates carrying this track slug in track_tags, or in unverified_track_tags (regional, pending review). */
  track?: string | null;
}

const TRACK_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isValidTrackSlug(track: string): boolean {
  return TRACK_RE.test(track);
}

export async function listVisibleTemplates(user: Viewer, opts: ListTemplatesOptions = {}): Promise<TemplateSummary[]> {
  const institutionIds = activeMemberships(user).map((m) => m.institutionId);
  const track = opts.track?.trim() || null;
  return db()<TemplateSummary[]>`
    select id, syllabus_code, subject, topic, title, tier, institution_id, owner_user_id, template_key, difficulty,
           method_tags, is_proof, track_tags, unverified_track_tags
    from problem_templates
    where (tier in ('algojua_ip', 'nesa_public')
           or (tier = 'private_upload' and institution_id = any(${institutionIds}::uuid[]))
           or (tier = 'personal_upload' and owner_user_id = ${user.id}))
      and (${track}::text is null or ${track}::text = any(track_tags) or ${track}::text = any(unverified_track_tags))
    order by subject, syllabus_code, id`;
}

export interface OpenProctoredQuiz {
  id: string;
  institutionId: string | null;
  syllabusCodes: string[];
  seed: number | null;
}

/**
 * Computer-lab proctored quizzes (mode lab_ai_off) that are open right now for this learner:
 * (opens_at is null or opens_at <= now) and (closes_at is null or closes_at >= now), belonging to an
 * institution where the learner is an active non-staff member. Staff are never treated as quiz takers.
 * With templateId, only quizzes whose syllabus_codes include that template's syllabus code are returned.
 */
export async function openProctoredQuizzesFor(userId: string, templateId?: string | null): Promise<OpenProctoredQuiz[]> {
  if (!userId) return [];
  return db()<OpenProctoredQuiz[]>`
    select q.id, q.institution_id, q.syllabus_codes, q.seed
    from v4_proctored_quizzes q
    join memberships m on m.institution_id = q.institution_id and m.user_id = ${userId} and m.status = 'active'
    where q.mode = 'lab_ai_off'
      and not (m.role = any(${STAFF_ROLES as string[]}::text[]))
      and (q.opens_at is null or q.opens_at <= now())
      and (q.closes_at is null or q.closes_at >= now())
      and (${templateId ?? null}::text is null or exists (
        select 1 from problem_templates t
        where t.id = ${templateId ?? null} and t.syllabus_code = any(q.syllabus_codes)))
    order by q.created_at desc`;
}

/** True when the learner currently has an open proctored lab quiz (optionally one covering templateId). */
export async function hasOpenProctoredQuiz(userId: string, templateId?: string | null): Promise<boolean> {
  const rows = await openProctoredQuizzesFor(userId, templateId);
  return rows.length > 0;
}
