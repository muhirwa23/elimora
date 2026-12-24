import { db } from "./db";
import { activeMemberships, can, isStaff, type Viewer } from "./auth";
import { providerFor } from "./ai/provider";
import { streak } from "./learning";
import { ROLE_LABELS } from "./identity/permissions";

/** Institutions where the viewer may manage every course (course:manage_any). */
export function manageAnyInstitutions(user: Viewer): string[] {
  return activeMemberships(user).filter((m) => can(m, { course: ["manage_any"] })).map((m) => m.institutionId);
}

/** Ids of every space the viewer can open: own personal spaces, enrolled/assigned courses, all courses where they manage any. */
export async function visibleSpaceIds(user: Viewer): Promise<string[]> {
  const active = activeMemberships(user).map((m) => m.institutionId);
  const manageAny = manageAnyInstitutions(user);
  const rows = await db()<{ id: string }[]>`
    select s.id from spaces s
    left join space_members m on m.space_id = s.id and m.user_id = ${user.id}
    where (s.kind = 'personal' and s.owner_id = ${user.id})
       or (s.institution_id = any(${active}::uuid[]) and (m.user_id is not null or s.institution_id = any(${manageAny}::uuid[])))`;
  return rows.map((r) => r.id);
}

export async function mePayload(user: Viewer) {
  const active = activeMemberships(user);
  const staff = active.filter((m) => isStaff(m));
  const home = staff.find((m) => m.institutionId === user.activeInstitutionId) ?? staff[0] ?? active[0] ?? null;
  const provider = await providerFor(home?.institutionId ?? null);
  // Transitional fields (user.role, institution) keep the current learner screens working until the portals are split.
  const legacyRole = home && can(home, { institution: ["update"] }) ? "admin" : home && isStaff(home) ? "lecturer" : "student";
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: legacyRole,
      language: user.language,
      plan: user.plan,
      platformRole: user.platformRole,
      birthYear: user.birthYear,
      onboarded: !!user.onboardedAt,
      pendingCode: user.pendingCode,
      needsGuardianConsent: user.needsGuardianConsent && !user.guardianConsentAt,
    },
    memberships: user.memberships.map((m) => ({
      id: m.id,
      institutionId: m.institutionId,
      institutionName: m.institutionName,
      institutionKind: m.institutionKind,
      role: m.role,
      roleLabel: ROLE_LABELS[m.role],
      status: m.institutionStatus === "suspended" ? "institution_suspended" : m.status,
      accessSource: m.accessSource,
    })),
    hasStaffRole: staff.length > 0,
    institution: home
      ? { id: home.institutionId, name: home.institutionName, kind: home.institutionKind, staffCode: null }
      : { id: null, name: "Personal account", kind: "personal" as const, staffCode: null },
    can: { createCourse: !!home && can(home, { course: ["create"] }) },
    ai: provider
      ? { connected: true, models: [{ id: "auto", label: "Auto" }, ...provider.models], defaultModel: provider.defaultModel }
      : { connected: false, models: [{ id: "auto", label: "Auto" }], defaultModel: null },
    streak: await streak(user.id),
  };
}

export async function listSpaces(user: Viewer) {
  const active = activeMemberships(user).map((m) => m.institutionId);
  const manageAny = manageAnyInstitutions(user);
  return db()`
    select s.id, s.name, s.subject, s.level, s.kind, s.created_at, s.institution_id, i.name as institution_name,
      case when s.kind = 'personal' or s.institution_id = any(${manageAny}::uuid[]) or m.role = 'lecturer' then 'manage' else 'learn' end as access,
      (select count(*)::int from documents d where d.space_id = s.id and d.purpose = 'material') as document_count,
      (select count(*)::int from space_members sm where sm.space_id = s.id and sm.role = 'student') as student_count
    from spaces s
    left join institutions i on i.id = s.institution_id
    left join space_members m on m.space_id = s.id and m.user_id = ${user.id}
    where (s.kind = 'personal' and s.owner_id = ${user.id})
       or (s.institution_id = any(${active}::uuid[]) and (m.user_id is not null or s.institution_id = any(${manageAny}::uuid[])))
    order by s.kind = 'personal', s.created_at desc`;
}

export async function recentDocuments(user: Viewer, limit = 8) {
  const ids = await visibleSpaceIds(user);
  return db()`
    select d.id, d.title, d.kind, d.status, d.page_count, d.created_at, s.name as space_name, s.id as space_id
    from documents d join spaces s on s.id = d.space_id
    where s.id = any(${ids}::uuid[]) and d.purpose = 'material'
    order by coalesce((select max(c.updated_at) from chats c where c.document_id = d.id and c.user_id = ${user.id}), d.created_at) desc
    limit ${limit}`;
}
