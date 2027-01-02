// Exam integrity watch: what a browser can honestly notice while a student takes a lecturer's exam.
//
// A browser can't see another phone, a second computer or another app, so nothing here can stop every way of getting
// help. What it can do, and what the lecturer sees:
//   record - the exam notes each time the student leaves the exam page (another tab, another app, the phone's home
//            screen) and for how long, and each copy from it and paste into it with its length (never the text);
//   strict - the same, and it also asks for full screen (where the device allows it), blocks copying, cutting,
//            pasting and the right-click menu inside the exam, and counts each full-screen exit;
//   off    - nothing is noted.
// Students are told before they start and see a note during the exam. A class exam records by default; a student's
// own practice exam and anything in a personal library never records.
import { db } from "./db";
import { ensureExamIntegritySchema } from "./schema-0024";

export const INTEGRITY_MODES = ["off", "record", "strict"] as const;
export type IntegrityMode = (typeof INTEGRITY_MODES)[number];
export const INTEGRITY_EVENT_KINDS = ["left", "paste", "copy", "blocked", "fullscreen_exit"] as const;
export type IntegrityEventKind = (typeof INTEGRITY_EVENT_KINDS)[number];

/** One thing the browser noticed. t: seconds since the attempt started; ms: how long away; n: characters copied or pasted; q: question number. */
export interface IntegrityEvent { k: IntegrityEventKind; t: number; ms?: number; n?: number; q?: number }

export interface IntegritySummary {
  mode: IntegrityMode;
  leftCount: number;
  leftMs: number;
  pasteCount: number;
  pasteChars: number;
  copyCount: number;
  blockedCount: number;
  fullscreenExits: number;
  events: IntegrityEvent[];
}

/** Events kept per attempt for the lecturer's timeline; the totals keep counting past it. */
export const MAX_KEPT_EVENTS = 200;
/** Events taken in one request, and in total per attempt (a broken or hostile browser can't fill the database). */
export const MAX_EVENTS_PER_REQUEST = 50;
export const MAX_EVENTS_PER_ATTEMPT = 2000;
/** A blink away shorter than this (a notification, a focus flicker) isn't counted as leaving. */
export const MIN_LEFT_MS = 1500;

export const INTEGRITY_LABEL: Record<IntegrityMode, string> = {
  off: "Integrity watch: off",
  record: "Integrity watch: notes leaving and pasting",
  strict: "Integrity watch: strict (full screen, no copy or paste)",
};

export function isIntegrityMode(v: unknown): v is IntegrityMode {
  return typeof v === "string" && (INTEGRITY_MODES as readonly string[]).includes(v);
}

/** The mode in force for an exam. The exam's own setting wins; a class exam records by default. */
export function resolveIntegrity(opts: { exam?: unknown; personalSpace: boolean; learnerOwn: boolean }): IntegrityMode {
  if (opts.personalSpace || opts.learnerOwn) return "off";
  return isIntegrityMode(opts.exam) ? opts.exam : "record";
}

const int = (v: unknown, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : undefined;
};

/** Cleans what a browser sent: known kinds only, numbers in range, nothing else kept. */
export function cleanEvents(raw: unknown): IntegrityEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: IntegrityEvent[] = [];
  for (const e of raw.slice(0, MAX_EVENTS_PER_REQUEST)) {
    if (!e || typeof e !== "object") continue;
    const r = e as Record<string, unknown>;
    if (!(INTEGRITY_EVENT_KINDS as readonly string[]).includes(String(r.k))) continue;
    const ev: IntegrityEvent = { k: r.k as IntegrityEventKind, t: int(r.t, 7 * 24 * 3600) ?? 0 };
    if (ev.k === "left") {
      const ms = int(r.ms, 24 * 3600_000);
      if (ms === undefined || ms < MIN_LEFT_MS) continue;
      ev.ms = ms;
    }
    if (ev.k === "paste" || ev.k === "copy") ev.n = int(r.n, 1_000_000) ?? 0;
    const q = int(r.q, 1000);
    if (q !== undefined) ev.q = q;
    out.push(ev);
  }
  return out;
}

export function emptySummary(mode: IntegrityMode): IntegritySummary {
  return { mode, leftCount: 0, leftMs: 0, pasteCount: 0, pasteChars: 0, copyCount: 0, blockedCount: 0, fullscreenExits: 0, events: [] };
}

/** Adds events to a summary (pure; the database does the same sums in one statement). */
export function applyEvents(s: IntegritySummary, events: IntegrityEvent[]): IntegritySummary {
  const next = { ...s, events: [...s.events] };
  for (const e of events) {
    if (e.k === "left") { next.leftCount++; next.leftMs += e.ms ?? 0; }
    if (e.k === "paste") { next.pasteCount++; next.pasteChars += e.n ?? 0; }
    if (e.k === "copy") next.copyCount++;
    if (e.k === "blocked") next.blockedCount++;
    if (e.k === "fullscreen_exit") next.fullscreenExits++;
    next.events.push(e);
  }
  next.events = next.events.slice(-MAX_KEPT_EVENTS);
  return next;
}

/** Whether a summary has anything a lecturer may want to look at. */
export function needsLook(s: Pick<IntegritySummary, "leftCount" | "pasteCount" | "copyCount" | "fullscreenExits" | "blockedCount">): boolean {
  return s.leftCount + s.pasteCount + s.copyCount + s.fullscreenExits + s.blockedCount > 0;
}

/**
 * Stores events for an open attempt. The attempt must belong to the student and not be handed in more than a minute
 * ago (the last events are sent as the test is handed in). Returns how many were kept.
 */
export async function recordIntegrityEvents(userId: string, attemptId: string, mode: IntegrityMode, events: IntegrityEvent[]): Promise<number> {
  if (mode === "off" || !events.length) return 0;
  await ensureExamIntegritySchema();
  const sql = db();
  const add = applyEvents(emptySummary(mode), events);
  const rows = await sql<{ n: number }[]>`
    insert into attempt_integrity (attempt_id, mode, left_count, left_ms, paste_count, paste_chars, copy_count, blocked_count, fullscreen_exits, events)
    select a.id, ${mode}, ${add.leftCount}, ${add.leftMs}, ${add.pasteCount}, ${add.pasteChars}, ${add.copyCount}, ${add.blockedCount}, ${add.fullscreenExits}, ${sql.json(add.events as never)}
    from attempts a where a.id = ${attemptId} and a.user_id = ${userId}
      and (a.submitted_at is null or a.submitted_at > now() - interval '1 minute')
    on conflict (attempt_id) do update set
      mode = excluded.mode,
      left_count = attempt_integrity.left_count + excluded.left_count,
      left_ms = attempt_integrity.left_ms + excluded.left_ms,
      paste_count = attempt_integrity.paste_count + excluded.paste_count,
      paste_chars = attempt_integrity.paste_chars + excluded.paste_chars,
      copy_count = attempt_integrity.copy_count + excluded.copy_count,
      blocked_count = attempt_integrity.blocked_count + excluded.blocked_count,
      fullscreen_exits = attempt_integrity.fullscreen_exits + excluded.fullscreen_exits,
      events = (select coalesce(jsonb_agg(e order by i), '[]'::jsonb) from (
        select e, i from jsonb_array_elements(attempt_integrity.events || excluded.events) with ordinality as x(e, i)
        order by i desc limit ${MAX_KEPT_EVENTS}) kept),
      updated_at = now()
    where attempt_integrity.left_count + attempt_integrity.paste_count + attempt_integrity.copy_count + attempt_integrity.blocked_count + attempt_integrity.fullscreen_exits < ${MAX_EVENTS_PER_ATTEMPT}
    returning 1 as n`;
  return rows.length ? events.length : 0;
}

/** The summaries for a set of attempts (the lecturer's class list), keyed by attempt id. */
export async function integrityFor(attemptIds: string[]): Promise<Map<string, IntegritySummary>> {
  const out = new Map<string, IntegritySummary>();
  if (!attemptIds.length) return out;
  await ensureExamIntegritySchema();
  const rows = await db()<(Omit<IntegritySummary, "leftMs"> & { attemptId: string; leftMs: string | number })[]>`
    select attempt_id, mode, left_count, left_ms, paste_count, paste_chars, copy_count, blocked_count, fullscreen_exits, events
    from attempt_integrity where attempt_id = any(${attemptIds}::uuid[])`;
  for (const r of rows) {
    const { attemptId, ...rest } = r;
    out.set(attemptId, { ...rest, leftMs: Number(r.leftMs), mode: isIntegrityMode(r.mode) ? r.mode : "record" });
  }
  return out;
}
