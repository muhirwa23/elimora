// What every AI step of the writing coach checks first: the student may use AI (guardian consent), no test is open
// in the course, the tutor isn't paused, the task's coach level allows this step, and their words pass the safety check.
import { aiAllowed, type Viewer } from "../auth";
import { forbidden, HttpError } from "../http";
import { assertStudyToolsAllowed } from "../integrity";
import { activePause } from "../safety/people";
import { PAUSED_TITLE } from "../safety/replies";
import { checkStudentText, type SafetyResult } from "../safety/check";
import { visibleDocumentIds, type SpaceAccess, type SpaceRow } from "../access";
import { searchPassages, type Passage } from "../retrieval";
import type { ProviderConfig } from "../ai/provider";
import type { TaskRow } from "./store";

export async function assertCoachAllowed(user: Viewer, space: SpaceRow): Promise<void> {
  if (!aiAllowed(user)) throw forbidden("Your school needs a parent or guardian's consent before the coach can help.");
  await assertStudyToolsAllowed(user, space.id);
  const pause = await activePause(user.id, space.institutionId);
  if (pause) throw new HttpError(423, PAUSED_TITLE(pause.until ? pause.until.toISOString().slice(0, 10) : null), "tutor_paused");
}

export function checkWriting(user: Viewer, space: SpaceRow, text: string, sourceId: string, provider: ProviderConfig | null): Promise<SafetyResult> {
  return checkStudentText({
    user,
    institutionId: space.institutionId,
    institutionKind: (user.memberships ?? []).find((m) => m.institutionId === space.institutionId)?.institutionKind ?? null,
    spaceId: space.id,
    courseName: space.name,
    text,
    source: "writing",
    sourceId,
    provider,
  });
}

/** Up to `limit` passages from the task's source files the student may open (all their course files if none set). */
export async function taskPassages(user: Viewer, space: SpaceRow, access: SpaceAccess, task: TaskRow, query: string, provider: ProviderConfig | null, limit = 4): Promise<Passage[]> {
  const visible = await visibleDocumentIds(user, space.id, access);
  const sources = task.sourceDocumentIds.length ? task.sourceDocumentIds : undefined;
  const ids = sources && visible ? sources.filter((d) => visible.includes(d)) : (sources ?? visible);
  if (ids && !ids.length) return [];
  return searchPassages({ spaceId: space.id, query: `${task.title} ${query}`.slice(0, 2000), documentIds: ids, limit, provider, institutionId: space.institutionId }).catch(() => []);
}
