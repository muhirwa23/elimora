import { db } from "./db";
import { enqueue } from "./jobs";
import { KIND_LABEL, type StudyKind } from "./study/schemas";
import { ensureSetupSchema } from "./schema-0019";
import { departmentKeySql } from "./department-scope";
import { ensureDepartmentHeadsSchema } from "./schema-0021";

/**
 * Course set-up: a lecturer's material can be got ready for students as soon as it is read (a whiteboard lesson,
 * a quiz and flashcards, made in the lecturer's name and so approved), and the time that takes is measured.
 * Each set is an AI call, so it happens only when the lecturer asked for it.
 */

/** The study sets that make a material "ready for students" (the ones adaptive learning picks lessons from). */
export const PREPARE_KINDS = ["whiteboard", "quiz", "flashcards"] as const;
export type PrepareKind = (typeof PREPARE_KINDS)[number];

/** The course set-up target: material ready for students within this long of its upload. */
export const SETUP_TARGET_MS = 15 * 60_000;

export interface PrepareChoice {
  spaceKind: "class" | "personal";
  access: "manage" | "contribute" | "learn";
  purpose: "material" | "past_paper" | "syllabus";
  /** The uploader may have their work sent to an AI model (aiAllowed). */
  aiAllowed: boolean;
  /** The lecturer left "Get it ready for students" ticked. */
  requested: boolean;
}

/**
 * Whether an upload is got ready for students once it is read: only a course lecturer's class material, when
 * they asked, and when their work may go to the AI. Never a student's upload, a personal library, a syllabus or
 * a past paper.
 */
export function shouldPrepareOnUpload(c: PrepareChoice): boolean {
  return c.requested && c.aiAllowed && c.spaceKind === "class" && c.access === "manage" && c.purpose === "material";
}

/** Reads the upload's choice: a form field or JSON value of true/"1"/"on"/"true". Missing means no. */
export function parsePrepareFlag(v: unknown): boolean {
  return v === true || v === "1" || v === "on" || v === "true";
}

type When = Date | string | null | undefined;
const ms = (w: When): number | null => {
  if (w === null || w === undefined) return null;
  const t = (w instanceof Date ? w : new Date(w)).getTime();
  return Number.isFinite(t) ? t : null;
};

/** stuck: queued or running for longer than SETUP_STUCK_MS, so its worker has most likely died. */
export type SetState = "ready" | "making" | "stuck" | "none" | "failed";

/** A set still being made after this long is shown as stuck (with "Prepare now" again) and no longer polled for. */
export const SETUP_STUCK_MS = 10 * 60_000;

/** A queued or running set that has not moved for SETUP_STUCK_MS. Other statuses are never stuck. */
export function isStuck(status: string, updatedAt: Date | string | null | undefined, now: number = Date.now()): boolean {
  if (status !== "queued" && status !== "running") return false;
  const t = ms(updatedAt);
  return t !== null && now - t > SETUP_STUCK_MS;
}

/**
 * One kind's state from its sets: any ready one wins, then one being made, then a stuck one, then a failed one.
 * Pass "stuck" for a set that isStuck.
 */
export function kindState(statuses: readonly string[]): SetState {
  if (statuses.includes("ready")) return "ready";
  if (statuses.some((s) => s === "queued" || s === "running")) return "making";
  if (statuses.includes("stuck")) return "stuck";
  if (statuses.includes("failed")) return "failed";
  return "none";
}

/** The kinds still to be made: none yet, stuck, or only failed ones. */
export function missingKinds(states: Record<PrepareKind, SetState>): PrepareKind[] {
  return PREPARE_KINDS.filter((k) => states[k] === "none" || states[k] === "failed" || states[k] === "stuck");
}

/**
 * Time to ready: from the upload to the moment the material and all three of its sets were ready. Null while
 * any of them is not ready yet (or was never timed).
 */
export function timeToReadyMs(doc: { createdAt: When; readyAt: When }, firstReady: Partial<Record<PrepareKind, When>>): number | null {
  const start = ms(doc.createdAt);
  const times = [ms(doc.readyAt), ...PREPARE_KINDS.map((k) => ms(firstReady[k]))];
  if (start === null || times.some((t) => t === null)) return null;
  return Math.max(0, Math.max(...(times as number[])) - start);
}

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * A document's default study set of one kind, made once and shared. Under a lock per document and kind, so a
 * student's click and the lecturer's preparation never make two. Returns the set and whether it is new (the
 * caller then queues its job).
 * - approveNew: a new set is approved (made by the lecturer, or in a personal library).
 * - approveExisting: an existing unapproved set with default options is approved too (the lecturer asked for it).
 * - anyOptions: reuse any set of the kind, whatever its options (what a student's click has always done);
 *   otherwise only one made with default options.
 */
export async function claimDefaultSet(o: {
  spaceId: string;
  documentId: string;
  kind: string;
  userId: string;
  approveNew: boolean;
  approveExisting?: boolean;
  anyOptions?: boolean;
  /** A student in a class: reuse only a checked set or one of their own, never a classmate's unchecked one. */
  learnerUserId?: string;
}): Promise<{ id: string; created: boolean }> {
  return db().begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${`study-set:${o.documentId}:${o.kind}`}, 0))`;
    const [existing] = await tx<{ id: string; approvedAt: Date | null; options: Record<string, unknown> }[]>`
      select id, approved_at, options from study_sets
      where document_id = ${o.documentId} and kind = ${o.kind} and status <> 'failed'
        and (${o.anyOptions === true} or options = '{}'::jsonb)
        and (${!o.learnerUserId} or approved_at is not null or created_by = ${o.learnerUserId ?? null})
      order by created_at desc limit 1`;
    if (existing) {
      if (o.approveExisting && !existing.approvedAt && Object.keys(existing.options ?? {}).length === 0) {
        await tx`update study_sets set approved_at = now(), approved_by = ${o.userId} where id = ${existing.id} and approved_at is null`;
      }
      return { id: existing.id, created: false };
    }
    const [set] = await tx<{ id: string }[]>`
      insert into study_sets (space_id, document_id, kind, title, options, created_by, approved_at, approved_by)
      values (${o.spaceId}, ${o.documentId}, ${o.kind}, ${KIND_LABEL[o.kind as StudyKind] ?? o.kind}, '{}'::jsonb, ${o.userId},
              ${o.approveNew ? new Date() : null}, ${o.approveNew ? o.userId : null})
      returning id`;
    return { id: set.id, created: true };
  });
}

/**
 * Queues the lesson, quiz and flashcards a material still lacks, in the lecturer's name (approved). Sets that
 * exist or are being made are reused, failed ones are made again. Returns the kinds queued. The caller kicks
 * the job runner when it is not one itself.
 */
export async function prepareDocument(documentId: string, userId: string): Promise<PrepareKind[]> {
  const sql = db();
  const [doc] = await sql<{ spaceId: string; status: string; purpose: string; spaceKind: string }[]>`
    select d.space_id, d.status, d.purpose, s.kind as space_kind from documents d join spaces s on s.id = d.space_id where d.id = ${documentId}`;
  if (!doc || doc.status !== "ready" || doc.purpose !== "material" || doc.spaceKind !== "class") return [];
  await expireStuckSets(documentId);
  const queued: PrepareKind[] = [];
  for (const kind of PREPARE_KINDS) {
    const set = await claimDefaultSet({ spaceId: doc.spaceId, documentId, kind, userId, approveNew: true, approveExisting: true });
    if (set.created) {
      await enqueue("study_set", { setId: set.id });
      queued.push(kind);
    }
  }
  return queued;
}

/**
 * Marks this material's default lesson, quiz and flashcards that are stuck (see SETUP_STUCK_MS) as failed, with
 * their jobs, so they are made again instead of reused. Returns how many it marked.
 */
export async function expireStuckSets(documentId: string): Promise<number> {
  await ensureSetupSchema(); // jobs.finished_at
  const sql = db();
  const rows = await sql<{ id: string }[]>`
    update study_sets set status = 'failed', error = 'Making this took too long. Please try again.', updated_at = now()
    where document_id = ${documentId} and kind in ${sql(PREPARE_KINDS as unknown as string[])} and status in ('queued', 'running')
      and updated_at < now() - make_interval(secs => ${SETUP_STUCK_MS / 1000})
    returning id`;
  if (!rows.length) return 0;
  await sql`update jobs set status = 'failed', finished_at = now(), last_error = 'expired: took too long'
    where kind = 'study_set' and payload->>'setId' = any(${rows.map((r) => r.id)}) and status in ('queued', 'running')`;
  return rows.length;
}

/**
 * Records that a lecturer wants this material got ready. Done at upload (onUpload, which times it) or with
 * "Prepare now" on a material still being read; the sets are made once it is read.
 */
export async function requestPrepare(documentId: string, userId: string, onUpload: boolean): Promise<void> {
  await ensureSetupSchema();
  await db()`update documents set prepare_by = ${userId}, prepare_on_upload = prepare_on_upload or ${onUpload} where id = ${documentId}`;
}

/**
 * Called when a document has just been read: notes the time, and queues its preparation when a lecturer asked
 * for it. aiOk: the uploader's work may go to the AI. The preparer must be allowed too, and must still manage
 * the course (a lecturer since removed doesn't get sets made in their name). Never throws: reading succeeded.
 */
export async function afterIngestReady(documentId: string, aiOk: boolean): Promise<void> {
  try {
    await ensureSetupSchema();
    const sql = db();
    const [doc] = await sql<{ prepareBy: string | null }[]>`
      update documents set ready_at = coalesce(ready_at, now()) where id = ${documentId} returning prepare_by`;
    if (!doc?.prepareBy || !aiOk) return;
    await ensureDepartmentHeadsSchema();
    const [preparer] = await sql<{ ok: boolean }[]>`
      select (not u.needs_guardian_consent or u.guardian_consent_at is not null) and exists (
        select 1 from memberships m join spaces s on s.institution_id = m.institution_id
        where s.id = d.space_id and m.user_id = u.id and m.status = 'active' and (
          m.role in ('owner', 'admin', 'course_admin')
          -- A head of department: only for their department's courses (canManageAnyCourse's rule); one with no
          -- department reaches every course.
          or (m.role = 'coordinator' and (coalesce(${departmentKeySql("m")}, '') = '' or ${departmentKeySql("m")} = ${departmentKeySql("s")}))
          or (m.role <> 'student' and exists (select 1 from space_members sm where sm.space_id = d.space_id and sm.user_id = u.id and sm.role = 'lecturer')))
      ) as ok
      from users u, documents d where u.id = ${doc.prepareBy} and d.id = ${documentId}`;
    if (!preparer?.ok) return;
    await prepareDocument(documentId, doc.prepareBy);
  } catch (err) {
    console.error("[setup] preparing after reading failed", err instanceof Error ? err.message : err);
  }
}

export interface MaterialReadiness {
  id: string;
  title: string;
  kind: string;
  status: "queued" | "processing" | "ready" | "failed";
  error: string | null;
  visibility: string;
  createdAt: string;
  /** Lecturer asked to get it ready at upload. */
  preparedOnUpload: boolean;
  sets: Record<PrepareKind, { state: SetState; approved: boolean; error: string | null }>;
  /** All three sets ready. */
  ready: boolean;
  timeToReadyMs: number | null;
}

export interface CourseReadiness {
  materials: { count: number; read: number; reading: number; failed: number; items: MaterialReadiness[] };
  prepared: { ready: number; making: number; total: number };
  exam: { made: number; shared: number };
  students: { joined: number; joinCode: string | null };
  timing: { latestMs: number | null; latestTitle: string | null; latestWaiting: boolean; medianMs: number | null; timed: number; targetMs: number };
  /** Something is still being read or made (not stuck): the page polls. */
  busy: boolean;
}

/** Everything the set-up checklist shows for one course. */
export async function courseReadiness(spaceId: string, joinCode: string | null): Promise<CourseReadiness> {
  await ensureSetupSchema();
  const sql = db();
  const docs = await sql<
    { id: string; title: string; kind: string; purpose: string; status: MaterialReadiness["status"]; error: string | null; visibility: string; createdAt: Date; readyAt: Date | null; prepareOnUpload: boolean }[]
  >`select id, title, kind, purpose, status, error, visibility, created_at, ready_at, prepare_on_upload
    from documents where space_id = ${spaceId} order by created_at desc`;
  const sets = await sql<{ documentId: string; kind: PrepareKind; status: string; approved: boolean; error: string | null; firstReady: Date | null; updatedAt: Date | null }[]>`
    select document_id, kind, status, approved_at is not null as approved, error, ready_at as first_ready, updated_at
    from study_sets where space_id = ${spaceId} and kind in ${sql(PREPARE_KINDS as unknown as string[])} and document_id is not null
    order by created_at desc`;
  const [exam] = await sql<{ made: number; shared: number }[]>`
    select count(*) filter (where status = 'ready')::int as made, count(*) filter (where status = 'ready' and published)::int as shared
    from exams e where e.space_id = ${spaceId}
      and not exists (select 1 from space_members sm where sm.space_id = e.space_id and sm.user_id = e.created_by and sm.role = 'student')`;
  const [students] = await sql<{ n: number }[]>`select count(*)::int as n from space_members where space_id = ${spaceId} and role = 'student'`;

  const now = Date.now();
  // A set making for too long has most likely lost its worker: shown as stuck, and not polled for.
  for (const s of sets) if (isStuck(s.status, s.updatedAt, now)) s.status = "stuck";
  const bySet = new Map<string, (typeof sets)[number][]>();
  for (const s of sets) {
    const key = `${s.documentId}:${s.kind}`;
    bySet.set(key, [...(bySet.get(key) ?? []), s]);
  }
  const items: MaterialReadiness[] = [];
  for (const d of docs.filter((x) => x.purpose === "material")) {
    const entry = {} as MaterialReadiness["sets"];
    const firstReady: Partial<Record<PrepareKind, Date | null>> = {};
    for (const k of PREPARE_KINDS) {
      const list = bySet.get(`${d.id}:${k}`) ?? [];
      const state = kindState(list.map((s) => s.status));
      const readyTimes = list.map((s) => s.firstReady?.getTime()).filter((t): t is number => typeof t === "number");
      firstReady[k] = readyTimes.length ? new Date(Math.min(...readyTimes)) : null;
      entry[k] = {
        state,
        approved: list.some((s) => s.status === "ready" && s.approved),
        error:
          state === "failed" ? (list.find((s) => s.status === "failed")?.error ?? null)
          : state === "stuck" ? "This is taking much longer than it should. Press Prepare now to try again."
          : null,
      };
    }
    items.push({
      id: d.id,
      title: d.title,
      kind: d.kind,
      status: d.status,
      error: d.status === "failed" ? d.error : null,
      visibility: d.visibility,
      createdAt: d.createdAt.toISOString(),
      preparedOnUpload: d.prepareOnUpload,
      sets: entry,
      ready: d.status === "ready" && PREPARE_KINDS.every((k) => entry[k].state === "ready"),
      timeToReadyMs: d.prepareOnUpload ? timeToReadyMs(d, firstReady) : null,
    });
  }
  const timed = items.filter((i) => i.timeToReadyMs !== null).map((i) => i.timeToReadyMs as number);
  const latest = items.find((i) => i.preparedOnUpload);
  const settled = (i: MaterialReadiness) => i.status === "failed" || (i.status === "ready" && PREPARE_KINDS.every((k) => i.sets[k].state !== "making"));
  return {
    materials: {
      count: docs.length,
      read: docs.filter((d) => d.status === "ready").length,
      reading: docs.filter((d) => d.status === "queued" || d.status === "processing").length,
      failed: docs.filter((d) => d.status === "failed").length,
      items,
    },
    prepared: {
      ready: items.filter((i) => i.ready).length,
      making: items.filter((i) => PREPARE_KINDS.some((k) => i.sets[k].state === "making")).length,
      total: items.length,
    },
    exam: { made: exam?.made ?? 0, shared: exam?.shared ?? 0 },
    students: { joined: students?.n ?? 0, joinCode },
    timing: {
      latestMs: latest?.timeToReadyMs ?? null,
      latestTitle: latest?.title ?? null,
      latestWaiting: !!latest && latest.timeToReadyMs === null && !settled(latest),
      medianMs: median(timed),
      timed: timed.length,
      targetMs: SETUP_TARGET_MS,
    },
    busy: docs.some((d) => d.status === "queued" || d.status === "processing") || items.some((i) => PREPARE_KINDS.some((k) => i.sets[k].state === "making")),
  };
}

/** Median time to ready across all courses over the last `days` days (the team console's number). */
export async function platformSetupTimes(days = 30): Promise<{ medianMs: number | null; timed: number; withinTarget: number; targetMs: number }> {
  await ensureSetupSchema();
  const rows = await db()<{ ms: number | null }[]>`
    select (extract(epoch from (greatest(d.ready_at, w.t, q.t, f.t) - d.created_at)) * 1000)::bigint as ms
    from documents d
    cross join lateral (select min(ready_at) as t from study_sets where document_id = d.id and kind = 'whiteboard') w
    cross join lateral (select min(ready_at) as t from study_sets where document_id = d.id and kind = 'quiz') q
    cross join lateral (select min(ready_at) as t from study_sets where document_id = d.id and kind = 'flashcards') f
    where d.prepare_on_upload and d.created_at > now() - make_interval(days => ${days})
      and d.ready_at is not null and w.t is not null and q.t is not null and f.t is not null`;
  const values = rows.map((r) => Number(r.ms)).filter((n) => Number.isFinite(n));
  return { medianMs: median(values), timed: values.length, withinTarget: values.filter((v) => v <= SETUP_TARGET_MS).length, targetMs: SETUP_TARGET_MS };
}
