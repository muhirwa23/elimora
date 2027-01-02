// Student data rights: download everything Algojua holds about you, and delete your account.
import { db } from "../db";
import type { Viewer } from "../auth";
import { ensureMemorySchema } from "../memory/schema";
import { ensureOrganisationSchema } from "../onboarding/schema";
import { ensureUserDeletionSchema } from "../schema-0014";
import { HttpError } from "../http";
import { APP_TIME_ZONE } from "../timezone";
import { ensureInvitationsKeepInviterSchema } from "./schema-0017";
import { ensureCodeReviewSchema } from "../schema-0027";
import { ensureDebateSchema } from "../schema-0028";
import { ensureWritingSchema } from "../schema-0026";
import { ensureExamIntegritySchema } from "../schema-0024";

/** How recent the sign-in must be before an account can be deleted. */
export const RECENT_SIGN_IN_MS = 30 * 60 * 1000;

/** Caps for very large accounts, stated in the export itself so nothing is silently missing. */
export const EXPORT_LIMITS = {
  /** Most recent chat messages, across all chats. */
  messages: 20_000,
  /** Most recent memory events (each quiz answer, question asked, lesson check). */
  memoryEvents: 20_000,
  /** Most recent recommendations. */
  recommendations: 5_000,
  /** Characters of page text across all uploaded documents. */
  documentTextChars: 5_000_000,
} as const;

/** Where the export says what each cap means, in words. */
export const EXPORT_LIMIT_NOTE =
  `To keep the file a sensible size, it holds at most the ${EXPORT_LIMITS.messages.toLocaleString("en")} most recent chat messages, ` +
  `the ${EXPORT_LIMITS.memoryEvents.toLocaleString("en")} most recent memory events, the ${EXPORT_LIMITS.recommendations.toLocaleString("en")} most recent ` +
  `recommendations and ${EXPORT_LIMITS.documentTextChars.toLocaleString("en")} characters of document text. Sections that hit a cap say "truncated": true. ` +
  `Write to your institution or the Algojua team for the rest.`;

/** "algojua-my-data-2026-12-31.json", dated in the app's time zone. */
export function exportFileName(now: Date = new Date(), timeZone: string = APP_TIME_ZONE): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return `algojua-my-data-${day}.json`;
}

/** The typed confirmation matches the account's email, ignoring case and surrounding spaces. */
export function confirmMatches(typed: unknown, email: string): boolean {
  return typeof typed === "string" && typed.trim().length > 0 && typed.trim().toLowerCase() === email.trim().toLowerCase();
}

/** The session was started (signed in) recently enough to delete the account. */
export function sessionIsRecent(createdAt: Date | string | null | undefined, now: number = Date.now()): boolean {
  if (!createdAt) return false;
  const t = new Date(createdAt).getTime();
  return Number.isFinite(t) && now - t <= RECENT_SIGN_IN_MS && t <= now + 60_000;
}

/** Keys in audit details that can identify a person. */
const IDENTIFYING_KEY = /^(e-?mails?|name|names|full_?name|contact_?name|guardian_?(name|contact)|phone|ip|ip_?address|user_?agent|reason|message|text|content|query|note|base_?url)$/i;

/** Characters that can sit inside an email address, so a match next to one is part of a longer address. */
const ADDRESS_CHAR = /^[A-Za-z0-9._%+-]$/;

/**
 * The text is this email, or names it as a whole address ("Invite for ana@school.rw"), ignoring case.
 * A longer address that only contains it ("aana@school.rw", "ana@school.rw.com") does not count.
 */
export function holdsEmail(text: string, email: string): boolean {
  const e = email.trim().toLowerCase();
  if (!e) return false;
  const t = text.toLowerCase();
  if (t === e) return true;
  let at = t.indexOf(e);
  while (at >= 0) {
    const before = at === 0 ? "" : t[at - 1];
    const after = t.slice(at + e.length, at + e.length + 2);
    // A dot after it ends the address only when no letter or digit follows ("...rw." at the end of a sentence).
    const continues = after.length > 0 && (after[0] === "." ? /^\.[A-Za-z0-9]/.test(after) : ADDRESS_CHAR.test(after[0]));
    if (!(before && ADDRESS_CHAR.test(before)) && !continues) return true;
    at = t.indexOf(e, at + 1);
  }
  return false;
}

/** A string value that points at the person: their user id, or their email as a whole address. */
function taints(v: unknown, who: { userId: string; email: string }): boolean {
  return typeof v === "string" && (v === who.userId || holdsEmail(v, who.email));
}

/** Somewhere in the audit detail, at any depth, a value is their user id or their email. */
export function detailMentions(detail: unknown, who: { userId: string; email: string }): boolean {
  if (taints(detail, who)) return true;
  if (Array.isArray(detail)) return detail.some((x) => detailMentions(x, who));
  if (detail && typeof detail === "object") return Object.values(detail as Record<string, unknown>).some((x) => detailMentions(x, who));
  return false;
}

/**
 * Removes what identifies the person from an audit detail: identifying keys, and any value that is their user id
 * or their email. Keeps the rest (course ids, roles, counts) so the organisation's record still makes sense.
 */
export function scrubAuditDetail(detail: unknown, who: { userId: string; email: string }): unknown {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.filter((x) => !taints(x, who)).map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (IDENTIFYING_KEY.test(k) || taints(x, who)) continue;
        out[k] = walk(x);
      }
      return out;
    }
    return v;
  };
  const res = walk(detail);
  return res && typeof res === "object" && !Array.isArray(res) ? res : {};
}

/**
 * Staff actions on other people. When the staff member deletes their account, these lines keep who did it (the
 * user id, which no longer leads to a name, plus their role), so the school can still answer "who looked at my
 * child's work?" or "who changed this role?". Lines about the person's own use (sign-up, their export) are
 * anonymised.
 */
export const STAFF_ACTIONS_ON_OTHERS: ReadonlySet<string> = new Set([
  "student.view", "guardian_consent.record", "attempt.mark",
  "member.role", "member.suspended", "member.active", "member.deactivated",
  "report.export", "report.export_courses",
  "course.enrol", "course.unenrol", "course.staff_add", "course.staff_remove",
  "invitation.create", "invitation.cancel",
  "safety.flag_viewed", "safety.flag_handled", "safety.flag_cleared", "safety.tutor_paused", "safety.tutor_unpaused",
  "writing.marked", "writing.reopened",
]);

export const keepsActor = (action: string) => STAFF_ACTIONS_ON_OTHERS.has(action);

/**
 * The same mailbox normalisation as mailboxKey in onboarding/organisations.ts (a test checks they agree), copied
 * here because importing that module from this one makes an import cycle.
 */
export function mailboxOf(email: string): string {
  const [local, domain = ""] = email.toLowerCase().split("@");
  let l = local.split("+")[0];
  if (domain === "gmail.com" || domain === "googlemail.com") l = l.replace(/\./g, "");
  return `${l}@${domain === "googlemail.com" ? "gmail.com" : domain}`;
}

/** Whether a rate-limit key is theirs: one of its ':' parts is their user id, their email or their mailbox. */
export function rateLimitKeyIsTheirs(key: string, who: { userId: string; email: string }): boolean {
  const email = who.email.trim().toLowerCase();
  const mine = new Set([who.userId.toLowerCase(), email, email ? mailboxOf(email) : ""].filter(Boolean));
  return key.toLowerCase().split(":").some((p) => mine.has(p));
}

/** Never leave the database in an export, whatever a future column adds. */
const SECRET_KEY = /^(password|passwordHash|token|accessToken|refreshToken|idToken|secret|apiKey|apiKeyEnc|bytes)$/i;
export function withoutSecrets<T>(v: T): T {
  if (Array.isArray(v)) return v.map(withoutSecrets) as T;
  if (v && typeof v === "object" && !(v instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!SECRET_KEY.test(k)) out[k] = withoutSecrets(x);
    return out as T;
  }
  return v;
}

const omitUser = <T extends Record<string, unknown>>(rows: T[]) =>
  rows.map((r) => {
    const rest = { ...r };
    delete rest.userId;
    return rest;
  });

/** Everything Algojua holds about the viewer, as plain JSON. No password hashes, tokens or other people's data. */
export async function buildExport(user: Viewer, now: Date = new Date()) {
  await Promise.all([ensureMemorySchema(), ensureOrganisationSchema(), ensureExamIntegritySchema()]);
  const sql = db();
  const uid = user.id;

  const [profile] = await sql`
    select id, email, name, email_verified, image, language, plan, birth_year, needs_guardian_consent, guardian_consent_at,
           onboarded_at, pending_code, created_at, updated_at
    from users where id = ${uid}`;

  const signInMethods = await sql`select provider_id, created_at, updated_at from accounts where user_id = ${uid} order by created_at`;
  const sessions = await sql`
    select created_at, updated_at, expires_at, ip_address, user_agent from auth_sessions where user_id = ${uid} order by created_at desc`;

  const memberships = await sql`
    select i.name as organisation, i.kind, m.role, m.status, m.access_source, m.created_at as joined_at
    from memberships m join institutions i on i.id = m.institution_id where m.user_id = ${uid} order by m.created_at`;
  const courses = await sql`
    select s.name as course, i.name as organisation, sm.role, sm.joined_at
    from space_members sm join spaces s on s.id = sm.space_id left join institutions i on i.id = s.institution_id
    where sm.user_id = ${uid} order by sm.joined_at`;
  const groups = await sql`
    select g.name as "group", s.name as course from course_group_members gm
    join course_groups g on g.id = gm.group_id join spaces s on s.id = g.space_id where gm.user_id = ${uid}`;
  const personalLibraries = await sql`
    select name, subject, created_at from spaces where owner_id = ${uid} and kind = 'personal' order by created_at`;

  const consents = await sql`
    select guardian_name, guardian_contact, method, recorded_at from guardian_consents where user_id = ${uid} order by recorded_at`;

  const chatRows = await sql<{ id: string; title: string; course: string; document: string | null; createdAt: Date; updatedAt: Date }[]>`
    select c.id, c.title, s.name as course, d.title as document, c.created_at, c.updated_at
    from chats c join spaces s on s.id = c.space_id left join documents d on d.id = c.document_id
    where c.user_id = ${uid} order by c.created_at`;
  const [{ total: messageTotal }] = await sql<{ total: number }[]>`
    select count(*)::int as total from messages m join chats c on c.id = m.chat_id where c.user_id = ${uid}`;
  const messageRows = await sql<{ chatId: string; role: string; content: string; createdAt: Date }[]>`
    select * from (
      select m.chat_id, m.role, m.content, m.created_at from messages m join chats c on c.id = m.chat_id
      where c.user_id = ${uid} order by m.created_at desc limit ${EXPORT_LIMITS.messages}) x
    order by created_at`;
  const byChat = new Map<string, { role: string; content: string; createdAt: Date }[]>();
  for (const m of messageRows) {
    const list = byChat.get(m.chatId) ?? [];
    list.push({ role: m.role === "user" ? "you" : "tutor", content: m.content, createdAt: m.createdAt });
    byChat.set(m.chatId, list);
  }
  const chats = chatRows.map((c) => ({ title: c.title, course: c.course, document: c.document, createdAt: c.createdAt, updatedAt: c.updatedAt, messages: byChat.get(c.id) ?? [] }));

  const attempts = await sql`
    select coalesce(e.title, st.title) as title, case when a.exam_id is not null then 'exam' else 'practice' end as kind,
           s.name as course, a.started_at, a.submitted_at, a.answers, a.results, a.score, a.max_score,
           case when ai.attempt_id is null then null else jsonb_build_object(
             'leftThePage', ai.left_count, 'secondsAway', round(ai.left_ms / 1000.0), 'pastes', ai.paste_count,
             'charactersPasted', ai.paste_chars, 'copies', ai.copy_count, 'blocked', ai.blocked_count,
             'fullScreenExits', ai.fullscreen_exits, 'events', ai.events) end as integrity_notes
    from attempts a join spaces s on s.id = a.space_id
    left join exams e on e.id = a.exam_id left join study_sets st on st.id = a.set_id
    left join attempt_integrity ai on ai.attempt_id = a.id
    where a.user_id = ${uid} order by a.started_at`;
  const flashcardReviews = await sql`
    select st.title as "set", r.card_no, r.state, r.due_at, r.reps, r.lapses, r.updated_at
    from card_reviews r join study_sets st on st.id = r.set_id where r.user_id = ${uid} order by r.updated_at`;
  const mastery = await sql`
    select s.name as course, m.concept, m.score, m.evidence, m.updated_at
    from mastery m join spaces s on s.id = m.space_id where m.user_id = ${uid} order by s.name, m.concept`;

  const concepts = await sql`
    select s.name as course, lc.* from learner_concepts lc join spaces s on s.id = lc.space_id where lc.user_id = ${uid} order by lc.updated_at`;
  const [{ total: eventTotal }] = await sql<{ total: number }[]>`select count(*)::int as total from learner_events where user_id = ${uid}`;
  const events = await sql`
    select s.name as course, le.* from learner_events le join spaces s on s.id = le.space_id
    where le.user_id = ${uid} order by le.created_at desc limit ${EXPORT_LIMITS.memoryEvents}`;
  const [learnerProfile] = await sql`select * from learner_profiles where user_id = ${uid}`;
  const abilities = await sql`
    select s.name as course, la.* from learner_abilities la join spaces s on s.id = la.space_id where la.user_id = ${uid}`;

  const [{ total: recTotal }] = await sql<{ total: number }[]>`select count(*)::int as total from recommendations where user_id = ${uid}`;
  const recommendations = await sql`
    select s.name as course, r.* from recommendations r join spaces s on s.id = r.space_id
    where r.user_id = ${uid} order by r.created_at desc limit ${EXPORT_LIMITS.recommendations}`;
  const mistakeFix = await sql`
    select s.name as course, x.* from mistake_fix_exercises x join spaces s on s.id = x.space_id where x.user_id = ${uid} order by x.created_at`;

  const highlights = await sql`
    select d.title as document, h.page_no, h.text, h.note, h.color, h.created_at
    from highlights h join documents d on d.id = h.document_id where h.user_id = ${uid} order by h.created_at`;

  const docs = await sql<{ id: string; title: string; kind: string; purpose: string; sourceUrl: string | null; course: string; library: string; createdAt: Date }[]>`
    select d.id, d.title, d.kind, d.purpose, d.source_url, s.name as course, s.kind as library, d.created_at
    from documents d join spaces s on s.id = d.space_id where d.uploaded_by = ${uid} order by d.created_at`;
  let budget = EXPORT_LIMITS.documentTextChars;
  let textTruncated = false;
  const documents = [];
  for (const d of docs) {
    const pages: { page: number; text: string }[] = [];
    if (budget > 0) {
      const rows = await sql<{ pageNo: number; text: string }[]>`
        select page_no, left(text, ${budget}) as text from pages where document_id = ${d.id} order by page_no`;
      for (const p of rows) {
        if (budget <= 0) { textTruncated = true; break; }
        const text = p.text.slice(0, budget);
        if (text.length < p.text.length) textTruncated = true;
        budget -= text.length;
        pages.push({ page: p.pageNo, text });
      }
    } else {
      textTruncated = true;
    }
    documents.push({
      title: d.title, kind: d.kind, purpose: d.purpose, sourceUrl: d.sourceUrl,
      where: d.library === "personal" ? `Your library: ${d.course}` : `Course: ${d.course}`, uploadedAt: d.createdAt, pages,
    });
  }

  await ensureWritingSchema();
  const writing = await sql`
    select t.title as task, s.name as course, w.stage, w.restatement, w.outline, w.body, w.reflection, w.feedback_rounds, w.started_at,
           w.submitted_at, w.late, case when w.marked_at is not null then w.mark end as mark, w.marked_at,
           (select coalesce(json_agg(json_build_object('role', m.role, 'stage', m.stage, 'text', m.content, 'at', m.created_at) order by m.created_at), '[]'::json)
              from writing_messages m where m.work_id = w.id) as coach_conversation,
           (select coalesce(json_agg(json_build_object('kind', e.kind, 'detail', e.detail, 'at', e.created_at) order by e.created_at), '[]'::json)
              from writing_events e where e.work_id = w.id) as writing_record
    from writing_work w join writing_tasks t on t.id = w.task_id join spaces s on s.id = t.space_id where w.user_id = ${uid} order by w.started_at`;

  await ensureCodeReviewSchema();
  const codeReviews = await sql`
    select st.title as lesson, r.step, r.language, r.passed as tests_passed, r.total as tests_total, r.review, r.failing as failed_tests, r.created_at
    from code_reviews r join study_sets st on st.id = r.study_set_id where r.user_id = ${uid} and r.review is not null order by r.created_at`;

  await ensureDebateSchema();
  const debates = await sql`
    select s.name as course, d.motion_text as motion, d.side, d.rounds, d.status, d.turns, d.feedback, d.created_at, d.updated_at
    from debate_sessions d join spaces s on s.id = d.space_id where d.user_id = ${uid} order by d.created_at`;

  const activityDays = await sql`select day::text as day, events from activity_days where user_id = ${uid} order by day`;
  const documentViews = await sql`
    select d.title as document, v.* from document_views v join documents d on d.id = v.document_id where v.user_id = ${uid}`;
  const accountLog = await sql`select action, created_at from audit_log where user_id = ${uid} order by created_at desc limit 1000`;
  const [aiUse] = await sql<{ requests: number }[]>`select count(*)::int as requests from ai_usage where user_id = ${uid}`;

  return withoutSecrets({
    about: "Everything Algojua holds about you, downloaded from your account settings. Passwords and sign-in tokens are never included.",
    exportedAt: now.toISOString(),
    limits: { note: EXPORT_LIMIT_NOTE, ...EXPORT_LIMITS },
    profile,
    signIn: { methods: signInMethods, sessions },
    memberships,
    courses,
    groups,
    personalLibraries,
    guardianConsents: consents,
    chats: { truncated: messageTotal > messageRows.length, totalMessages: messageTotal, items: chats },
    attempts,
    flashcardReviews,
    mastery,
    memory: {
      profile: learnerProfile ? omitUser([learnerProfile])[0] : null,
      concepts: omitUser(concepts),
      events: { truncated: eventTotal > events.length, total: eventTotal, items: omitUser(events) },
      abilities: omitUser(abilities),
    },
    recommendations: { truncated: recTotal > recommendations.length, total: recTotal, items: omitUser(recommendations) },
    mistakeFixExercises: omitUser(mistakeFix),
    writing,
    codeReviews,
    debates,
    highlights,
    documents: { truncated: textTruncated, items: documents },
    activityDays,
    documentViews: omitUser(documentViews),
    accountLog,
    aiRequests: aiUse?.requests ?? 0,
  });
}

/** Why the account can't be deleted yet, or null. */
export async function deletionBlocker(user: Viewer): Promise<string | null> {
  if (user.platformRole === "platform_admin") {
    return "Platform administrator accounts can't be deleted here. Ask another platform administrator to remove your role first.";
  }
  const sole = await db()<{ name: string }[]>`
    select i.name from memberships m join institutions i on i.id = m.institution_id
    where m.user_id = ${user.id} and m.role = 'owner' and m.status = 'active'
      and not exists (select 1 from memberships o where o.institution_id = m.institution_id and o.role = 'owner'
                      and o.status = 'active' and o.user_id <> m.user_id)
    order by i.name`;
  if (sole.length) return soleOwnerMessage(sole.map((s) => s.name));
  return null;
}

export function soleOwnerMessage(names: string[]): string {
  return `You are the only owner of ${names.join(" and ")}. Hand the organisation to another administrator first.`;
}

/** The session was signed in at least this recently. */
export async function sessionCreatedAt(sessionId: string): Promise<Date | null> {
  const [s] = await db()<{ createdAt: Date }[]>`select created_at from auth_sessions where id = ${sessionId}`;
  return s?.createdAt ?? null;
}

/**
 * Deletes the account in one transaction: the user row (cascades and the 0014 trigger remove their personal libraries,
 * chats, attempts, memory, memberships and sessions), then what has no foreign key to the user. Course documents they
 * uploaded stay with the organisation, with uploaded_by cleared; invitations they sent stay, with inviter_id cleared
 * (0017). Throws 403 sole_owner when another owner's deletion left them the only owner. Returns their organisations.
 */
export async function deleteAccount(user: Viewer): Promise<{ institutionIds: string[] }> {
  await Promise.all([ensureUserDeletionSchema(), ensureMemorySchema(), ensureOrganisationSchema(), ensureInvitationsKeepInviterSchema()]);
  const uid = user.id;
  const email = user.email.trim().toLowerCase();
  const who = { userId: uid, email };
  return db().begin(async (tx) => {
    // Two owners deleting at once must not leave an organisation with none. Lock every active owner row of the
    // organisations they own (in one order, so two deletions queue instead of deadlocking), then check again: a
    // deletion that committed first has removed its owner row by the time this one gets the lock.
    const owned = await tx<{ institutionId: string }[]>`
      select institution_id from memberships where user_id = ${uid} and role = 'owner' and status = 'active'`;
    if (owned.length) {
      const ids = [...new Set(owned.map((o) => o.institutionId))];
      await tx`select id from memberships where institution_id = any(${ids}::uuid[]) and role = 'owner' and status = 'active'
        order by institution_id, id for update`;
      const sole = await tx<{ name: string }[]>`
        select i.name from memberships m join institutions i on i.id = m.institution_id
        where m.user_id = ${uid} and m.role = 'owner' and m.status = 'active'
          and not exists (select 1 from memberships o where o.institution_id = m.institution_id and o.role = 'owner'
                          and o.status = 'active' and o.user_id <> m.user_id)
        order by i.name`;
      if (sole.length) throw new HttpError(403, soleOwnerMessage(sole.map((r) => r.name)), "sole_owner");
    }

    const [locked] = await tx<{ email: string }[]>`select email from users where id = ${uid} for update`;
    if (!locked) return { institutionIds: [] };
    const roles = await tx<{ institutionId: string; role: string }[]>`
      select institution_id, role from memberships where user_id = ${uid} order by created_at`;
    const roleIn = new Map(roles.map((r) => [r.institutionId, r.role]));

    // Audit rows. Their staff actions on other people keep who did it, for accountability (see keepsActor). Rows about
    // their own use lose who it was. Other people's rows that name them lose that. The SQL finds candidates; the
    // exact check (whole email address, not a part of a longer one) is detailMentions.
    const rows = await tx<{ id: string; userId: string | null; institutionId: string | null; action: string; detail: unknown }[]>`
      select id, user_id, institution_id, action, detail from audit_log
      where user_id = ${uid} or position(${uid} in detail::text) > 0 or position(${email} in lower(detail::text)) > 0`;
    const changes = rows.flatMap((r) => {
      const mine = r.userId === uid;
      if (!mine && !detailMentions(r.detail, who)) return [];
      const detail = scrubAuditDetail(r.detail, who) as Record<string, unknown>;
      const keep = mine && keepsActor(r.action);
      if (keep) detail.actorRole = (r.institutionId && roleIn.get(r.institutionId)) || "staff";
      return [{ id: Number(r.id), clear: mine && !keep, detail }];
    });
    if (changes.length) {
      await tx`
        update audit_log a set user_id = case when v.clear then null else a.user_id end, detail = v.detail
        from jsonb_to_recordset(${tx.json(changes as never)}::jsonb) as v(id bigint, clear boolean, detail jsonb)
        where a.id = v.id`;
    }

    await tx`delete from users where id = ${uid}`;

    // No foreign key to the user: match their user id or their email exactly, never a part of a longer one.
    const mailbox = mailboxOf(email);
    await tx`delete from mail_outbox where lower(to_email) = ${email}`;
    await tx`delete from invitations where lower(email) = ${email}`;
    await tx`delete from organisation_requests where lower(email) = ${email}`;
    await tx`delete from rate_limits where exists (
      select 1 from unnest(string_to_array(lower(key), ':')) as p(part) where p.part in (${uid}, ${email}, ${mailbox}))`;
    await tx`delete from verifications where position(${uid} in value) > 0 or lower(value) = ${email} or lower(identifier) = ${email}
      or exists (select 1 from unnest(string_to_array(lower(identifier), ':')) as p(part) where p.part in (${uid}, ${email}))`;
    await tx`update ai_usage set user_id = null where user_id = ${uid}`;

    const institutionIds = [...new Set(roles.map((r) => r.institutionId))];
    for (const r of roles) {
      await tx`insert into audit_log (institution_id, user_id, action, detail)
        values (${r.institutionId}, null, 'privacy.account_delete', ${tx.json({ role: r.role })})`;
    }
    await tx`insert into audit_log (institution_id, user_id, action, detail)
      values (null, null, 'privacy.account_delete', ${tx.json({ institutionIds })})`;
    return { institutionIds };
  });
}

/** Set-Cookie values that clear Better Auth's cookies (cookie prefix "elimora"), with and without the __Secure- prefix. */
export function clearedSessionCookies(secure: boolean): string[] {
  const names = ["session_token", "session_data", "dont_remember"];
  const out: string[] = [];
  for (const n of names) {
    out.push(`elimora.${n}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`);
    if (secure) out.push(`__Secure-elimora.${n}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure`);
  }
  return out;
}
