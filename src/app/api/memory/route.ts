import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/access";
import { badRequest, readJson, route } from "@/lib/http";
import { forget, setProfile, studentMemory } from "@/lib/memory";

/** Everything the tutor remembers about the signed-in student, in every class, with where each memory came from. */
export const GET = route(async () => {
  const user = await requireUser();
  return Response.json(await studentMemory(user.id));
});

const profileBody = z.object({
  style: z.enum(["steps", "examples", "short", "visual"]).nullable().optional(),
  pace: z.enum(["slower", "normal", "faster"]).nullable().optional(),
  paused: z.boolean().optional(),
});

/** The student's own choices: how they like things explained, their pace, and memory on or paused. */
export const PATCH = route(async (req) => {
  const user = await requireUser();
  const input = profileBody.parse(await readJson(req));
  const profile = await setProfile(user.id, input);
  if (input.paused !== undefined) await audit(user, input.paused ? "memory.pause" : "memory.resume");
  return Response.json({ profile });
});

const uuid = z.string().regex(/^[0-9a-f-]{36}$/i);

/** Deletes one remembered idea (spaceId + key), everything in one class (spaceId), or everything (all=1). */
export const DELETE = route(async (req) => {
  const user = await requireUser();
  const q = new URL(req.url).searchParams;
  const spaceId = q.get("spaceId") ? uuid.parse(q.get("spaceId")) : undefined;
  const key = q.get("key") ? z.string().min(1).max(80).parse(q.get("key")) : undefined;
  if (key && !spaceId) throw badRequest("Say which class the idea is in.");
  if (!spaceId && q.get("all") !== "1") throw badRequest("Say what to delete.");
  const removed = await forget(user.id, { spaceId, key });
  await audit(user, "memory.delete", { scope: key ? "concept" : spaceId ? "class" : "all", removed });
  return Response.json({ removed });
});
