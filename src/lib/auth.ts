import { cookies } from "next/headers";
import { db } from "./db";
import { randomToken, sha256 } from "./crypto";
import { forbidden, unauthorized } from "./http";

export const SESSION_COOKIE = "elimora_session";
const SESSION_DAYS = 30;

export type Role = "admin" | "lecturer" | "student";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  institutionId: string;
  institutionName: string;
  institutionKind: "university" | "school" | "personal";
  needsGuardianConsent: boolean;
  guardianConsentAt: string | null;
  language: string;
}

export async function createSession(userId: string): Promise<void> {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  await db()`insert into sessions (id, user_id, expires_at) values (${sha256(token)}, ${userId}, ${expires})`;
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires,
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db()`delete from sessions where id = ${sha256(token)}`;
  jar.delete(SESSION_COOKIE);
}

export async function currentUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const rows = await db()<SessionUser[]>`
    select u.id, u.email, u.name, u.role, u.institution_id, i.name as institution_name, i.kind as institution_kind,
           u.needs_guardian_consent, u.guardian_consent_at, u.language
    from sessions s
    join users u on u.id = s.user_id
    join institutions i on i.id = u.institution_id
    where s.id = ${sha256(token)} and s.expires_at > now()`;
  return rows[0] ?? null;
}

export async function requireUser(): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) throw unauthorized();
  return user;
}

export function requireRole(user: SessionUser, ...roles: Role[]): void {
  if (!roles.includes(user.role)) throw forbidden();
}

/** Under-16 students can browse but AI features wait for a recorded guardian consent. */
export function aiAllowed(user: SessionUser): boolean {
  return !user.needsGuardianConsent || !!user.guardianConsentAt;
}
