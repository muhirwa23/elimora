import { requireRole, requireUser } from "@/lib/auth";
import { providerFor, testProvider } from "@/lib/ai/provider";
import { route } from "@/lib/http";

export const POST = route(async () => {
  const user = await requireUser();
  requireRole(user, "admin");
  const p = await providerFor(user.institutionId);
  if (!p) return Response.json({ ok: false, message: "No provider saved yet." });
  return Response.json(await testProvider(p));
});
