import { z } from "zod";
import { db } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { hashPassword, joinCode } from "@/lib/crypto";
import { badRequest, readJson, route } from "@/lib/http";
import { audit } from "@/lib/access";
import { clientIp, rateLimit } from "@/lib/ratelimit";

const common = {
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(160),
  password: z.string().min(8, "Use at least 8 characters").max(200),
};

const body = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("institution"), institutionName: z.string().trim().min(2).max(120), kind: z.enum(["university", "school"]), ...common }),
  z.object({ mode: z.literal("personal"), ...common }),
  z.object({
    mode: z.literal("join"),
    code: z.string().trim().toUpperCase().min(4).max(12),
    birthYear: z.coerce.number().int().min(1930).max(new Date().getFullYear()).optional(),
    ...common,
  }),
]);

export const POST = route(async (req) => {
  rateLimit(`signup:ip:${clientIp(req)}`, 20, 60 * 60_000);
  const input = body.parse(await readJson(req));
  const sql = db();
  const [taken] = await sql`select 1 from users where lower(email) = ${input.email}`;
  if (taken) throw badRequest("An account with this email already exists. Sign in instead.");
  const passwordHash = hashPassword(input.password);

  const userId = await sql.begin(async (tx) => {
    if (input.mode === "institution" || input.mode === "personal") {
      const [inst] = await tx<{ id: string }[]>`
        insert into institutions (name, kind, settings)
        values (${input.mode === "institution" ? input.institutionName : `${input.name}'s study space`},
                ${input.mode === "institution" ? input.kind : "personal"},
                ${tx.json({ staffCode: joinCode() })})
        returning id`;
      const [u] = await tx<{ id: string }[]>`
        insert into users (institution_id, email, name, password_hash, role)
        values (${inst.id}, ${input.email}, ${input.name}, ${passwordHash}, 'admin') returning id`;
      await tx`insert into spaces (institution_id, kind, name, owner_id) values (${inst.id}, 'personal', 'My library', ${u.id})`;
      return u.id;
    }
    // Joining with a class code (student) or a staff code (lecturer).
    const [space] = await tx<{ id: string; institutionId: string }[]>`select id, institution_id from spaces where join_code = ${input.code} and kind = 'class'`;
    const [staff] = space
      ? []
      : await tx<{ id: string }[]>`select id from institutions where settings->>'staffCode' = ${input.code}`;
    if (!space && !staff) throw badRequest("That code doesn't match any class. Check it with your lecturer.");
    const institutionId = space ? space.institutionId : staff.id;
    const role = space ? "student" : "lecturer";
    const age = input.birthYear ? new Date().getFullYear() - input.birthYear : null;
    if (role === "student" && !input.birthYear) throw badRequest("Please add your year of birth.");
    const needsConsent = role === "student" && age !== null && age < 16;
    const [u] = await tx<{ id: string }[]>`
      insert into users (institution_id, email, name, password_hash, role, birth_year, needs_guardian_consent)
      values (${institutionId}, ${input.email}, ${input.name}, ${passwordHash}, ${role}, ${input.birthYear ?? null}, ${needsConsent})
      returning id`;
    if (space) await tx`insert into space_members (space_id, user_id, role) values (${space.id}, ${u.id}, 'student')`;
    await tx`insert into spaces (institution_id, kind, name, owner_id) values (${institutionId}, 'personal', 'My library', ${u.id})`;
    return u.id;
  });

  await createSession(userId);
  await audit({ id: userId } as never, "signup", { mode: input.mode });
  return Response.json({ ok: true });
});
