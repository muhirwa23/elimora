// Staff side of the safety checks: who may review, and the shared guard for the portal's safety routes.
import { requireStaffInstitution, type Membership, type Viewer } from "../auth";
import { forbidden } from "../http";
import { ensureSafetySchema } from "../schema-0025";
import { canReviewSafety } from "./people";

/** The institution whose flags this person may review, or 403. A lecturer who isn't a safety contact gets 403. */
export async function requireSafetyReviewer(user: Viewer): Promise<Membership> {
  const m = requireStaffInstitution(user);
  if (!(await canReviewSafety(user, m))) throw forbidden("Only the institution's safety contacts, owners and admins can see safety flags.");
  await ensureSafetySchema();
  return m;
}
