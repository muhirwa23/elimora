import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { joinCode } from "@/lib/crypto";
import { forbidden, readJson, route } from "@/lib/http";
import { listSpaces } from "@/lib/views";

export const GET = route(async () => Response.json({ spaces: await listSpaces(await requireUser()) }));

const body = z.object({
  name: z.string().trim().min(2).max(120),
  subject: z.string().trim().max(80).optional(),
  level: z.string().trim().max(80).optional(),
  kind: z.enum(["class", "personal"]).default("class"),
});

export const POST = route(async (req) => {
  const user = await requireUser();
  const input = body.parse(await readJson(req));
  if (input.kind === "class" && user.role === "student") throw forbidden("Only lecturers can create classes. Create a personal space instead.");
  if (input.kind === "class" && user.institutionKind === "personal") throw forbidden("Personal accounts can create personal spaces.");
  const [space] = await db()`
    insert into spaces (institution_id, kind, name, subject, level, join_code, owner_id)
    values (${user.institutionId}, ${input.kind}, ${input.name}, ${input.subject ?? null}, ${input.level ?? null},
            ${input.kind === "class" ? joinCode() : null}, ${user.id})
    returning id`;
  if (input.kind === "class") {
    await db()`insert into space_members (space_id, user_id, role) values (${space.id}, ${user.id}, 'lecturer')`;
  }
  return Response.json({ id: space.id });
});
