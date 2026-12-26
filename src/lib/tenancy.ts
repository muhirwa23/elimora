import crypto from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { db } from "./db";
import { badRequest, forbidden, HttpError, notFound } from "./http";
import { requirePermission, type Membership, type Viewer } from "./auth";
import { INVITABLE_STAFF_ROLES, roleCan, type InstitutionRole, type Permission } from "./identity/permissions";
import { appUrl, sendMail } from "./mail";
import { audit } from "./access";

type Tx = Sql | TransactionSql;

// ------------------------------------------------------------------ codes
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
export function newEnrollmentCode(length = 8): string {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}
export const normaliseCode = (c: string) => c.trim().toUpperCase().replace(/[\s-]/g, "");

// ------------------------------------------------------------------ institutions
export const TRIAL = { seats: 50, days: 60 };

export function slugify(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "institution";
}

export async function createInstitution(
  tx: Tx,
  ownerId: string,
  input: { name: string; kind: "university" | "school" | "organisation" | "programme" },
): Promise<string> {
  const slug = `${slugify(input.name)}-${crypto.randomBytes(3).toString("hex")}`;
  const [inst] = await tx<{ id: string }[]>`
    insert into institutions (name, kind, slug, settings) values (${input.name}, ${input.kind}, ${slug}, '{}'::jsonb) returning id`;
  await tx`insert into memberships (institution_id, user_id, role, access_source) values (${inst.id}, ${ownerId}, 'owner', 'owner')`;
  await tx`insert into licences (institution_id, plan, seats, ends_on) values (${inst.id}, 'trial', ${TRIAL.seats}, current_date + ${TRIAL.days}::int)`;
  return inst.id;
}

// ------------------------------------------------------------------ seats
export interface SeatStatus {
  seats: number;
  used: number;
  available: number;
  licence: { plan: string; endsOn: string; status: string } | null;
}

/** Seats = sum of active licences valid today; used = active student memberships. */
export async function seatStatus(tx: Tx, institutionId: string): Promise<SeatStatus> {
  const [row] = await tx<{ seats: number; used: number }[]>`
    select
      coalesce((select sum(seats)::int from licences where institution_id = ${institutionId} and status = 'active'
                and current_date between starts_on and ends_on), 0) as seats,
      (select count(*)::int from memberships where institution_id = ${institutionId} and role = 'student' and status = 'active') as used`;
  const [lic] = await tx<{ plan: string; endsOn: string; status: string }[]>`
    select plan, ends_on::text as ends_on, status from licences where institution_id = ${institutionId}
    order by (status = 'active' and current_date between starts_on and ends_on) desc, ends_on desc limit 1`;
  return { seats: row.seats, used: row.used, available: Math.max(0, row.seats - row.used), licence: lic ?? null };
}

/** Locks the institution row so concurrent joins cannot both take the last seat. */
async function takeSeat(tx: TransactionSql, institutionId: string): Promise<void> {
  await tx`select id from institutions where id = ${institutionId} for update`;
  const s = await seatStatus(tx, institutionId);
  if (s.available <= 0) {
    throw new HttpError(409, s.seats === 0
      ? "This institution has no active licence right now. Ask the institution to renew it."
      : "This institution has used all its student places. Ask the institution to add places.", "no_seats");
  }
}

// ------------------------------------------------------------------ membership creation
async function institutionOrThrow(tx: Tx, institutionId: string) {
  const [inst] = await tx<{ id: string; name: string; kind: string; status: string }[]>`
    select id, name, kind, status from institutions where id = ${institutionId}`;
  if (!inst) throw notFound("Institution not found.");
  if (inst.status !== "active") throw forbidden("This institution's account is suspended.");
  return inst;
}

/**
 * Adds (or re-activates) a membership. Students take a seat. Existing active members keep their role;
 * suspended members are not silently re-activated.
 */
export async function addMember(
  tx: TransactionSql,
  institutionId: string,
  userId: string,
  role: InstitutionRole,
  source: "invitation" | "org_code" | "sponsored_code" | "admin_created",
  codeId: string | null = null,
): Promise<{ membershipId: string; created: boolean }> {
  await institutionOrThrow(tx, institutionId);
  const [existing] = await tx<{ id: string; status: string; role: string }[]>`
    select id, status, role from memberships where institution_id = ${institutionId} and user_id = ${userId} for update`;
  if (existing?.status === "active") return { membershipId: existing.id, created: false };
  if (existing?.status === "suspended") throw forbidden("Your account at this institution is suspended. Contact the institution.");
  if (role === "student") await takeSeat(tx, institutionId);
  if (existing) {
    await tx`update memberships set status = 'active', role = ${role}, access_source = ${source}, code_id = ${codeId}, status_changed_at = now()
      where id = ${existing.id}`;
    return { membershipId: existing.id, created: false };
  }
  const [m] = await tx<{ id: string }[]>`
    insert into memberships (institution_id, user_id, role, access_source, code_id)
    values (${institutionId}, ${userId}, ${role}, ${source}, ${codeId}) returning id`;
  return { membershipId: m.id, created: true };
}

export function guardianConsentNeeded(kind: string, birthYear: number | null): boolean {
  if (birthYear == null) return false;
  return new Date().getFullYear() - birthYear < 16 && (kind === "school" || kind === "organisation" || kind === "programme" || kind === "university");
}

// ------------------------------------------------------------------ enrollment codes
export interface CodeRow {
  id: string;
  institutionId: string;
  code: string;
  label: string;
  purpose: "student" | "sponsored";
  courseId: string | null;
  maxUses: number | null;
  uses: number;
  expiresAt: string | null;
  revokedAt: string | null;
}

/** Looks a code up and explains exactly why it can't be used. Does not consume it. */
export async function checkCode(tx: Tx, raw: string) {
  const code = normaliseCode(raw);
  if (code.length < 4 || code.length > 16) throw badRequest("That code doesn't look right. Codes have 6 to 12 letters and numbers.");
  const [row] = await tx<(CodeRow & { institutionName: string; institutionKind: string; institutionStatus: string })[]>`
    select c.*, i.name as institution_name, i.kind as institution_kind, i.status as institution_status
    from enrollment_codes c join institutions i on i.id = c.institution_id where c.code = ${code}`;
  if (!row) throw badRequest("We couldn't find that code. Check it with your school or lecturer.");
  if (row.revokedAt) throw badRequest("This code has been switched off. Ask your institution for a new one.");
  if (row.expiresAt && new Date(row.expiresAt) < new Date()) throw badRequest("This code has expired. Ask your institution for a new one.");
  if (row.maxUses != null && row.uses >= row.maxUses) throw badRequest("This code is full. Ask your school for a new one.");
  if (row.institutionStatus !== "active") throw forbidden("This institution's account is suspended.");
  return row;
}

/** Joins the viewer to the code's institution (and course), atomically consuming one use. */
export async function redeemCode(user: Viewer, raw: string, birthYear?: number | null) {
  return db().begin(async (tx) => {
    const code = await checkCode(tx, raw);
    const by = birthYear ?? user.birthYear;
    if (code.institutionKind === "school" && by == null) throw badRequest("Please add your year of birth to join a school.");
    const existing = user.memberships.find((m) => m.institutionId === code.institutionId);
    if (existing && existing.role !== "student" && existing.status === "active") {
      throw badRequest("You're staff at this institution. Staff join courses from the institution portal.");
    }
    const [used] = await tx`update enrollment_codes set uses = uses + 1
      where id = ${code.id} and (max_uses is null or uses < max_uses) returning id`;
    if (!used) throw badRequest("This code is full. Ask your school for a new one.");
    const source = code.purpose === "sponsored" ? "sponsored_code" : "org_code";
    const { created } = await addMember(tx, code.institutionId, user.id, "student", source, code.id);
    await tx`insert into code_redemptions (code_id, institution_id, user_id) values (${code.id}, ${code.institutionId}, ${user.id})
      on conflict (code_id, user_id) do nothing`;
    if (by != null) {
      const needs = guardianConsentNeeded(code.institutionKind, by);
      await tx`update users set birth_year = ${by}, needs_guardian_consent = needs_guardian_consent or ${needs}, pending_code = null,
        updated_at = now() where id = ${user.id}`;
    } else {
      await tx`update users set pending_code = null where id = ${user.id}`;
    }
    if (code.courseId) {
      await tx`insert into space_members (space_id, user_id, role) values (${code.courseId}, ${user.id}, 'student') on conflict do nothing`;
    }
    await tx`insert into audit_log (institution_id, user_id, action, detail)
      values (${code.institutionId}, ${user.id}, 'code.redeem', ${tx.json({ codeId: code.id, created })})`;
    return { institutionId: code.institutionId, institutionName: code.institutionName, courseId: code.courseId };
  });
}

export async function createCode(
  user: Viewer,
  institutionId: string,
  input: { label: string; purpose: "student" | "sponsored"; courseId?: string | null; maxUses?: number | null; expiresAt?: string | null },
) {
  requirePermission(user, institutionId, { code: ["create"] });
  const [inst] = await db()<{ kind: string }[]>`select kind from institutions where id = ${institutionId}`;
  if (input.purpose === "sponsored" && inst.kind !== "programme") throw badRequest("Sponsored codes belong to sponsored programmes.");
  if (input.expiresAt && new Date(input.expiresAt) <= new Date()) throw badRequest("Pick an expiry date in the future.");
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const [row] = await db()<{ id: string; code: string }[]>`
        insert into enrollment_codes (institution_id, code, label, purpose, course_id, max_uses, expires_at, created_by)
        values (${institutionId}, ${newEnrollmentCode()}, ${input.label}, ${input.purpose}, ${input.courseId ?? null},
                ${input.maxUses ?? null}, ${input.expiresAt ?? null}, ${user.id})
        returning id, code`;
      await audit(user, "code.create", { codeId: row.id }, institutionId);
      return row;
    } catch (err) {
      if ((err as { code?: string }).code === "23505" && /code/.test(String((err as Error).message))) continue;
      throw err;
    }
  }
  throw new HttpError(500, "Couldn't create a unique code. Try again.");
}

export async function revokeCode(user: Viewer, institutionId: string, codeId: string) {
  requirePermission(user, institutionId, { code: ["revoke"] });
  const [row] = await db()`update enrollment_codes set revoked_at = coalesce(revoked_at, now())
    where id = ${codeId} and institution_id = ${institutionId} returning id`;
  if (!row) throw notFound("Code not found.");
  await audit(user, "code.revoke", { codeId }, institutionId);
}

// ------------------------------------------------------------------ invitations
const INVITE_DAYS = 7;

/** Who may invite which role. Owner role is never invitable; admin only by the owner. */
export function assertCanAssignRole(actor: Membership, role: InstitutionRole) {
  if (role === "owner") throw forbidden("Ownership is transferred, not assigned.");
  if (role === "student") {
    requireRoleCan(actor, { student: ["invite"] });
    return;
  }
  if (!INVITABLE_STAFF_ROLES.includes(role)) throw badRequest("Unknown role.");
  requireRoleCan(actor, { staff: ["invite"] });
  if (role === "admin" && actor.role !== "owner") throw forbidden("Only the owner can add institution admins.");
}

function requireRoleCan(actor: Membership, perm: Permission) {
  if (!roleCan(actor.role, perm)) throw forbidden("Your role doesn't allow this.");
}

export async function invite(
  user: Viewer,
  institutionId: string,
  input: { email: string; role: InstitutionRole; courseId?: string | null },
) {
  const actor = requirePermission(user, institutionId, {});
  assertCanAssignRole(actor, input.role);
  const email = input.email.trim().toLowerCase();
  const sql = db();
  const inst = await institutionOrThrow(sql, institutionId);
  const [member] = await sql<{ status: string }[]>`
    select m.status from memberships m join users u on u.id = m.user_id
    where m.institution_id = ${institutionId} and lower(u.email) = ${email}`;
  if (member?.status === "active") throw badRequest(`${email} is already a member.`);
  if (input.role === "student") {
    const seats = await seatStatus(sql, institutionId);
    if (seats.available <= 0) throw new HttpError(409, "No student places left on your licence.", "no_seats");
  }
  const id = await sql.begin(async (tx) => {
    await tx`update invitations set status = 'canceled' where institution_id = ${institutionId} and lower(email) = ${email} and status = 'pending'`;
    const [row] = await tx<{ id: string }[]>`
      insert into invitations (institution_id, email, role, status, expires_at, inviter_id, course_id)
      values (${institutionId}, ${email}, ${input.role}, 'pending', now() + ${`${INVITE_DAYS} days`}::interval, ${user.id}, ${input.courseId ?? null})
      returning id`;
    return row.id;
  });
  await sendMail(email, `You're invited to ${inst.name} on Algojua`,
    `Hello,\n\n${user.name} invited you to join ${inst.name} on Algojua.\n\nOpen this link to accept. If you don't have an account yet, create one with this email address first:\n${appUrl(`/invite/${id}`)}\n\nThe invitation expires in ${INVITE_DAYS} days.`,
    "invitation");
  await audit(user, "invitation.create", { invitationId: id, role: input.role }, institutionId);
  return { id };
}

export async function invitationInfo(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("Invitation not found.");
  const [inv] = await db()<{ id: string; email: string; role: string; status: string; expiresAt: string; institutionName: string; institutionKind: string }[]>`
    select v.id, v.email, v.role, v.status, v.expires_at, i.name as institution_name, i.kind as institution_kind
    from invitations v join institutions i on i.id = v.institution_id where v.id = ${id}`;
  if (!inv) throw notFound("Invitation not found.");
  return inv;
}

export async function acceptInvitation(user: Viewer, id: string, birthYear?: number | null) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("Invitation not found.");
  return db().begin(async (tx) => {
    const [inv] = await tx<{ id: string; institutionId: string; email: string; role: InstitutionRole; status: string; expiresAt: string; courseId: string | null; kind: string }[]>`
      select v.id, v.institution_id, v.email, v.role, v.status, v.expires_at, v.course_id, i.kind
      from invitations v join institutions i on i.id = v.institution_id where v.id = ${id} for update of v`;
    if (!inv) throw notFound("Invitation not found.");
    if (inv.email.toLowerCase() !== user.email.toLowerCase()) {
      throw forbidden("This invitation was sent to a different email address. Sign in with that address to accept it.");
    }
    if (!user.emailVerified) throw forbidden("Confirm your email address first.");
    if (inv.status !== "pending") throw badRequest(inv.status === "accepted" ? "This invitation has already been accepted." : "This invitation is no longer valid.");
    if (new Date(inv.expiresAt) < new Date()) throw badRequest("This invitation has expired. Ask for a new one.");
    if (inv.role === "owner") {
      await tx`select id from institutions where id = ${inv.institutionId} for update`;
      const [owner] = await tx`select 1 from memberships where institution_id = ${inv.institutionId} and role = 'owner' and status = 'active' and user_id <> ${user.id}`;
      if (owner) throw badRequest("This organisation already has an administrator. Ask the Algojua team for help.");
    }
    if (inv.role === "student" && inv.kind === "school" && (birthYear ?? user.birthYear) == null) {
      throw badRequest("Please add your year of birth to join a school.");
    }
    await addMember(tx, inv.institutionId, user.id, inv.role, "invitation");
    await tx`update invitations set status = 'accepted' where id = ${inv.id}`;
    const by = birthYear ?? user.birthYear;
    if (inv.role === "student" && by != null) {
      await tx`update users set birth_year = ${by}, needs_guardian_consent = needs_guardian_consent or ${guardianConsentNeeded(inv.kind, by)}
        where id = ${user.id}`;
    }
    if (inv.courseId) {
      await tx`insert into space_members (space_id, user_id, role)
        values (${inv.courseId}, ${user.id}, ${inv.role === "student" ? "student" : "lecturer"}) on conflict do nothing`;
    }
    await tx`insert into audit_log (institution_id, user_id, action, detail)
      values (${inv.institutionId}, ${user.id}, 'invitation.accept', ${tx.json({ invitationId: inv.id, role: inv.role })})`;
    return { institutionId: inv.institutionId, role: inv.role };
  });
}

export async function cancelInvitation(user: Viewer, institutionId: string, id: string) {
  const actor = requirePermission(user, institutionId, { invitation: ["cancel"] });
  const [inv] = await db()<{ role: InstitutionRole }[]>`select role from invitations where id = ${id} and institution_id = ${institutionId} and status = 'pending'`;
  if (!inv) throw notFound("Invitation not found.");
  assertCanAssignRole(actor, inv.role);
  await db()`update invitations set status = 'canceled' where id = ${id}`;
  await audit(user, "invitation.cancel", { invitationId: id }, institutionId);
}

// ------------------------------------------------------------------ status and role changes
async function targetMember(institutionId: string, memberId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(memberId)) throw notFound("Member not found.");
  const [t] = await db()<{ id: string; userId: string; role: InstitutionRole; status: string }[]>`
    select id, user_id, role, status from memberships where id = ${memberId} and institution_id = ${institutionId}`;
  if (!t) throw notFound("Member not found.");
  return t;
}

function assertCanManage(actor: Membership, target: { role: InstitutionRole; userId: string }, actorId: string) {
  if (target.userId === actorId) throw forbidden("You can't change your own account here.");
  if (target.role === "owner") throw forbidden("The owner's account can't be changed here.");
  if (target.role === "admin" && actor.role !== "owner") throw forbidden("Only the owner can change institution admins.");
  if (target.role === "student") requireRoleCan(actor, { student: ["suspend"] });
  else requireRoleCan(actor, { staff: ["suspend"] });
}

export async function setMemberStatus(user: Viewer, institutionId: string, memberId: string, status: "active" | "suspended" | "deactivated") {
  const actor = requirePermission(user, institutionId, {});
  const target = await targetMember(institutionId, memberId);
  assertCanManage(actor, target, user.id);
  if (target.status === status) return;
  await db().begin(async (tx) => {
    if (status === "active" && target.role === "student") await takeSeat(tx, institutionId);
    await tx`update memberships set status = ${status}, status_changed_at = now(), status_changed_by = ${user.id} where id = ${memberId}`;
  });
  await audit(user, `member.${status}`, { memberId, role: target.role }, institutionId);
}

export async function changeRole(user: Viewer, institutionId: string, memberId: string, role: InstitutionRole) {
  const actor = requirePermission(user, institutionId, {});
  const target = await targetMember(institutionId, memberId);
  assertCanManage(actor, target, user.id);
  assertCanAssignRole(actor, role);
  if ((target.role === "student") !== (role === "student")) {
    throw badRequest("Students and staff are managed separately. Invite the person with the new role instead.");
  }
  await db()`update memberships set role = ${role} where id = ${memberId}`;
  await audit(user, "member.role", { memberId, from: target.role, to: role }, institutionId);
}

// ------------------------------------------------------------------ course codes (a course manager's share code)
/** The newest usable enrollment code tied to this course, if any. */
export async function courseCode(spaceId: string): Promise<string | null> {
  const [row] = await db()<{ code: string }[]>`
    select code from enrollment_codes where course_id = ${spaceId} and revoked_at is null
      and (expires_at is null or expires_at > now()) and (max_uses is null or uses < max_uses)
    order by created_at desc limit 1`;
  return row?.code ?? null;
}

/** Replaces the course's share code: older course codes are switched off. Caller must have manage access to the course. */
export async function rotateCourseCode(user: Viewer, space: { id: string; name: string; institutionId: string }): Promise<string> {
  return db().begin(async (tx) => {
    await tx`update enrollment_codes set revoked_at = now() where course_id = ${space.id} and revoked_at is null and purpose = 'student'`;
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newEnrollmentCode();
      const [row] = await tx<{ code: string }[]>`
        insert into enrollment_codes (institution_id, code, label, course_id, created_by)
        values (${space.institutionId}, ${code}, ${space.name}, ${space.id}, ${user.id})
        on conflict (code) do nothing returning code`;
      if (row) {
        await tx`insert into audit_log (institution_id, user_id, action, detail) values (${space.institutionId}, ${user.id}, 'code.rotate', ${tx.json({ courseId: space.id })})`;
        return row.code;
      }
    }
    throw new HttpError(500, "Couldn't create a unique code. Try again.");
  });
}
