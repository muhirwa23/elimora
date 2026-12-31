import { z } from "zod";
import { currentUser, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { acceptInvitation, invitationInfo } from "@/lib/tenancy";

function mask(email: string) {
  const [u, d] = email.split("@");
  return `${u.slice(0, 2)}${"•".repeat(Math.max(1, u.length - 2))}@${d}`;
}

/** Public details so the invitee sees who invited them; the full email is shown only to its owner. */
export const GET = route(async (_req, ctx: RouteContext<"/api/invitations/[id]">) => {
  const { id } = await ctx.params;
  const inv = await invitationInfo(id);
  const user = await currentUser();
  const mine = !!user && user.email.toLowerCase() === inv.email.toLowerCase();
  return Response.json({
    institutionName: inv.institutionName,
    institutionKind: inv.institutionKind,
    role: inv.role,
    email: mine ? inv.email : mask(inv.email),
    status: new Date(inv.expiresAt) < new Date() && inv.status === "pending" ? "expired" : inv.status,
    expiresAt: inv.expiresAt,
    signedIn: !!user,
    matchesUser: mine,
    // The department a head of department will lead, shown only to the person invited.
    department: mine ? inv.department : null,
  });
});

const body = z.object({ birthYear: z.coerce.number().int().min(1930).max(new Date().getFullYear() - 5).optional() }).default({});

export const POST = route(async (req, ctx: RouteContext<"/api/invitations/[id]">) => {
  const { id } = await ctx.params;
  const user = await requireUser();
  const input = body.parse(await req.json().catch(() => ({})));
  return Response.json(await acceptInvitation(user, id, input.birthYear ?? null));
});
