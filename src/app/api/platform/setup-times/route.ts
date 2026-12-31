import { requirePlatformAdmin, requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { platformSetupTimes } from "@/lib/setup";

/**
 * The Algojua team only (others get 404): median time from a lecturer's upload to its lesson, quiz and flashcards
 * being ready, across all courses, for material got ready at upload in the last 30 days. Counts only.
 */
export const GET = route(async () => {
  const user = await requireUser();
  requirePlatformAdmin(user);
  return Response.json(await platformSetupTimes(30));
});
