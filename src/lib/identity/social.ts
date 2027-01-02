// Sign-in with Google and Microsoft. Each turns on by itself once its app keys are set in the server's settings
// (Vercel > Settings > Environment Variables): GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, MICROSOFT_CLIENT_ID and
// MICROSOFT_CLIENT_SECRET (MICROSOFT_TENANT_ID optional: "common" lets in work, school and personal Microsoft
// accounts; a school's own tenant id lets in that school only). Without the keys the buttons don't show and the
// routes answer as if the provider didn't exist.
//
// Safety: Algojua asks only for the name and the email address (no photo, no access to mail or files, no refresh
// token), an email must be verified by the provider before an account is made or joined with it (Microsoft often
// doesn't verify, so those get Algojua's own confirmation email), and an existing password account is only joined
// when both sides have verified the same address.
import { nameProblem } from "../names";

type Env = Record<string, string | undefined>;

export const SOCIAL_PROVIDERS = ["google", "microsoft"] as const;
export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];

const set = (v: string | undefined) => (v ?? "").trim();

export function enabledSocialProviders(env: Env = process.env): SocialProvider[] {
  const out: SocialProvider[] = [];
  if (set(env.GOOGLE_CLIENT_ID) && set(env.GOOGLE_CLIENT_SECRET)) out.push("google");
  if (set(env.MICROSOFT_CLIENT_ID) && set(env.MICROSOFT_CLIENT_SECRET)) out.push("microsoft");
  return out;
}

/** Better Auth's `socialProviders` option for the providers whose keys are set. */
export function socialProviderOptions(env: Env = process.env) {
  const on = enabledSocialProviders(env);
  const noPhoto = () => ({ image: undefined });
  return {
    ...(on.includes("google")
      ? {
          google: {
            clientId: set(env.GOOGLE_CLIENT_ID),
            clientSecret: set(env.GOOGLE_CLIENT_SECRET),
            prompt: "select_account" as const,
            requireEmailVerification: true,
            mapProfileToUser: noPhoto,
          },
        }
      : {}),
    ...(on.includes("microsoft")
      ? {
          microsoft: {
            clientId: set(env.MICROSOFT_CLIENT_ID),
            clientSecret: set(env.MICROSOFT_CLIENT_SECRET),
            tenantId: set(env.MICROSOFT_TENANT_ID) || "common",
            // Only for local tests against a stand-in sign-in server; never set in production.
            ...(set(env.MICROSOFT_AUTHORITY) ? { authority: set(env.MICROSOFT_AUTHORITY) } : {}),
            prompt: "select_account" as const,
            disableDefaultScope: true,
            scope: ["openid", "profile", "email"],
            disableProfilePhoto: true,
            requireEmailVerification: true,
            mapProfileToUser: noPhoto,
          },
        }
      : {}),
  };
}

/**
 * A name from a provider made safe for Algojua's rules (no web addresses or odd characters), falling back to the
 * part of the email before the @, then to "Student". Signing in must never fail over a name.
 */
export function safeProviderName(name: unknown, email: unknown): string {
  const n = typeof name === "string" ? name.replace(/[\u0000-\u001f\u007f<>{}\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) : "";
  if (n && !nameProblem(n)) return n;
  const local = typeof email === "string" ? email.split("@")[0].replace(/[^\p{L}\p{N} ._-]/gu, " ").replace(/[._-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) : "";
  if (local && !nameProblem(local)) return local;
  return "Student";
}
