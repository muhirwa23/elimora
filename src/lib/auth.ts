import { headers } from "next/headers";
import { getSessionCookie } from "better-auth/cookies";
import { db } from "./db";
import { forbidden, notFound, unauthorized } from "./http";
import { auth } from "./identity/server";
import { roleCan, STAFF_ROLES, type InstitutionRole, type Permission } from "./identity/permissions";

export type InstitutionKind = "university" | "school" | "organisation" | "programme";
export type MembershipStatus = "active" | "suspended" | "deactivated";
/** Days students keep access after an institution's licence ends, so a late renewal doesn't cut a class off. */
export const LICENCE_GRACE_DAYS = 14;

export interface Membership {
  id: string;
  institutionId: string;
  institutionName: string;
  institutionKind: InstitutionKind;
  institutionStatus: "active" | "suspended";
  /** A licence is active today, or ended less than LICENCE_GRACE_DAYS ago. Students need it; staff don't. */
  institutionLicensed: boolean;
  role: InstitutionRole;
  status: MembershipStatus;
  accessSource: string;
  createdAt: string;
}

/** The signed-in person: one global identity with zero or more institution memberships. */
export interface Viewer {
  id: string;
  sessionId: string;
  email: string;
  name: string;
  emailVerified: boolean;
  platformRole: string;
  language: string;
  plan: string;
  birthYear: number | null;
  needsGuardianConsent: boolean;
  guardianConsentAt: string | null;
  onboardedAt: string | null;
  pendingCode: string | null;
  activeInstitutionId: string | null;
  memberships: Membership[];
}

export async function currentUser(): Promise<Viewer | null> {
  const h = await headers();
  if (!getSessionCookie(h, { cookiePrefix: "elimora" })) return null;
  const session = await auth().api.getSession({ headers: h }).catch(() => null);
  if (!session) return null;
  const sql = db();
  const [u] = await sql<Omit<Viewer, "sessionId" | "activeInstitutionId" | "memberships">[] & { banned: boolean }[]>`
    select id, email, name, email_verified, platform_role, language, plan, birth_year, needs_guardian_consent,
           guardian_consent_at, onboarded_at, pending_code, banned
    from users where id = ${session.user.id}`;
  if (!u || (u as unknown as { banned: boolean }).banned || !u.emailVerified) return null;
  const memberships = await sql<Membership[]>`
    select m.id, m.institution_id, i.name as institution_name, i.kind as institution_kind, i.status as institution_status,
           exists (select 1 from licences l where l.institution_id = i.id and l.status = 'active'
                   and current_date between l.starts_on and l.ends_on + ${LICENCE_GRACE_DAYS}::int) as institution_licensed,
           m.role, m.status, m.access_source, m.created_at
    from memberships m join institutions i on i.id = m.institution_id
    where m.user_id = ${u.id} order by m.created_at`;
  const s = session.session as unknown as { id: string; activeOrganizationId?: string | null };
  const rest = { ...(u as unknown as Viewer & { banned?: boolean }) };
  delete rest.banned;
  return { ...rest, sessionId: s.id, activeInstitutionId: s.activeOrganizationId ?? null, memberships };
}

export async function requireUser(): Promise<Viewer> {
  const user = await currentUser();
  if (!user) throw unauthorized();
  return user;
}

/**
 * A membership grants access when it is active, its institution is active, and, for students, the institution
 * is licensed (or within the grace period). Staff keep the portal after a licence ends so they can renew and export.
 */
const grants = (m: Membership) => m.status === "active" && m.institutionStatus === "active" && (m.role !== "student" || m.institutionLicensed);

/** Active membership in an active institution, or null. Suspended/deactivated memberships grant nothing. */
export function membershipIn(user: Viewer, institutionId: string | null | undefined): Membership | null {
  if (!institutionId) return null;
  const m = user.memberships.find((x) => x.institutionId === institutionId);
  return m && grants(m) ? m : null;
}

export function activeMemberships(user: Viewer): Membership[] {
  return user.memberships.filter(grants);
}

export function isStaff(m: Membership | null): boolean {
  return !!m && STAFF_ROLES.includes(m.role);
}

export function can(m: Membership | null, permission: Permission): boolean {
  return !!m && roleCan(m.role, permission);
}

/** Throws 404 when the user has no active membership (no hint that the institution exists), 403 when the role lacks the permission. */
export function requirePermission(user: Viewer, institutionId: string, permission: Permission): Membership {
  const m = membershipIn(user, institutionId);
  if (!m) throw notFound("Institution not found.");
  if (!roleCan(m.role, permission)) throw forbidden("Your role doesn't allow this.");
  return m;
}

/**
 * The institution the institution portal works on: the session's active institution if the user is staff there,
 * otherwise their first active staff membership. Throws 403 for people with no staff role anywhere.
 */
export function requireStaffInstitution(user: Viewer): Membership {
  const staff = activeMemberships(user).filter((m) => isStaff(m));
  const chosen = staff.find((m) => m.institutionId === user.activeInstitutionId) ?? staff[0];
  if (!chosen) throw forbidden("This account isn't a staff account at any institution.");
  return chosen;
}

export function isPlatformAdmin(user: Viewer): boolean {
  return user.platformRole === "platform_admin";
}

export function requirePlatformAdmin(user: Viewer): void {
  if (!isPlatformAdmin(user)) throw notFound();
}

/** Under-16 students can browse but AI features wait for a recorded guardian consent. */
export function aiAllowed(user: Viewer): boolean {
  return !user.needsGuardianConsent || !!user.guardianConsentAt;
}
