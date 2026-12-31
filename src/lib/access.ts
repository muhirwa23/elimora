import { db } from "./db";
import { canManageAnyCourse } from "./department-scope";
import { membershipIn, isStaff, type Viewer } from "./auth";
import { forbidden, notFound } from "./http";
import { APP_TIME_ZONE } from "./timezone";

/** manage: teaches or administers the course; contribute: adds draft material; learn: enrolled student. */
export type SpaceAccess = "manage" | "contribute" | "learn";

export interface SpaceRow {
  id: string;
  institutionId: string | null;
  kind: "class" | "personal";
  status: "active" | "archived";
  name: string;
  subject: string | null;
  level: string | null;
  joinCode: string | null;
  ownerId: string;
  settings: Record<string, unknown>;
  createdAt: string;
}

/** Returns the space and what the user may do there, or throws 404/403. */
export async function spaceAccess(user: Viewer, spaceId: string): Promise<{ space: SpaceRow; access: SpaceAccess }> {
  if (!/^[0-9a-f-]{36}$/i.test(spaceId)) throw notFound("Space not found.");
  const [space] = await db()<SpaceRow[]>`select * from spaces where id = ${spaceId}`;
  if (!space) throw notFound("Space not found.");
  if (space.kind === "personal") {
    if (space.ownerId === user.id) return { space, access: "manage" };
    throw notFound("Space not found.");
  }
  const m = membershipIn(user, space.institutionId);
  if (!m) throw notFound("Space not found.");
  // Heads of department manage every course in their own department only (department-scope.ts).
  if (await canManageAnyCourse(m, space)) return { space, access: "manage" };
  const [member] = await db()<{ role: string }[]>`
    select role from space_members where space_id = ${spaceId} and user_id = ${user.id}`;
  if (!member) throw forbidden(isStaff(m) ? "You aren't assigned to this course." : "Join this course with its code first.");
  if (isStaff(m) && member.role === "lecturer") return { space, access: "manage" };
  if (isStaff(m) && member.role === "contributor") return { space, access: "contribute" };
  if (space.status === "archived") throw notFound("Space not found.");
  return { space, access: "learn" };
}

export async function requireManage(user: Viewer, spaceId: string) {
  const res = await spaceAccess(user, spaceId);
  if (res.access !== "manage") throw forbidden("Only the class lecturer can do this.");
  return res;
}

/** SQL condition (documents aliased "d"): published, and either for the whole course or for a group the learner is in. */
export function learnerCanSee(userId: string) {
  return db()`(d.visibility = 'published' and (
    not exists (select 1 from document_audiences a where a.document_id = d.id)
    or exists (select 1 from document_audiences a join course_group_members gm on gm.group_id = a.group_id
               where a.document_id = d.id and gm.user_id = ${userId})))`;
}

/** Documents of a space the viewer may read: all of them for staff and owners, published and targeted ones for learners. */
export async function visibleDocumentIds(user: Viewer, spaceId: string, access: SpaceAccess): Promise<string[] | undefined> {
  if (access !== "learn") return undefined;
  const rows = await db()<{ id: string }[]>`select d.id from documents d where d.space_id = ${spaceId} and ${learnerCanSee(user.id)}`;
  return rows.map((r) => r.id);
}

export async function documentAccess(user: Viewer, documentId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(documentId)) throw notFound("Document not found.");
  const [doc] = await db()<{ id: string; spaceId: string }[]>`select id, space_id from documents where id = ${documentId}`;
  if (!doc) throw notFound("Document not found.");
  const res = await spaceAccess(user, doc.spaceId);
  if (res.access === "learn") {
    const [ok] = await db()`select 1 from documents d where d.id = ${doc.id} and ${learnerCanSee(user.id)}`;
    if (!ok) throw notFound("Document not found.");
  }
  return { ...res, documentId: doc.id };
}

/** Counts a learning action for the streak, and for the institution that owns the space (for its monitoring). */
export async function recordActivity(userId: string, spaceId?: string | null): Promise<void> {
  await db()`
    insert into activity_days (user_id, day) values (${userId}, (now() at time zone ${APP_TIME_ZONE})::date)
    on conflict (user_id, day) do update set events = activity_days.events + 1`;
  if (!spaceId) return;
  await db()`
    insert into institution_activity (institution_id, user_id, day)
    select s.institution_id, ${userId}, (now() at time zone ${APP_TIME_ZONE})::date from spaces s
    where s.id = ${spaceId} and s.institution_id is not null
    on conflict (institution_id, user_id, day) do update set events = institution_activity.events + 1`;
}

export async function audit(actor: { id: string } | null, action: string, detail: Record<string, unknown> = {}, institutionId: string | null = null) {
  await db()`insert into audit_log (institution_id, user_id, action, detail)
    values (${institutionId}, ${actor?.id ?? null}, ${action}, ${db().json(detail as never)})`;
}

/** Access to a study set: through its document (so unpublished material stays hidden from learners), else its space. */
/**
 * Access to a study set. With the set's id, a student in a class course also can't open a classmate's set that the
 * lecturer hasn't checked yet (it answers as not found, like any set they can't see).
 */
export async function studySetAccess(user: Viewer, set: { spaceId: string; documentId: string | null }, setId?: string) {
  const out = set.documentId ? await documentAccess(user, set.documentId) : await spaceAccess(user, set.spaceId);
  if (setId && out.access === "learn" && out.space.kind === "class") {
    const [row] = await db()<{ approvedAt: Date | null; createdBy: string | null }[]>`select approved_at, created_by from study_sets where id = ${setId}`;
    if (row && !row.approvedAt && row.createdBy !== user.id) throw notFound("Study set not found.");
  }
  return out;
}
