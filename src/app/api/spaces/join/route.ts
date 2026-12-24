import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { badRequest, readJson, route } from "@/lib/http";

const body = z.object({ code: z.string().trim().toUpperCase().min(4).max(12) });

export const POST = route(async (req) => {
  const user = await requireUser();
  const { code } = body.parse(await readJson(req));
  const [space] = await db()<{ id: string; institutionId: string }[]>`select id, institution_id from spaces where join_code = ${code} and kind = 'class'`;
  if (!space || space.institutionId !== user.institutionId) throw badRequest("That code doesn't match a class at your school.");
  await db()`insert into space_members (space_id, user_id, role) values (${space.id}, ${user.id}, ${user.role === "student" ? "student" : "lecturer"})
    on conflict do nothing`;
  return Response.json({ id: space.id });
});
