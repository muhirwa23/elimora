import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit, requireManage } from "@/lib/access";
import { readJson, route } from "@/lib/http";
import { classAdaptive, readSettings } from "@/lib/adaptive";
import { logStudentView } from "@/lib/privacy/access-log";

/** For the class's lecturer: the adaptive settings, where each student is heading and why, and whether it works. */
export const GET = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/adaptive">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space } = await requireManage(user, id);
  await logStudentView(user, { spaceId: id, institutionId: space.institutionId, what: "student next steps" });
  return Response.json(await classAdaptive(id));
});

const key = z.string().min(1).max(80);
const body = z.object({
  mode: z.enum(["adaptive", "follow"]).optional(),
  focus: z.array(key).max(10).optional(),
  focusUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  hidden: z.array(key).max(200).optional(),
  target: z.number().min(0.65).max(0.85).optional(),
  order: z.array(z.string().regex(/^[0-9a-f-]{36}$/i)).max(200).optional(),
});

/** The lecturer's choices: adaptive or their own order, a focus for the week, hidden topics, how hard practice is. */
export const PATCH = route(async (req, ctx: RouteContext<"/api/spaces/[id]/adaptive">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { space } = await requireManage(user, id);
  const input = body.parse(await readJson(req));
  const next = readSettings({ ...readSettings(space.settings.adaptive), ...input });
  // Only the adaptive part changes, so a lecturer saving other class settings at the same time loses nothing.
  await db()`update spaces set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{adaptive}', ${db().json(next as never)}) where id = ${id}`;
  await audit(user, "space.adaptive", { spaceId: id, ...input }, space.institutionId);
  return Response.json({ settings: next });
});
