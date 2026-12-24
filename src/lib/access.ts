import { db } from "./db";
import type { SessionUser } from "./auth";
import { forbidden, notFound } from "./http";

export type SpaceAccess = "manage" | "learn";

export interface SpaceRow {
  id: string;
  institutionId: string;
  kind: "class" | "personal";
  name: string;
  subject: string | null;
  level: string | null;
  joinCode: string | null;
  ownerId: string;
  settings: Record<string, unknown>;
  createdAt: string;
}

/** Returns the space and what the user may do there, or throws 404/403. */
export async function spaceAccess(user: SessionUser, spaceId: string): Promise<{ space: SpaceRow; access: SpaceAccess }> {
  if (!/^[0-9a-f-]{36}$/i.test(spaceId)) throw notFound("Space not found.");
  const [space] = await db()<SpaceRow[]>`select * from spaces where id = ${spaceId}`;
  if (!space) throw notFound("Space not found.");
  if (space.institutionId !== user.institutionId) throw notFound("Space not found.");
  if (space.ownerId === user.id) return { space, access: "manage" };
  if (space.kind === "personal") throw notFound("Space not found.");
  if (user.role === "admin") return { space, access: "manage" };
  const [member] = await db()<{ role: string }[]>`
    select role from space_members where space_id = ${spaceId} and user_id = ${user.id}`;
  if (!member) throw forbidden("Join this class with its code first.");
  return { space, access: member.role === "lecturer" ? "manage" : "learn" };
}

export async function requireManage(user: SessionUser, spaceId: string) {
  const res = await spaceAccess(user, spaceId);
  if (res.access !== "manage") throw forbidden("Only the class lecturer can do this.");
  return res;
}

export async function documentAccess(user: SessionUser, documentId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(documentId)) throw notFound("Document not found.");
  const [doc] = await db()<{ id: string; spaceId: string }[]>`select id, space_id from documents where id = ${documentId}`;
  if (!doc) throw notFound("Document not found.");
  const res = await spaceAccess(user, doc.spaceId);
  return { ...res, documentId: doc.id };
}

export async function recordActivity(userId: string): Promise<void> {
  await db()`
    insert into activity_days (user_id, day) values (${userId}, (now() at time zone 'Africa/Kigali')::date)
    on conflict (user_id, day) do update set events = activity_days.events + 1`;
}

export async function audit(user: SessionUser | null, action: string, detail: Record<string, unknown> = {}) {
  await db()`insert into audit_log (institution_id, user_id, action, detail)
    values (${user?.institutionId ?? null}, ${user?.id ?? null}, ${action}, ${db().json(detail as never)})`;
}
