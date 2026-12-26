// Organisations that buy Algojua. A school, university or programme asks for access on the website; once a
// purchase is agreed, the Algojua team sets the organisation up (its licence and places) and invites its
// administrator, who sets their own password and runs the organisation's portal. No payment is taken in the app yet:
// a payment step can call setUpOrganisation later with the same input.
import crypto from "node:crypto";
import { db } from "../db";
import { badRequest, notFound } from "../http";
import { audit } from "../access";
import { appUrl, mailFrom, sendMail } from "../mail";
import type { Viewer } from "../auth";
import { slugify } from "../tenancy";
import { ensureOrganisationSchema } from "./schema";

export type OrgKind = "university" | "school" | "organisation" | "programme";
export const OWNER_INVITE_DAYS = 14;

export const KIND_LABEL: Record<OrgKind, string> = {
  university: "University",
  school: "Secondary school",
  organisation: "Training organisation",
  programme: "Learning programme",
};

/** The mailbox an address really reaches: no +tag, and no dots for Gmail. */
export function mailboxKey(email: string): string {
  const [local, domain = ""] = email.toLowerCase().split("@");
  let l = local.split("+")[0];
  if (domain === "gmail.com" || domain === "googlemail.com") l = l.replace(/\./g, "");
  return `${l}@${domain === "googlemail.com" ? "gmail.com" : domain}`;
}

/**
 * Who hears about a new organisation request: TEAM_EMAIL (comma-separated) if set, and the newest Algojua team
 * accounts. With neither, the mailbox Algojua sends from, so a request on a fresh install still reaches a person.
 */
export async function teamNoticeAddresses(): Promise<string[]> {
  const fromEnv = (process.env.TEAM_EMAIL ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  const team = await db()<{ email: string }[]>`select email from users where platform_role = 'platform_admin' and email_verified order by created_at desc limit 5`;
  const out = [...new Set([...fromEnv, ...team.map((t) => t.email.toLowerCase())])];
  if (out.length) return out;
  const sender = mailFrom().match(/<([^>]+)>/)?.[1];
  return sender ? [sender.toLowerCase()] : [];
}

export interface RequestInput {
  organisationName: string;
  kind: OrgKind;
  contactName: string;
  email: string;
  phone?: string | null;
  students?: number | null;
  message?: string | null;
}

/** A request from the website. The Algojua team is told by email; nothing is set up until they agree a purchase. */
export async function submitRequest(input: RequestInput): Promise<{ id: string }> {
  await ensureOrganisationSchema();
  const sql = db();
  const [row] = await sql<{ id: string }[]>`
    insert into organisation_requests (organisation_name, kind, contact_name, email, phone, students, message)
    values (${input.organisationName}, ${input.kind}, ${input.contactName}, ${input.email}, ${input.phone || null}, ${input.students ?? null}, ${input.message || null})
    returning id`;
  for (const to of await teamNoticeAddresses()) {
    await sendMail(
      to,
      `New organisation request: ${input.organisationName}`,
      `${input.contactName} asked about Algojua for ${input.organisationName} (${KIND_LABEL[input.kind]}).\n\nStudents: ${input.students ?? "not given"}\n\nSee it and set the organisation up in the Algojua team console:\n${appUrl("/platform/organisations")}\n`,
      "notice",
    ).catch(() => {});
  }
  // The person who asked gets a short receipt. It repeats nothing they typed, so the form can't be used to send
  // someone else a message that looks like it comes from Algojua.
  await sendMail(
    input.email,
    "We've received your request for Algojua",
    `Hello,\n\nThank you for asking about Algojua for your organisation. The Algojua team will contact you about a plan.\n\nOnce it's agreed, you'll get an email with a link to create your administrator login. From there you can add staff, courses and students.\n\nIf you didn't ask about Algojua, you can ignore this email.\n`,
    "notice",
  ).catch(() => {});
  return { id: row.id };
}

export async function listRequests(status: "open" | "all" = "open") {
  await ensureOrganisationSchema();
  return db()`
    select r.id, r.organisation_name, r.kind, r.contact_name, r.email, r.phone, r.students, r.message, r.status, r.institution_id,
      r.created_at, r.handled_at, i.name as institution_name
    from organisation_requests r left join institutions i on i.id = r.institution_id
    where ${status === "all"} or r.status = 'open'
    order by (r.status = 'open') desc, r.created_at desc limit 200`;
}

export async function declineRequest(user: Viewer, id: string) {
  await ensureOrganisationSchema();
  const rows = await db()`update organisation_requests set status = 'declined', handled_by = ${user.id}, handled_at = now()
    where id = ${id} and status = 'open' returning id`;
  if (!rows.length) throw notFound("Request not found or already handled.");
  await audit(user, "platform.organisation_request_decline", { requestId: id });
}

export interface SetUpInput {
  name: string;
  kind: OrgKind;
  adminEmail: string;
  plan: "pilot" | "standard";
  seats: number;
  startsOn: string;
  endsOn: string;
  notes?: string | null;
  requestId?: string | null;
}

/**
 * Sets up a paying organisation: the institution, its licence for the agreed places and period, and an invitation
 * for its administrator to become its owner. The administrator creates their own login from the email; no password
 * is made up or sent by Algojua.
 */
export async function setUpOrganisation(user: Viewer, input: SetUpInput): Promise<{ institutionId: string; invitationId: string; invitationSent: boolean }> {
  await ensureOrganisationSchema();
  const sql = db();
  const email = input.adminEmail.trim().toLowerCase();
  const out = await sql.begin(async (tx) => {
    if (input.requestId) {
      const [req] = await tx<{ status: string }[]>`select status from organisation_requests where id = ${input.requestId} for update`;
      if (!req) throw notFound("Request not found.");
      if (req.status !== "open") throw badRequest("That request has already been handled.");
    }
    const slug = `${slugify(input.name)}-${crypto.randomBytes(3).toString("hex")}`;
    const [inst] = await tx<{ id: string }[]>`
      insert into institutions (name, kind, slug, settings) values (${input.name}, ${input.kind}, ${slug}, '{}'::jsonb) returning id`;
    await tx`insert into licences (institution_id, plan, seats, starts_on, ends_on, notes, created_by)
      values (${inst.id}, ${input.plan}, ${input.seats}, ${input.startsOn}, ${input.endsOn}, ${input.notes || null}, ${user.id})`;
    const [inv] = await tx<{ id: string }[]>`
      insert into invitations (institution_id, email, role, status, expires_at, inviter_id)
      values (${inst.id}, ${email}, 'owner', 'pending', now() + ${`${OWNER_INVITE_DAYS} days`}::interval, ${user.id}) returning id`;
    if (input.requestId) {
      await tx`update organisation_requests set status = 'done', institution_id = ${inst.id}, handled_by = ${user.id}, handled_at = now()
        where id = ${input.requestId}`;
    }
    await tx`insert into audit_log (institution_id, user_id, action, detail)
      values (${inst.id}, ${user.id}, 'platform.organisation_setup', ${tx.json({ plan: input.plan, seats: input.seats, startsOn: input.startsOn, endsOn: input.endsOn, requestId: input.requestId ?? null })})`;
    return { institutionId: inst.id, invitationId: inv.id };
  });
  // Everything is saved by now; a mail problem is reported, not turned into an error that invites a second set-up.
  const invitationSent = await sendOwnerInvite(email, input.name, out.invitationId);
  return { ...out, invitationSent };
}

async function sendOwnerInvite(email: string, organisation: string, invitationId: string): Promise<boolean> {
  return sendMail(
    email,
    `${organisation} is set up on Algojua: create your administrator login`,
    `Hello,\n\n${organisation} is set up on Algojua, and you are its administrator.\n\n1. Open this link and choose "Create an account", using this email address. You choose your own password.\n${appUrl(`/invite/${invitationId}`)}\n2. Confirm your email from the message we send you.\n3. Press "Accept invitation". You'll go straight to the organisation portal, where you add staff, courses and enrollment codes for your students.\n\nLater, sign in at ${appUrl("/institution/login")}.\n\nThis link works for ${OWNER_INVITE_DAYS} days.\n`,
    "invitation",
  ).then(
    () => true,
    (err) => {
      console.error("owner invitation mail failed", err);
      return false;
    },
  );
}

/** Sends the administrator's invitation again (a new link; the old one stops working). */
export async function resendOwnerInvite(user: Viewer, institutionId: string, adminEmail?: string): Promise<{ invitationId: string; invitationSent: boolean }> {
  await ensureOrganisationSchema();
  const sql = db();
  const { id, email, name } = await sql.begin(async (tx) => {
    // Locked, so two resends at once can't both leave a live invitation, and the owner check can't go stale.
    const [inst] = await tx<{ name: string }[]>`select name from institutions where id = ${institutionId} for update`;
    if (!inst) throw notFound("Organisation not found.");
    const [owner] = await tx`select 1 from memberships where institution_id = ${institutionId} and role = 'owner' and status = 'active'`;
    if (owner) throw badRequest("This organisation already has an administrator.");
    const [last] = await tx<{ email: string }[]>`select email from invitations where institution_id = ${institutionId} and role = 'owner' order by created_at desc limit 1`;
    const to = (adminEmail ?? last?.email ?? "").trim().toLowerCase();
    if (!to) throw badRequest("Add the administrator's email.");
    await tx`update invitations set status = 'canceled' where institution_id = ${institutionId} and role = 'owner' and status = 'pending'`;
    const [inv] = await tx<{ id: string }[]>`
      insert into invitations (institution_id, email, role, status, expires_at, inviter_id)
      values (${institutionId}, ${to}, 'owner', 'pending', now() + ${`${OWNER_INVITE_DAYS} days`}::interval, ${user.id}) returning id`;
    return { id: inv.id, email: to, name: inst.name };
  });
  await audit(user, "platform.owner_invite_resend", { invitationId: id }, institutionId);
  const invitationSent = await sendOwnerInvite(email, name, id);
  return { invitationId: id, invitationSent };
}

/** The organisation's administrator invitation, for the team console. */
export async function ownerInviteStatus(institutionId: string) {
  await ensureOrganisationSchema();
  const sql = db();
  const [owner] = await sql<{ name: string; email: string }[]>`
    select u.name, u.email from memberships m join users u on u.id = m.user_id where m.institution_id = ${institutionId} and m.role = 'owner' and m.status = 'active' limit 1`;
  const [pending] = await sql<{ email: string; expiresAt: Date; status: string; expired: boolean }[]>`
    select email, expires_at, status, (status <> 'pending' or expires_at < now()) as expired from invitations where institution_id = ${institutionId} and role = 'owner' order by created_at desc limit 1`;
  return { owner: owner ?? null, invitation: pending ?? null };
}
