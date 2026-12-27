import { requirePermission, requireStaffInstitution, requireUser } from "@/lib/auth";
import { providerFor, testProvider } from "@/lib/ai/provider";
import { checkProviderBaseUrl } from "@/lib/ai/provider-url";
import { route } from "@/lib/http";

export const POST = route(async () => {
  const user = await requireUser();
  const inst = requirePermission(user, requireStaffInstitution(user).institutionId, { institution: ["update"] }).institutionId;
  const p = await providerFor(inst);
  if (!p) return Response.json({ ok: false, message: "No provider saved yet." });
  // A provider saved before this check (or changed in the database) is checked again before the server calls it.
  if (p.source === "institution") await checkProviderBaseUrl(p.baseUrl);
  return Response.json(await testProvider(p));
});
