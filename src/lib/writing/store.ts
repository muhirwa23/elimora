// Writing tasks and students' work in the database: who may open what, autosave with the same "an older save never
// overwrites a newer one" rule as exam answers, saved versions (gzip, thinned past 60), and the process events.
import { gunzipSync, gzipSync } from "node:zlib";
import { db } from "../db";
import type { Viewer } from "../auth";
import { spaceAccess, type SpaceAccess, type SpaceRow } from "../access";
import { notFound } from "../http";
import { ensureWritingSchema } from "../schema-0026";
import { addStageSeconds, pastedFromOwn, versionsToDrop, wordCount, outlineText, type CoachLevel, type OutlinePoint, type Stage, type TaskKind } from "./text";
import type { RubricCriterion } from "./coach";

export interface TaskRow {
  id: string;
  spaceId: string;
  title: string;
  instructions: string;
  kind: TaskKind;
  minWords: number | null;
  maxWords: number | null;
  dueAt: Date | null;
  coachLevel: CoachLevel;
  rubric: RubricCriterion[];
  sourceDocumentIds: string[];
  published: boolean;
  closed: boolean;
  createdAt: Date;
}

export interface WorkRow {
  id: string;
  taskId: string;
  userId: string;
  stage: Stage;
  restatement: string | null;
  outline: OutlinePoint[] | null;
  body: string;
  reflection: string | null;
  feedbackRounds: number;
  stageSeconds: Record<string, number>;
  sessions: number;
  rev: number;
  saveDevice: string | null;
  saveSeq: string | null;
  savedAt: Date | null;
  startedAt: Date;
  submittedAt: Date | null;
  late: boolean;
  reopenedAt: Date | null;
  mark: { criteria?: Record<string, { level?: string; comment?: string }>; comment?: string; score?: number | null } | null;
  markedAt: Date | null;
}

/** A task and the person's access to its course. A student sees only a published task of a course they're in. */
export async function taskAccess(user: Viewer, taskId: string): Promise<{ task: TaskRow; space: SpaceRow; access: SpaceAccess }> {
  if (!/^[0-9a-f-]{36}$/i.test(taskId)) throw notFound("Writing task not found.");
  await ensureWritingSchema();
  const [task] = await db()<TaskRow[]>`select * from writing_tasks where id = ${taskId}`;
  if (!task) throw notFound("Writing task not found.");
  const { space, access } = await spaceAccess(user, task.spaceId);
  if (access !== "manage" && !task.published) throw notFound("Writing task not found.");
  return { task, space, access };
}

export async function workFor(taskId: string, userId: string, create: boolean): Promise<WorkRow | null> {
  const sql = db();
  const [w] = await sql<WorkRow[]>`select *, save_seq::text as save_seq from writing_work where task_id = ${taskId} and user_id = ${userId}`;
  if (w || !create) return w ?? null;
  const [made] = await sql<WorkRow[]>`insert into writing_work (task_id, user_id) values (${taskId}, ${userId})
    on conflict (task_id, user_id) do update set task_id = excluded.task_id returning *, save_seq::text as save_seq`;
  return made;
}

export interface SaveInput {
  stage?: Exclude<Stage, "submitted">;
  restatement?: string | null;
  outline?: OutlinePoint[] | null;
  body?: string;
  reflection?: string | null;
  device: string;
  seq: number;
  /** The revision this browser last loaded or saved. A save from another browser since then wins. */
  baseRev: number;
  seconds?: number;
  newSession?: boolean;
  pastes?: { words: number; preview: string; text?: string }[];
}

export type SaveOutcome = { ok: true; rev: number } | { ok: false; reason: "stale" | "conflict" | "submitted"; work?: WorkRow };

/** Autosave. Same page: a save numbered no higher than the last is older and skipped. A save based on an older
 * revision than the server's: refused as a conflict, so the page reloads instead of writing over newer text. */
export async function saveWork(work: WorkRow, input: SaveInput): Promise<SaveOutcome> {
  const sql = db();
  if (work.submittedAt) return { ok: false, reason: "submitted" };
  const sameDevice = work.saveDevice === input.device;
  if (sameDevice && work.saveSeq !== null && Number(work.saveSeq) >= input.seq) return { ok: false, reason: "stale" };
  // Any save made from text older than the server's is a conflict, from this browser tab or another, so nothing
  // written elsewhere (another device, another tab, a save that went through but whose answer was lost) is overwritten.
  if (work.saveDevice !== null && input.baseRev < work.rev) return { ok: false, reason: "conflict", work };
  const stage = input.stage ?? (work.stage === "submitted" ? "feedback" : work.stage);
  const body = input.body ?? work.body;
  const seconds = addStageSeconds(work.stageSeconds ?? {}, stage, input.seconds ?? 0);
  const [saved] = await sql<{ rev: number }[]>`
    update writing_work set
      stage = ${stage},
      restatement = ${input.restatement === undefined ? work.restatement : input.restatement},
      outline = ${input.outline === undefined ? (work.outline ? sql.json(work.outline as never) : null) : input.outline ? sql.json(input.outline as never) : null},
      body = ${body},
      reflection = ${input.reflection === undefined ? work.reflection : input.reflection},
      stage_seconds = ${sql.json(seconds as never)},
      sessions = sessions + ${input.newSession ? 1 : 0},
      rev = rev + 1, save_device = ${input.device}, save_seq = ${input.seq}, saved_at = now()
    where id = ${work.id} and submitted_at is null and rev = ${work.rev}
    returning rev`;
  if (!saved) return { ok: false, reason: "conflict" };
  const events: { kind: string; detail: Record<string, unknown> }[] = [];
  if (input.newSession) events.push({ kind: "session_start", detail: {} });
  if (stage !== work.stage) events.push({ kind: "stage_change", detail: { from: work.stage, to: stage } });
  const big = (input.pastes ?? []).filter((p) => p.words >= 40);
  const own = big.length ? [work.restatement ?? "", outlineText(work.outline), work.body, ...(await recentVersionTexts(work.id, 3))] : [];
  for (const p of big.slice(0, 20)) {
    // What was pasted isn't kept, only its size, its first 100 characters and whether it was the student's own text.
    events.push({ kind: "paste", detail: { words: p.words, preview: String(p.preview ?? "").slice(0, 100), fromOwn: p.text ? pastedFromOwn(p.text, own) : false } });
  }
  for (const e of events) await sql`insert into writing_events (work_id, kind, detail) values (${work.id}, ${e.kind}, ${sql.json(e.detail as never)})`;
  if (body !== work.body || stage !== work.stage) await maybeKeepVersion(work.id, body, stage !== work.stage);
  return { ok: true, rev: saved.rev };
}

const VERSION_GAP_MS = 2 * 60_000;

/** Keeps a version at most every 2 minutes while the text changes, and at every stage change; at most 60. */
export async function maybeKeepVersion(workId: string, body: string, force = false): Promise<void> {
  const sql = db();
  const [last] = await sql<{ seq: number; createdAt: Date }[]>`select seq, created_at from writing_versions where work_id = ${workId} order by seq desc limit 1`;
  if (!force && last && Date.now() - new Date(last.createdAt).getTime() < VERSION_GAP_MS) return;
  const seq = (last?.seq ?? 0) + 1;
  await sql`insert into writing_versions (work_id, seq, words, body_gz) values (${workId}, ${seq}, ${wordCount(body)}, ${gzipSync(Buffer.from(body, "utf8"))})
    on conflict do nothing`;
  const seqs = (await sql<{ seq: number }[]>`select seq from writing_versions where work_id = ${workId}`).map((r) => r.seq);
  const drop = versionsToDrop(seqs);
  if (drop.length) await sql`delete from writing_versions where work_id = ${workId} and seq = any(${drop}::int[])`;
}

async function recentVersionTexts(workId: string, n: number): Promise<string[]> {
  const rows = await db()<{ bodyGz: Buffer }[]>`select body_gz from writing_versions where work_id = ${workId} order by seq desc limit ${n}`;
  return rows.map((r) => gunzipSync(r.bodyGz).toString("utf8"));
}

/** All versions of a work for the lecturer's slider: time, words and text. */
export async function versionsOf(workId: string): Promise<{ seq: number; words: number; at: Date; body: string }[]> {
  const rows = await db()<{ seq: number; words: number; createdAt: Date; bodyGz: Buffer }[]>`
    select seq, words, created_at, body_gz from writing_versions where work_id = ${workId} order by seq`;
  return rows.map((r) => ({ seq: r.seq, words: r.words, at: r.createdAt, body: gunzipSync(r.bodyGz).toString("utf8") }));
}

/** The student-facing view of a work: no marks until the lecturer has marked it. */
export function studentView(w: WorkRow) {
  return {
    id: w.id,
    stage: w.stage,
    restatement: w.restatement,
    outline: w.outline,
    body: w.body,
    reflection: w.reflection,
    feedbackRounds: w.feedbackRounds,
    rev: w.rev,
    saveDevice: w.saveDevice,
    saveSeq: w.saveSeq,
    savedAt: w.savedAt,
    submittedAt: w.submittedAt,
    late: w.late,
    mark: w.markedAt ? w.mark : null,
    markedAt: w.markedAt,
  };
}
