import { db } from "./db";
import type { SessionUser } from "./auth";
import { providerFor } from "./ai/provider";
import { streak } from "./learning";

export async function mePayload(user: SessionUser) {
  const provider = await providerFor(user.institutionId);
  const [{ staffCode } = { staffCode: null }] = await db()<{ staffCode: string | null }[]>`
    select settings->>'staffCode' as staff_code from institutions where id = ${user.institutionId}`;
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      language: user.language,
      needsGuardianConsent: user.needsGuardianConsent && !user.guardianConsentAt,
    },
    institution: { id: user.institutionId, name: user.institutionName, kind: user.institutionKind, staffCode: user.role === "admin" ? staffCode : null },
    ai: provider
      ? { connected: true, models: [{ id: "auto", label: "Auto" }, ...provider.models], defaultModel: provider.defaultModel }
      : { connected: false, models: [{ id: "auto", label: "Auto" }], defaultModel: null },
    streak: await streak(user.id),
  };
}

export async function listSpaces(user: SessionUser) {
  return db()`
    select s.id, s.name, s.subject, s.level, s.kind, s.created_at,
      case when s.owner_id = ${user.id} or m.role = 'lecturer' or (${user.role} = 'admin' and s.kind = 'class') then 'manage' else 'learn' end as access,
      (select count(*)::int from documents d where d.space_id = s.id and d.purpose = 'material') as document_count,
      (select count(*)::int from space_members sm where sm.space_id = s.id and sm.role = 'student') as student_count
    from spaces s
    left join space_members m on m.space_id = s.id and m.user_id = ${user.id}
    where s.institution_id = ${user.institutionId}
      and (s.owner_id = ${user.id} or m.user_id is not null or (${user.role} = 'admin' and s.kind = 'class'))
    order by s.kind = 'personal', s.created_at desc`;
}

export async function recentDocuments(user: SessionUser, limit = 8) {
  return db()`
    select d.id, d.title, d.kind, d.status, d.page_count, d.created_at, s.name as space_name, s.id as space_id
    from documents d join spaces s on s.id = d.space_id
    left join space_members m on m.space_id = s.id and m.user_id = ${user.id}
    where s.institution_id = ${user.institutionId} and d.purpose = 'material'
      and (s.owner_id = ${user.id} or m.user_id is not null or (${user.role} = 'admin' and s.kind = 'class'))
    order by coalesce((select max(c.updated_at) from chats c where c.document_id = d.id and c.user_id = ${user.id}), d.created_at) desc
    limit ${limit}`;
}
