/** Pure helpers for flashcard study sessions (no React, no app imports, so they are easy to test). */

export interface CardProgress {
  cardNo: number;
  dueAt: string;
  reps: number;
  lapses?: number;
}

export type ReviewGrade = "again" | "hard" | "good" | "easy";
export const GRADES: ReviewGrade[] = ["again", "hard", "good", "easy"];

export interface CardCounts {
  /** never studied */
  fresh: number;
  /** studied before and due now */
  due: number;
  /** studied and not due yet */
  learned: number;
}

const time = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
};

/** Latest row per card, ignoring rows for cards that no longer exist. */
function progressMap(total: number, progress: readonly CardProgress[] | undefined) {
  const map = new Map<number, CardProgress>();
  for (const p of progress ?? []) {
    if (p.cardNo >= 0 && p.cardNo < total) map.set(p.cardNo, p);
  }
  return map;
}

export function cardCounts(total: number, progress: readonly CardProgress[] | undefined, now: number = Date.now()): CardCounts {
  const map = progressMap(total, progress);
  let due = 0;
  let learned = 0;
  for (const p of map.values()) {
    if (time(p.dueAt) <= now) due++;
    else learned++;
  }
  return { fresh: total - map.size, due, learned };
}

/**
 * Order of cards for a study session: due cards first (most overdue first), then new cards in deck order.
 * Cards that are not due yet are left out unless `all` is set, in which case they follow, soonest first.
 */
export function studyQueue(total: number, progress: readonly CardProgress[] | undefined, opts: { now?: number; all?: boolean } = {}): number[] {
  const now = opts.now ?? Date.now();
  const map = progressMap(total, progress);
  const due: CardProgress[] = [];
  const later: CardProgress[] = [];
  for (const p of map.values()) (time(p.dueAt) <= now ? due : later).push(p);
  const byDue = (a: CardProgress, b: CardProgress) => time(a.dueAt) - time(b.dueAt) || a.cardNo - b.cardNo;
  due.sort(byDue);
  later.sort(byDue);
  const fresh: number[] = [];
  for (let i = 0; i < total; i++) if (!map.has(i)) fresh.push(i);
  return [...due.map((p) => p.cardNo), ...fresh, ...(opts.all ? later.map((p) => p.cardNo) : [])];
}

/** Merge new due dates (from this session's ratings) into the server's progress rows. */
export function mergeProgress(progress: readonly CardProgress[] | undefined, updates: ReadonlyMap<number, string>): CardProgress[] {
  const out = new Map<number, CardProgress>();
  for (const p of progress ?? []) out.set(p.cardNo, p);
  for (const [cardNo, dueAt] of updates) {
    const old = out.get(cardNo);
    out.set(cardNo, { cardNo, dueAt, reps: (old?.reps ?? 0) + 1, lapses: old?.lapses ?? 0 });
  }
  return [...out.values()];
}

/** A card whose next review falls inside this sitting is shown again before the session ends. */
export const RELEARN_WINDOW_MS = 15 * 60 * 1000;
export function comesBackThisSession(dueIso: string, now: number = Date.now()) {
  return time(dueIso) - now <= RELEARN_WINDOW_MS;
}

/** Friendly "when will I see this again" text, e.g. "in 10 minutes", "tomorrow", "in 3 days". */
export function formatWhen(dueIso: string, now: number = Date.now()): string {
  const ms = time(dueIso) - now;
  if (ms <= 60_000) return "in a minute";
  const min = Math.round(ms / 60_000);
  if (min < 60) return `in ${min} minutes`;
  const hours = Math.round(ms / 3_600_000);
  if (hours < 20) return hours === 1 ? "in an hour" : `in ${hours} hours`;
  const days = Math.round(ms / 86_400_000);
  if (days <= 1) return "tomorrow";
  if (days < 14) return `in ${days} days`;
  if (days < 60) return `in ${Math.round(days / 7)} weeks`;
  if (days < 365) return `in ${Math.round(days / 30)} months`;
  const years = Math.round(days / 365);
  return years === 1 ? "in a year" : `in ${years} years`;
}

/** "3, 4-6" -> [3, 4, 5, 6]. Used by the edit forms. */
export function parsePages(text: string): number[] {
  const out: number[] = [];
  for (const part of text.split(/[,\s]+/)) {
    const m = part.match(/^(\d+)(?:[-–](\d+))?$/);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let p = Math.min(a, b); p <= Math.max(a, b) && out.length < 50; p++) if (p > 0 && !out.includes(p)) out.push(p);
  }
  return out;
}

export const pagesText = (pages: readonly number[] | undefined) => (pages ?? []).join(", ");
