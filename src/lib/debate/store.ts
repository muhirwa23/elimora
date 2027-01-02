// Debate practice's rows and who may reach them. A session is its student's alone: nobody else reads it, not even
// the course's lecturers, who get counts and levels only (the summary route).
import { aiAllowed, type Viewer } from "../auth";
import { db } from "../db";
import { forbidden, HttpError, notFound } from "../http";
import { spaceAccess, visibleDocumentIds, type SpaceAccess, type SpaceRow } from "../access";
import { assertStudyToolsAllowed } from "../integrity";
import { activePause } from "../safety/people";
import { PAUSED_TITLE } from "../safety/replies";
import { checkStudentText, type SafetyResult } from "../safety/check";
import { searchPassages, type Passage } from "../retrieval";
import type { ProviderConfig } from "../ai/provider";
import { ensureDebateSchema } from "../schema-0028";
import type { Feedback, Side, Turn } from "./text";

export interface SessionRow {
  id: string;
  userId: string;
  spaceId: string;
  motionId: string | null;
  motionText: string;
  sourceDocumentIds: string[];
  side: Side;
  rounds: 3 | 5;
  turns: Turn[];
  feedback: Feedback | null;
  status: "open" | "finished" | "abandoned";
  createdAt: Date;
  updatedAt: Date;
}

export async function debateSpace(user: Viewer, spaceId: string): Promise<{ space: SpaceRow; access: SpaceAccess }> {
  const r = await spaceAccess(user, spaceId);
  if (r.space.kind !== "class") throw notFound("Debate practice is in courses only.");
  await ensureDebateSchema();
  return r;
}

/** The session, for its own student only; anyone else gets "not found". */
export async function ownSession(user: Viewer, sessionId: string, lock = false): Promise<{ session: SessionRow; space: SpaceRow; access: SpaceAccess }> {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw notFound("Debate not found.");
  await ensureDebateSchema();
  const sql = db();
  const [session] = lock
    ? await sql<SessionRow[]>`select * from debate_sessions where id = ${sessionId} and user_id = ${user.id} for update`
    : await sql<SessionRow[]>`select * from debate_sessions where id = ${sessionId} and user_id = ${user.id}`;
  if (!session) throw notFound("Debate not found.");
  const { space, access } = await spaceAccess(user, session.spaceId);
  return { session, space, access };
}

/** What every AI step checks first: guardian consent, no open test, the tutor isn't paused for this student. */
export async function assertDebateAllowed(user: Viewer, space: SpaceRow): Promise<void> {
  if (!aiAllowed(user)) throw forbidden("Your school needs a parent or guardian's consent before you can practise debating with Algojua.");
  await assertStudyToolsAllowed(user, space.id);
  const pause = await activePause(user.id, space.institutionId);
  if (pause) throw new HttpError(423, PAUSED_TITLE(pause.until ? pause.until.toISOString().slice(0, 10) : null), "tutor_paused");
}

export function checkDebateText(user: Viewer, space: SpaceRow, text: string, sourceId: string | null, provider: ProviderConfig | null): Promise<SafetyResult> {
  return checkStudentText({
    user,
    institutionId: space.institutionId,
    institutionKind: (user.memberships ?? []).find((m) => m.institutionId === space.institutionId)?.institutionKind ?? null,
    spaceId: space.id,
    courseName: space.name,
    text,
    source: "debate",
    sourceId,
    provider,
  });
}

/** Up to 5 passages, found with the student's last turn, from the motion's files the student may open (or all of theirs). */
export async function debatePassages(user: Viewer, space: SpaceRow, access: SpaceAccess, session: Pick<SessionRow, "sourceDocumentIds" | "motionText">, query: string, provider: ProviderConfig | null): Promise<Passage[]> {
  const visible = await visibleDocumentIds(user, space.id, access);
  const sources = session.sourceDocumentIds.length ? session.sourceDocumentIds : undefined;
  const ids = sources && visible ? sources.filter((d) => visible.includes(d)) : (sources ?? visible);
  if (ids && !ids.length) return [];
  return searchPassages({ spaceId: space.id, query: `${session.motionText} ${query}`.slice(0, 2000), documentIds: ids, limit: 5, provider, institutionId: space.institutionId }).catch(() => []);
}

/** The session as its student sees it, with what they write next. */
export function publicSession(s: SessionRow) {
  return {
    id: s.id,
    spaceId: s.spaceId,
    motionId: s.motionId,
    motion: s.motionText,
    side: s.side,
    rounds: s.rounds,
    turns: s.turns,
    feedback: s.feedback,
    status: s.status,
    createdAt: s.createdAt,
  };
}

/** Daily upkeep: debates are deleted 12 months after their last turn; one left open for a week is marked abandoned. */
export async function purgeDebates(): Promise<{ deleted: number; abandoned: number }> {
  const sql = db();
  const [{ t }] = await sql<{ t: string | null }[]>`select to_regclass('debate_sessions')::text as t`;
  if (!t) return { deleted: 0, abandoned: 0 };
  const deleted = await sql`delete from debate_sessions where updated_at < now() - interval '12 months' returning id`;
  const abandoned = await sql`update debate_sessions set status = 'abandoned' where status = 'open' and updated_at < now() - interval '7 days' returning id`;
  return { deleted: deleted.length, abandoned: abandoned.length };
}
