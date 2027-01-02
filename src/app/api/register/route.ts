import { z } from "zod";
import { APIError } from "better-auth/api";
import { db } from "@/lib/db";
import { auth } from "@/lib/identity/server";
import { badRequest, HttpError, readJson, route } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { checkCode, createInstitution, normaliseCode } from "@/lib/tenancy";
import { audit } from "@/lib/access";
import { nameProblem } from "@/lib/names";
import { appUrl, sendMail } from "@/lib/mail";
import { hashPassword } from "@/lib/crypto";

const common = {
  name: z.string().trim().min(2).max(80).refine((n) => !nameProblem(n), "Names can't contain web addresses or special characters."),
  email: z.string().trim().toLowerCase().email().max(160),
  password: z.string().min(8, "Use at least 8 characters").max(200),
  /** Same-site page to open after the email is confirmed (e.g. an invitation). */
  next: z.string().max(200).regex(/^\/(?![\/\\])[\w\-\/?=&.%]*$/, "Invalid next page").optional(),
};
const thisYear = new Date().getFullYear();

const body = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("personal"), ...common }),
  z.object({
    mode: z.literal("institution"),
    institutionName: z.string().trim().min(2).max(120).refine((n) => !nameProblem(n, 2, 120), "Names can't contain web addresses or special characters."),
    kind: z.enum(["university", "school", "organisation", "programme"]),
    ...common,
  }),
  z.object({
    mode: z.literal("code"),
    code: z.string().trim().min(4).max(20),
    /** Older clients said what they were joining; the current sign-up form doesn't send it. */
    expect: z.enum(["institution", "sponsored"]).optional(),
    birthYear: z.coerce.number().int().min(1930).max(thisYear - 5).optional(),
    ...common,
  }),
]);

/**
 * One registration endpoint for every portal. Better Auth creates the identity and sends the verification email;
 * Algojua adds what the chosen path needs. Codes are checked now and redeemed after the email is confirmed.
 */
export const POST = route(async (req) => {
  await rateLimit(`register:${clientIp(req)}`, 20, 60 * 60_000);
  const input = body.parse(await readJson(req));
  const sql = db();
  if (input.mode === "code") {
    const code = await checkCode(sql, input.code);
    if (input.expect === "sponsored" && code.purpose !== "sponsored") {
      throw badRequest(`This code is for ${code.institutionName}, not a sponsored programme.`);
    }
    if (input.expect === "institution" && code.purpose === "sponsored") {
      throw badRequest(`This is a sponsored programme code from ${code.institutionName}.`);
    }
    if (code.institutionKind === "school" && !input.birthYear) throw badRequest("Please add your year of birth to join a school.");
  }
  const [taken] = await sql`select 1 from users where lower(email) = ${input.email}`;
  if (taken) {
    // Same answer as a new sign-up, so the form can't be used to find out who has an account (many learners are minors).
    // The owner of the address gets a note instead, at most a few times an hour. The password is still hashed so
    // the reply takes about as long as a real sign-up.
    hashPassword(input.password);
    const allowed = await rateLimit(`signup-exists:${input.email}`, 3, 3600_000).then(() => true, () => false);
    if (allowed) {
      await sendMail(input.email, "You already have an Algojua account",
        `Someone, perhaps you, tried to create an Algojua account with this email address. You already have one.\n\nSign in: ${appUrl("/login")}\nForgot your password? ${appUrl("/forgot-password")}\n\nIf it wasn't you, you can ignore this email. Your account hasn't changed.\n`,
        "notice").catch(() => {});
    }
    return Response.json({ ok: true, verifyEmail: true, email: input.email });
  }

  let userId: string;
  try {
    const res = await auth().api.signUpEmail({
      body: { name: input.name, email: input.email, password: input.password, callbackURL: input.next ?? "/app/welcome" },
      headers: req.headers,
    });
    userId = res.user.id;
  } catch (err) {
    if (err instanceof APIError) throw new HttpError(err.statusCode === 422 ? 400 : err.statusCode, err.body?.message || "Couldn't create the account.");
    throw err;
  }

  try {
    await sql.begin(async (tx) => {
      // The account's own library (made already when the account was created; kept here for older set-ups).
      await tx`insert into spaces (institution_id, kind, name, owner_id) select null, 'personal', 'My library', ${userId}::uuid
        where not exists (select 1 from spaces where owner_id = ${userId}::uuid and kind = 'personal')`;
      if (input.mode === "institution") {
        const institutionId = await createInstitution(tx, userId, { name: input.institutionName, kind: input.kind });
        await tx`insert into audit_log (institution_id, user_id, action, detail) values (${institutionId}, ${userId}, 'institution.create', '{}'::jsonb)`;
      }
      if (input.mode === "code") {
        await tx`update users set pending_code = ${normaliseCode(input.code)}, birth_year = ${input.birthYear ?? null} where id = ${userId}`;
      }
    });
  } catch (err) {
    await sql`delete from users where id = ${userId}`;
    throw err;
  }
  await audit({ id: userId }, "signup", { mode: input.mode });
  return Response.json({ ok: true, verifyEmail: true, email: input.email });
});
