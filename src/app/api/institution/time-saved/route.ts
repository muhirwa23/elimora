import { z } from "zod";
import { db } from "@/lib/db";
import { can, requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { forbidden, readJson, route } from "@/lib/http";
import { courseScope } from "@/lib/reports";
import { DEFAULT_MINUTES, TIME_SAVED_TASKS, timeSavedReport } from "@/lib/time-saved";

/**
 * Lecturer time saved over the last 30, 90 or 365 days (?days=), for the courses this staff member can report on:
 * measured counts of what the app made and marked, and an estimate in hours from the school's minutes per task.
 */
export const GET = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  if (m.role === "contributor") throw forbidden("Material contributors don't have reports.");
  const raw = Number(new URL(req.url).searchParams.get("days"));
  const days = [30, 90, 365].includes(raw) ? raw : 90;
  const report = await timeSavedReport(m.institutionId, await courseScope(user, m), days);
  return Response.json({ ...report, defaults: DEFAULT_MINUTES, canEdit: can(m, { institution: ["update"] }) });
});

const minute = z.coerce.number().min(0).max(240);
const body = z.object({
  minutes: z.object(Object.fromEntries(TIME_SAVED_TASKS.map((k) => [k, minute])) as Record<(typeof TIME_SAVED_TASKS)[number], typeof minute>).nullable(),
});

/** Owners and admins set the minutes each task takes their staff by hand; null goes back to Algojua's starting figures. */
export const PATCH = route(async (req) => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  requirePermission(user, m.institutionId, { institution: ["update"] });
  const input = body.parse(await readJson(req));
  if (input.minutes) {
    await db()`update institutions set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('timeSavedMinutes', ${db().json(input.minutes as never)}::jsonb) where id = ${m.institutionId}`;
  } else {
    await db()`update institutions set settings = coalesce(settings, '{}'::jsonb) - 'timeSavedMinutes' where id = ${m.institutionId}`;
  }
  await audit(user, "institution.time_saved_minutes", { minutes: input.minutes }, m.institutionId);
  return Response.json({ ok: true });
});
