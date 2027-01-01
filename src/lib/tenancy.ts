import { mayBeUnderConsentAge } from "./age";
import crypto from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { db } from "./db";
import { badRequest, forbidden, HttpError, notFound } from "./http";
import { requirePermission, type Membership, type Viewer } from "./auth";
import { INVITABLE_STAFF_ROLES, ROLE_LABELS, roleCan, type InstitutionRole, type Permission } from "./identity/permissions";
import { appUrl, sendMail } from "./mail";
import { audit } from "./access";
import { departmentOf, departmentStudentIds, normaliseDepartment, reachCovers, SCOPABLE_ROLE } from "./department-scope";
import { ensureDepartmentHeadsSchema } from "./schema-0021";
import { ensureInvitationBirthYearSchema } from "./schema-0022";
import { rateLimit } from "./ratelimit";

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

/**
 * Student places held by invitations still waiting (pending and not expired) to people who aren't active members
 * yet. Free places for a new student invitation are seatStatus().available minus these. `exceptEmail` leaves out
 * the invitation being replaced, which holds that person's place already.
 */
export async function heldSeats(tx: Tx, institutionId: string, exceptEmail: string | null = null): Promise<number> {
  const [row] = await tx<{ held: number }[]>`
    select count(distinct lower(v.email))::int as held from invitations v
    where v.institution_id = ${institutionId} and v.role = 'student' and v.status = 'pending' and v.expires_at > now()
      and (${exceptEmail}::text is null or lower(v.email) <> ${exceptEmail})
      and not exists (select 1 from memberships mb join users u on u.id = mb.user_id
                      where mb.institution_id = v.institution_id and mb.status = 'active' and lower(u.email) = lower(v.email))`;
  return row?.held ?? 0;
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
  return mayBeUnderConsentAge(birthYear) && (kind === "school" || kind === "organisation" || kind === "programme" || kind === "university");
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
  const actor = requirePermission(user, institutionId, { code: ["create"] });
  if (await departmentOf(actor)) {
    if (!input.courseId) throw badRequest("Pick one of your department's courses for this code.");
    await assertCourseInReach(actor, input.courseId);
  } else if (input.courseId) await assertCourseOf(institutionId, input.courseId);
  const [inst] = await db()<{ kind: string }[]>`select kind from institutions where id = ${institutionId}`;
  if (input.purpose === "sponsored" && inst.kind !== "programme") throw badRequest("Programme codes are only for programmes.");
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
  const actor = requirePermission(user, institutionId, { code: ["revoke"] });
  if (!/^[0-9a-f-]{36}$/i.test(codeId)) throw notFound("Code not found.");
  if (!(await codeInReach(actor, user.id, codeId))) throw notFound("Code not found.");
  const [row] = await db()`update enrollment_codes set revoked_at = coalesce(revoked_at, now())
    where id = ${codeId} and institution_id = ${institutionId} returning id`;
  if (!row) throw notFound("Code not found.");
  await audit(user, "code.revoke", { codeId }, institutionId);
}

// ------------------------------------------------------------------ heads of department
/** A class course of this institution, or 400. */
async function assertCourseOf(institutionId: string, courseId: string) {
  const [c] = await db()`select 1 from spaces where id = ${courseId} and institution_id = ${institutionId} and kind = 'class'`;
  if (!c) throw badRequest("Pick a course of your institution.");
}

/** The error code assertCourseInReach() refuses with: about one course, not the person's role. */
export const COURSE_OUT_OF_REACH = "course_out_of_reach";

/** For a head of department: the course must be in their department (src/lib/department-scope.ts). Others: in the institution. */
export async function assertCourseInReach(actor: Membership, courseId: string) {
  const department = await departmentOf(actor);
  const [c] = await db()<{ institutionId: string; department: string | null }[]>`
    select institution_id, department from spaces where id = ${courseId} and institution_id = ${actor.institutionId} and kind = 'class'`;
  if (!c) throw badRequest("Pick a course of your institution.");
  // Its own code: a refusal for this one course, not for everything the person does (a class list goes on).
  if (!reachCovers({ institutionId: actor.institutionId, department }, c)) throw new HttpError(403, "Pick one of your department's courses.", COURSE_OUT_OF_REACH);
}

/** A code a head of department may see or switch off: one of their department's courses, or one they made. */
export async function codeInReach(actor: Membership, actorUserId: string, codeId: string): Promise<boolean> {
  const department = await departmentOf(actor);
  if (department === null) return true;
  const [c] = await db()<{ createdBy: string | null; institutionId: string | null; department: string | null; courseId: string | null }[]>`
    select c.created_by, sp.institution_id, sp.department, c.course_id from enrollment_codes c left join spaces sp on sp.id = c.course_id
    where c.id = ${codeId} and c.institution_id = ${actor.institutionId}`;
  if (!c) return false;
  return c.createdBy === actorUserId || (!!c.courseId && reachCovers({ institutionId: actor.institutionId, department }, c));
}

/** The department kept with a membership or invitation: only heads of department (coordinators) have one. */
export function departmentForRole(role: InstitutionRole, department: string | null | undefined): string | null {
  return role === SCOPABLE_ROLE ? normaliseDepartment(department) : null;
}

/** Sets or clears the department a head of department leads. Owners and admins only (staff:update). */
export async function setMemberDepartment(user: Viewer, institutionId: string, memberId: string, department: string | null) {
  const actor = requirePermission(user, institutionId, { staff: ["update"] });
  await ensureDepartmentHeadsSchema();
  const target = await targetMember(institutionId, memberId);
  assertCanManage(actor, target, user.id);
  if (target.role !== SCOPABLE_ROLE) throw badRequest("Only a head of department leads a department.");
  const value = normaliseDepartment(department);
  await db()`update memberships set department = ${value} where id = ${memberId}`;
  await audit(user, "member.department", { memberId, department: value }, institutionId);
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

/**
 * How many invitation emails go out through the app's sender: per person and per institution in a day, shared by
 * every route that invites (one at a time, many addresses, class lists).
 */
export const INVITE_LIMITS = { perUserPerDay: 600, perInstitutionPerDay: 2000 };
const DAY_MS = 24 * 60 * 60_000;

/** A stated birth year the database keeps (1900-2100), or null. */
export function cleanStatedYear(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 1900 && v <= 2100 ? v : null;
}

/**
 * The stated birth year an invitation keeps when it replaces earlier ones to the same address: the youngest (the
 * latest year) of all of them, so a class list's under-16 year is never lost to a later invitation without one.
 */
export function youngestStatedYear(...years: (number | null | undefined)[]): number | null {
  const ok = years.map(cleanStatedYear).filter((y): y is number => y !== null);
  return ok.length ? Math.max(...ok) : null;
}

/** What an existing pending invitation means for a new one to the same address (pure, for tests). */
export function replaceDecision(
  existing: { role: InstitutionRole; live: boolean },
  wanted: InstitutionRole,
  inReach: boolean,
): "replace" | "other_role" | "out_of_reach" {
  if (!existing.live) return "replace"; // expired: it can't be used any more
  if (existing.role !== wanted) return "other_role";
  return inReach ? "replace" : "out_of_reach";
}

export async function invite(
  user: Viewer,
  institutionId: string,
  input: { email: string; role: InstitutionRole; courseId?: string | null; department?: string | null; statedBirthYear?: number | null },
) {
  const actor = requirePermission(user, institutionId, {});
  assertCanAssignRole(actor, input.role);
  await ensureDepartmentHeadsSchema();
  await ensureInvitationBirthYearSchema();
  if (input.courseId) await assertCourseInReach(actor, input.courseId);
  else if (input.role === "student" && (await departmentOf(actor)) !== null) {
    // A head of department brings students in through one of their department's courses, as with codes.
    throw badRequest("Pick one of your department's courses for this invitation.");
  }
  const department = departmentForRole(input.role, input.department);
  const email = input.email.trim().toLowerCase();
  const sql = db();
  const inst = await institutionOrThrow(sql, institutionId);
  const [member] = await sql<{ status: string }[]>`
    select m.status from memberships m join users u on u.id = m.user_id
    where m.institution_id = ${institutionId} and lower(u.email) = ${email}`;
  if (member?.status === "active") throw badRequest(`${email} is already a member.`);
  await inviteRateLimit(user.id, institutionId);
  const id = await sql.begin(async (tx) => {
    // One invitation at a time per institution: the seat count and the replaced invitation stay consistent.
    await tx`select id from institutions where id = ${institutionId} for update`;
    const waiting = await tx<{ id: string; role: InstitutionRole; inviterId: string | null; courseId: string | null; statedBirthYear: number | null; live: boolean }[]>`
      select id, role, inviter_id, course_id, stated_birth_year, expires_at > now() as live from invitations
      where institution_id = ${institutionId} and lower(email) = ${email} and status = 'pending' for update`;
    for (const w of waiting) {
      const inReach = w.live && w.role === input.role ? await invitationInReach(actor, user.id, w) : false;
      const decision = replaceDecision(w, input.role, inReach);
      const as = ROLE_LABELS[w.role] ?? w.role;
      if (decision === "other_role") {
        throw badRequest(`${email} is already invited as ${as}. Cancel that invitation first to send a different one.`);
      }
      if (decision === "out_of_reach") {
        throw badRequest(`${email} is already invited as ${as} by someone else. Ask an institution admin to change it.`);
      }
    }
    if (input.role === "student") {
      const seats = await seatStatus(tx, institutionId);
      const held = await heldSeats(tx, institutionId, email);
      if (seats.available - held <= 0) {
        throw new HttpError(409, held > 0
          ? "No free student places: the rest are held by invitations still waiting. Cancel some, or add places on the Licence page."
          : "No student places left on your licence.", "no_seats");
      }
    }
    const stated = youngestStatedYear(input.statedBirthYear, ...waiting.map((w) => w.statedBirthYear));
    if (waiting.length) await tx`update invitations set status = 'canceled' where id = any(${waiting.map((w) => w.id)}::uuid[])`;
    const [row] = await tx<{ id: string }[]>`
      insert into invitations (institution_id, email, role, status, expires_at, inviter_id, course_id, department, stated_birth_year)
      values (${institutionId}, ${email}, ${input.role}, 'pending', now() + ${`${INVITE_DAYS} days`}::interval, ${user.id}, ${input.courseId ?? null},
              ${department}, ${input.role === "student" ? stated : null})
      returning id`;
    return row.id;
  });
  await sendMail(email, `You're invited to ${inst.name} on Algojua`,
    `Hello,\n\n${user.name} invited you to join ${inst.name} on Algojua.\n\nOpen this link to accept. If you don't have an account yet, create one with this email address first:\n${appUrl(`/invite/${id}`)}\n\nThe invitation expires in ${INVITE_DAYS} days.`,
    "invitation");
  await audit(user, "invitation.create", { invitationId: id, role: input.role, ...(department ? { department } : {}) }, institutionId);
  return { id };
}

/** The daily invitation limits, with words that say what to do instead. */
async function inviteRateLimit(userId: string, institutionId: string) {
  try {
    await rateLimit(`invite-user:${userId}`, INVITE_LIMITS.perUserPerDay, DAY_MS);
    await rateLimit(`invite-inst:${institutionId}`, INVITE_LIMITS.perInstitutionPerDay, DAY_MS);
  } catch (err) {
    if (err instanceof HttpError && err.status === 429) {
      throw new HttpError(429, "That's the most invitations that can go out today. Try again tomorrow, or share a course code instead.", "rate_limited");
    }
    throw err;
  }
}

export async function invitationInfo(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("Invitation not found.");
  await ensureDepartmentHeadsSchema();
  const [inv] = await db()<{ id: string; email: string; role: string; status: string; expiresAt: string; institutionName: string; institutionKind: string; department: string | null }[]>`
    select v.id, v.email, v.role, v.status, v.expires_at, i.name as institution_name, i.kind as institution_kind, v.department
    from invitations v join institutions i on i.id = v.institution_id where v.id = ${id}`;
  if (!inv) throw notFound("Invitation not found.");
  return inv;
}

export async function acceptInvitation(user: Viewer, id: string, birthYear?: number | null) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("Invitation not found.");
  await ensureDepartmentHeadsSchema();
  await ensureInvitationBirthYearSchema();
  return db().begin(async (tx) => {
    const [inv] = await tx<{ id: string; institutionId: string; email: string; role: InstitutionRole; status: string; expiresAt: string; courseId: string | null; kind: string; department: string | null; statedBirthYear: number | null }[]>`
      select v.id, v.institution_id, v.email, v.role, v.status, v.expires_at, v.course_id, i.kind, v.department, v.stated_birth_year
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
    const { membershipId } = await addMember(tx, inv.institutionId, user.id, inv.role, "invitation");
    // A head of department takes the department named on the invitation (none: the whole institution).
    if (inv.role === SCOPABLE_ROLE) {
      await tx`update memberships set department = ${departmentForRole(inv.role, inv.department)}
        where id = ${membershipId} and role = ${SCOPABLE_ROLE}`;
    }
    await tx`update invitations set status = 'accepted' where id = ${inv.id}`;
    const by = birthYear ?? user.birthYear;
    // The birth year on the class list (spreadsheet import) also counts: a student it shows as under 16 needs a
    // guardian's consent even if they leave their own birth year out when accepting.
    const stated = inv.statedBirthYear ?? null;
    if (inv.role === "student" && (by != null || stated != null)) {
      await tx`update users set birth_year = coalesce(${by}, birth_year),
        needs_guardian_consent = needs_guardian_consent or ${guardianConsentNeeded(inv.kind, by)} or ${guardianConsentNeeded(inv.kind, stated)}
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
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("Invitation not found.");
  const [inv] = await db()<{ role: InstitutionRole; inviterId: string | null; courseId: string | null }[]>`
    select role, inviter_id, course_id from invitations where id = ${id} and institution_id = ${institutionId} and status = 'pending'`;
  if (!inv) throw notFound("Invitation not found.");
  assertCanAssignRole(actor, inv.role);
  if (!(await invitationInReach(actor, user.id, inv))) throw notFound("Invitation not found.");
  await db()`update invitations set status = 'canceled' where id = ${id}`;
  await audit(user, "invitation.cancel", { invitationId: id }, institutionId);
}

/** An invitation a head of department may see or cancel: one they sent, or one to their department's course. */
export async function invitationInReach(actor: Membership, actorUserId: string, inv: { inviterId: string | null; courseId: string | null }) {
  const department = await departmentOf(actor);
  if (department === null || inv.inviterId === actorUserId) return true;
  if (!inv.courseId) return false;
  const [c] = await db()<{ institutionId: string; department: string | null }[]>`select institution_id, department from spaces where id = ${inv.courseId}`;
  return !!c && reachCovers({ institutionId: actor.institutionId, department }, c);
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
  // A head of department changes only their department's students (not students of courses they merely teach:
  // a teacher can't suspend a student's whole account).
  if (target.role === "student") {
    const dept = await departmentStudentIds(actor);
    if (dept && !dept.includes(target.userId)) throw notFound("Member not found.");
  }
  if (target.status === status) return;
  await db().begin(async (tx) => {
    if (status === "active" && target.role === "student") await takeSeat(tx, institutionId);
    await tx`update memberships set status = ${status}, status_changed_at = now(), status_changed_by = ${user.id} where id = ${memberId}`;
  });
  await audit(user, `member.${status}`, { memberId, role: target.role }, institutionId);
}

/**
 * Changes a staff member's role. A head of department keeps the department passed (or, when none is passed, the one
 * they had); any other role has none.
 */
export async function changeRole(user: Viewer, institutionId: string, memberId: string, role: InstitutionRole, department?: string | null) {
  const actor = requirePermission(user, institutionId, {});
  const target = await targetMember(institutionId, memberId);
  assertCanManage(actor, target, user.id);
  assertCanAssignRole(actor, role);
  if ((target.role === "student") !== (role === "student")) {
    throw badRequest("Students and staff are managed separately. Invite the person with the new role instead.");
  }
  await ensureDepartmentHeadsSchema();
  if (role === SCOPABLE_ROLE && department !== undefined) {
    await db()`update memberships set role = ${role}, department = ${departmentForRole(role, department)} where id = ${memberId}`;
  } else if (role === SCOPABLE_ROLE) {
    await db()`update memberships set role = ${role} where id = ${memberId}`;
  } else {
    await db()`update memberships set role = ${role}, department = null where id = ${memberId}`;
  }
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
