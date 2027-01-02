import { enabledSocialProviders } from "@/lib/identity/social";

export const dynamic = "force-dynamic";

/** Which sign-in buttons to show: Google and Microsoft appear once their app keys are set on the server. */
export async function GET() {
  return Response.json({ providers: enabledSocialProviders() }, { headers: { "cache-control": "no-store" } });
}
