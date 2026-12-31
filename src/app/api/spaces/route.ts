import { z } from "zod";
import { db } from "@/lib/db";
import { activeMemberships, can, isStaff, requirePermission, requireUser } from "@/lib/auth";
import { badRequest, readJson, route } from "@/lib/http";
import { listSpaces } from "@/lib/views";
import { rotateCourseCode } from "@/lib/tenancy";
import { departmentOf } from "@/lib/department-scope";

export const GET = route(async () => Response.json({ spaces: await listSpaces(await requireUser()) }));

const body = z.object({
  name: z.string().trim().min(2).max(120),
  subject: z.string().trim().max(80).optional(),
  level: z.string().trim().max(80).optional(),
  kind: z.enum(["class", "personal"]).default("class"),
  institutionId: z.string().uuid().optional(),
});

export const POST = route(async (req) => {
  const user = await requireUser();
  const input = body.parse(await readJson(req));
  const sql = db();
  if (input.kind === "personal") {
    const [space] = await sql`insert into spaces (institution_id, kind, name, subject, level, owner_id)
      values (null, 'personal', ${input.name}, ${input.subject ?? null}, ${input.level ?? null}, ${user.id}) returning id`;
    return Response.json({ id: space.id });
  }
  const staff = activeMemberships(user).filter((m) => isStaff(m) && can(m, { course: ["create"] }));
  const institutionId = input.institutionId ?? (staff.find((m) => m.institutionId === user.activeInstitutionId) ?? staff[0])?.institutionId;
  if (!institutionId) throw badRequest("Courses are created by institution staff. Create a personal space instead.");
  const m = requirePermission(user, institutionId, { course: ["create"] });
  // A head of department's new course goes in their department, as on the institution's Courses page.
  const department = await departmentOf(m);
  const [space] = await sql<{ id: string }[]>`
    insert into spaces (institution_id, kind, name, subject, level, owner_id, department)
    values (${institutionId}, 'class', ${input.name}, ${input.subject ?? null}, ${input.level ?? null}, ${user.id}, ${department}) returning id`;
  await sql`insert into space_members (space_id, user_id, role) values (${space.id}, ${user.id}, 'lecturer')`;
  await rotateCourseCode(user, { id: space.id, name: input.name, institutionId });
  return Response.json({ id: space.id });
});
