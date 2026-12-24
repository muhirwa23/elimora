import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { requireManage } from "@/lib/access";
import { joinCode } from "@/lib/crypto";
import { route } from "@/lib/http";

export const POST = route(async (_req, ctx: RouteContext<"/api/spaces/[id]/code">) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await requireManage(user, id);
  const code = joinCode();
  await db()`update spaces set join_code = ${code} where id = ${id} and kind = 'class'`;
  return Response.json({ joinCode: code });
});
