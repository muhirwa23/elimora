import { z } from "zod";
import { db } from "@/lib/db";
import { requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { readJson, route } from "@/lib/http";
import { nameProblem } from "@/lib/names";

export const GET = route(async () => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  const [inst] = await db()`select id, name, kind, slug, country, status, created_at from institutions where id = ${m.institutionId}`;
  return Response.json({ institution: inst });
});

const body = z.object({ name: z.string().trim().min(2).max(120).refine((n) => !nameProblem(n, 2, 120), "Names can't contain web addresses or special characters.") });

export const PATCH = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  requirePermission(user, m.institutionId, { institution: ["update"] });
  const input = body.parse(await readJson(req));
  await db()`update institutions set name = ${input.name} where id = ${m.institutionId}`;
  await audit(user, "institution.update", { name: input.name }, m.institutionId);
  return Response.json({ ok: true });
});
