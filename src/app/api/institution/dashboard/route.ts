import { db } from "@/lib/db";
import { can, requireStaffInstitution, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { institutionDashboard } from "@/lib/reports";
import { seatStatus } from "@/lib/tenancy";

export const GET = route(async () => {
  const user = await requireUser();
  const m = requireStaffInstitution(user);
  const data = await institutionDashboard(user, m);
  return Response.json({ ...data, seats: can(m, { licence: ["view"] }) ? await seatStatus(db(), m.institutionId) : null });
});
