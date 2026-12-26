import { z } from "zod";
import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { readJson, route } from "@/lib/http";
import { nameProblem } from "@/lib/names";
import { setUpOrganisation } from "@/lib/onboarding/organisations";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-01-31.");
const body = z
  .object({
    name: z.string().trim().min(2).max(120).refine((n) => !nameProblem(n, 2, 120), "Names can't contain web addresses or special characters."),
    kind: z.enum(["university", "school", "organisation", "programme"]),
    adminEmail: z.string().trim().toLowerCase().email().max(160),
    plan: z.enum(["pilot", "standard"]),
    seats: z.number().int().min(1).max(100000),
    startsOn: date,
    endsOn: date,
    notes: z.string().trim().max(500).optional(),
    requestId: z.string().uuid().optional(),
  })
  .refine((b) => b.endsOn >= b.startsOn, { message: "The end date must be on or after the start date.", path: ["endsOn"] });

/**
 * The Algojua team only: set up an organisation once its purchase is agreed: the organisation, its licence and an
 * invitation for its administrator, who creates their own login from the email.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  const input = body.parse(await readJson(req));
  return Response.json(await setUpOrganisation(user, input));
});
