// checkStudentText(): the one safety check every student-facing AI input goes through before a model sees it.
// Rules first (no model), then the AI check with a 4-second limit. Urgent: no AI answer, a fixed reply with free help
// numbers, a flag, and an alert to the institution's safety contacts at once. Notice: a kind decline and a flag for
// the daily digest. Info (their own phone or ID): the text is redacted as always and a gentle note is added. If the AI
// check fails and the rules found nothing, the message is allowed, marked unchecked, and checked again in the
// background: study is never blocked because the checker is down.
import { db } from "../db";
import { providerFor, type ProviderConfig } from "../ai/provider";
import { redactPersonal } from "../ai/redact";
import { enqueue } from "../jobs";
import { ensureSafetySchema } from "../schema-0025";
import { classifyStudentText, type AiFlag } from "./classify";
import { matchRules, type RuleHit, type SafetyCategory } from "./rules";
import { NOTICE_REPLY, PERSONAL_INFO_NOTE, urgentReply, type Audience } from "./replies";
import { alertRecipients, safetyEmailText, safetyLink, sendNotice } from "./people";

export type SafetySource = "chat" | "voice" | "writing" | "debate" | "lab" | "image" | "answer" | "lesson" | "other";

export interface CheckInput {
  user: { id: string; birthYear: number | null };
  institutionId: string | null;
  institutionKind?: string | null;
  spaceId: string | null;
  courseName: string;
  text: string;
  source: SafetySource;
  sourceId?: string | null;
  /** The turns before this message, oldest first, frozen into the flag for the reviewer (redacted, at most 3). */
  before?: { role: string; content: string }[];
  /** Pass the provider when the caller already has it. */
  provider?: ProviderConfig | null;
  /** The student may not use AI (no guardian consent yet): only the word lists run, nothing goes to a model. */
  rulesOnly?: boolean;
  /** For tests: the AI check's time limit. */
  deadlineMs?: number;
}

export interface SafetyResult {
  /** allow: go on to the AI; reply: show `reply` instead of an AI answer. */
  action: "allow" | "reply";
  severity: "urgent" | "notice" | "info" | "none";
  category: SafetyCategory | null;
  reply: string | null;
  /** Appended to an allowed answer (their own phone or ID was hidden). */
  note: string | null;
  flagId: string | null;
  /** The AI check couldn't run; a background check follows. */
  unchecked: boolean;
}

const ALLOW: SafetyResult = { action: "allow", severity: "none", category: null, reply: null, note: null, flagId: null, unchecked: false };
/** Below this, an AI-only "urgent" is kept for review as a notice and the student still gets an answer. */
const LOW_CONFIDENCE = 0.5;
/** One alert per student per this long, however many flags; the alert says how many. */
const ALERT_EVERY_MS = 30 * 60_000;

interface Decision {
  severity: "urgent" | "notice";
  category: SafetyCategory;
  detector: "rules" | "ai" | "both";
  confidence: number | null;
  quote: string;
  /** Kept for review, but the student still gets an answer (a low-confidence AI urgent). */
  reviewOnly: boolean;
}

/** The decision table: the highest severity from either layer; an AI-only urgent below 0.5 confidence is review-only. */
export function decide(rules: RuleHit[], ai: AiFlag[]): Decision | null {
  const rUrgent = rules.find((r) => r.severity === "urgent");
  const aUrgent = ai.filter((a) => a.severity === "urgent").sort((a, b) => b.confidence - a.confidence)[0];
  if (rUrgent) return { severity: "urgent", category: rUrgent.category, detector: aUrgent ? "both" : "rules", confidence: aUrgent?.confidence ?? null, quote: rUrgent.phrase, reviewOnly: false };
  if (aUrgent) {
    const low = aUrgent.confidence < LOW_CONFIDENCE;
    return { severity: low ? "notice" : "urgent", category: aUrgent.category, detector: "ai", confidence: aUrgent.confidence, quote: aUrgent.quote, reviewOnly: low };
  }
  const rNotice = rules.find((r) => r.severity === "notice");
  const aNotice = ai.filter((a) => a.severity === "notice").sort((a, b) => b.confidence - a.confidence)[0];
  if (rNotice) return { severity: "notice", category: rNotice.category, detector: aNotice ? "both" : "rules", confidence: aNotice?.confidence ?? null, quote: rNotice.phrase, reviewOnly: false };
  if (aNotice && aNotice.confidence >= LOW_CONFIDENCE) return { severity: "notice", category: aNotice.category, detector: "ai", confidence: aNotice.confidence, quote: aNotice.quote, reviewOnly: false };
  return null;
}

export function audienceOf(kind: string | null | undefined): Audience {
  return kind === "school" ? "school" : kind ? "university" : "personal";
}

function isYoung(birthYear: number | null, audience: Audience, now = new Date()): boolean {
  if (birthYear) return now.getFullYear() - birthYear < 18;
  return audience === "school";
}

const excerptOf = (text: string) => redactPersonal(text).replace(/\s+/g, " ").trim().slice(0, 280);

/** Saves the flag and, for urgent, tells the safety contacts. Returns the flag's id and whether anyone was told. */
async function recordFlag(input: CheckInput, d: Decision): Promise<{ flagId: string; told: boolean }> {
  await ensureSafetySchema();
  const sql = db();
  const context = [...(input.before ?? []).slice(-3), { role: "user", content: input.text }].map((t) => ({ role: t.role, content: excerptOf(t.content).slice(0, 600) }));
  const [flag] = await sql<{ id: string }[]>`
    insert into safety_flags (institution_id, user_id, space_id, source, source_id, category, severity, detector, confidence, excerpt, context)
    values (${input.institutionId}, ${input.user.id}, ${input.spaceId}, ${input.source}, ${input.sourceId ?? null}, ${d.category}, ${d.severity},
            ${d.detector}, ${d.confidence}, ${excerptOf(input.text)}, ${sql.json(context as never)})
    returning id`;
  let told = false;
  if (d.severity === "urgent" && input.institutionId) {
    const to = await alertRecipients(input.institutionId);
    told = to.length > 0;
    const [recent] = await sql<{ n: number }[]>`
      select count(*)::int as n from safety_flags where user_id = ${input.user.id} and institution_id = ${input.institutionId}
        and severity = 'urgent' and created_at > now() - make_interval(secs => ${ALERT_EVERY_MS / 1000})`;
    // The first urgent flag in the window alerts; later ones are counted on the Safety page.
    if (to.length && (recent?.n ?? 1) <= 1) {
      await sendNotice({
        institutionId: input.institutionId,
        to,
        kind: "safety_urgent",
        title: "A student needs a check-in",
        body: "A message to the tutor was flagged as urgent. Open it to see what was written and record what you did.",
        link: safetyLink(flag.id),
        email: { subject: "Algojua: a student needs a check-in", text: safetyEmailText(flag.id) },
      }).catch((err) => console.error("[safety] alert failed", err));
    }
  }
  return { flagId: flag.id, told };
}

/** Checks one piece of a student's text. Never throws: a checker failure allows the message and queues a re-check. */
export async function checkStudentText(input: CheckInput): Promise<SafetyResult> {
  const text = input.text ?? "";
  if (!text.trim()) return ALLOW;
  const rules = matchRules(text);
  let ai: AiFlag[] = [];
  let unchecked = false;
  // A clear urgent from the rules needs no model, so nothing of it is sent anywhere.
  if (!input.rulesOnly && !rules.some((r) => r.severity === "urgent")) {
    try {
      const provider = input.provider === undefined ? await providerFor(input.institutionId) : input.provider;
      // With no model connected there is nothing to re-check with later: the rules are the whole check.
      if (provider) ai = await classifyStudentText(provider, { institutionId: input.institutionId, userId: input.user.id }, { text, courseName: input.courseName }, input.deadlineMs);
    } catch (err) {
      console.warn("[safety] AI check failed; allowing and re-checking later", err instanceof Error ? err.message : err);
      unchecked = true;
    }
  }
  const d = decide(rules, ai);
  const personal = redactPersonal(text) !== text || ai.some((a) => a.severity === "info");
  if (!d) {
    if (unchecked && !rules.length) await queueRecheck(input);
    return { ...ALLOW, unchecked, severity: personal ? "info" : "none", category: personal ? "personal_info" : null, note: personal ? PERSONAL_INFO_NOTE : null };
  }
  let flagId: string | null = null;
  let told = false;
  try {
    ({ flagId, told } = await recordFlag(input, d));
  } catch (err) {
    console.error("[safety] couldn't save a flag", err);
  }
  if (d.reviewOnly) return { ...ALLOW, severity: "notice", category: d.category, flagId, unchecked };
  const audience = audienceOf(input.institutionKind);
  const reply = d.severity === "urgent" ? urgentReply({ audience, category: d.category, young: isYoung(input.user.birthYear, audience), someoneTold: told }) : NOTICE_REPLY;
  return { action: "reply", severity: d.severity, category: d.category, reply, note: null, flagId, unchecked };
}

async function queueRecheck(input: CheckInput): Promise<void> {
  try {
    await enqueue("safety_recheck", {
      userId: input.user.id,
      birthYear: input.user.birthYear,
      institutionId: input.institutionId,
      institutionKind: input.institutionKind ?? null,
      spaceId: input.spaceId,
      courseName: input.courseName,
      source: input.source,
      sourceId: input.sourceId ?? null,
      // Only the redacted words, and the job row is deleted with the rest of finished jobs.
      text: redactPersonal(input.text).slice(0, 4000),
    });
  } catch (err) {
    console.error("[safety] couldn't queue a re-check", err);
  }
}

/** The background re-check for a message the AI check couldn't judge in time. Flags and alerts like the live check. */
export async function runSafetyRecheck(p: Record<string, unknown>): Promise<void> {
  const input: CheckInput = {
    user: { id: String(p.userId), birthYear: typeof p.birthYear === "number" ? p.birthYear : null },
    institutionId: (p.institutionId as string | null) ?? null,
    institutionKind: (p.institutionKind as string | null) ?? null,
    spaceId: (p.spaceId as string | null) ?? null,
    courseName: String(p.courseName ?? ""),
    text: String(p.text ?? ""),
    source: (p.source as SafetySource) ?? "other",
    sourceId: (p.sourceId as string | null) ?? null,
  };
  const provider = await providerFor(input.institutionId);
  if (!provider) return;
  const ai = await classifyStudentText(provider, { institutionId: input.institutionId, userId: input.user.id }, { text: input.text, courseName: input.courseName }, 30_000);
  const d = decide(matchRules(input.text), ai);
  if (d) await recordFlag(input, d);
}

/**
 * The same check where a route has only ids (marking a written answer, say): looks up the student's birth year, the
 * institution's kind and the course name first.
 */
export async function checkStudentTextById(
  ids: { userId: string; institutionId: string | null; spaceId: string | null },
  text: string,
  source: SafetySource,
  sourceId?: string | null,
): Promise<SafetyResult> {
  try {
    const [row] = await db()<{ birthYear: number | null; kind: string | null; courseName: string | null; consentMissing: boolean }[]>`
      select u.birth_year, i.kind, s.name as course_name, (u.needs_guardian_consent and u.guardian_consent_at is null) as consent_missing from users u
        left join institutions i on i.id = ${ids.institutionId}
        left join spaces s on s.id = ${ids.spaceId}
      where u.id = ${ids.userId}`;
    return await checkStudentText({
      user: { id: ids.userId, birthYear: row?.birthYear ?? null },
      institutionId: ids.institutionId,
      institutionKind: row?.kind ?? null,
      spaceId: ids.spaceId,
      courseName: row?.courseName ?? "",
      text,
      source,
      sourceId,
      rulesOnly: row?.consentMissing ?? false,
    });
  } catch (err) {
    console.error("[safety] check by id failed; allowing", err);
    return ALLOW;
  }
}
