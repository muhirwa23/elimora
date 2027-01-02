import { describe, expect, it } from "vitest";
import { enabledSocialProviders, safeProviderName, socialProviderOptions } from "@/lib/identity/social";
import { socialErrorMessage } from "@/lib/identity/social-errors";

describe("Google and Microsoft sign-in", () => {
  it("turns on each provider only when both its keys are set", () => {
    expect(enabledSocialProviders({})).toEqual([]);
    expect(enabledSocialProviders({ GOOGLE_CLIENT_ID: "id" })).toEqual([]);
    expect(enabledSocialProviders({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: " s " })).toEqual(["google"]);
    expect(enabledSocialProviders({ MICROSOFT_CLIENT_ID: "id", MICROSOFT_CLIENT_SECRET: "s", GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: " " })).toEqual(["microsoft"]);
  });
  it("asks only for name and email, no photo, and needs a verified email", () => {
    const o = socialProviderOptions({ GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "gs", MICROSOFT_CLIENT_ID: "m", MICROSOFT_CLIENT_SECRET: "ms" });
    expect(o.google).toMatchObject({ clientId: "g", clientSecret: "gs", prompt: "select_account", requireEmailVerification: true });
    expect(o.google?.mapProfileToUser()).toEqual({ image: undefined });
    expect(o.microsoft).toMatchObject({ tenantId: "common", disableDefaultScope: true, scope: ["openid", "profile", "email"], disableProfilePhoto: true, requireEmailVerification: true });
    expect(o.microsoft && "authority" in o.microsoft).toBe(false);
    expect(socialProviderOptions({ MICROSOFT_CLIENT_ID: "m", MICROSOFT_CLIENT_SECRET: "ms", MICROSOFT_TENANT_ID: "abc" }).microsoft?.tenantId).toBe("abc");
    expect(socialProviderOptions({})).toEqual({});
  });
  it("keeps names within Algojua's rules without refusing a sign-in", () => {
    expect(safeProviderName("Keza Uwimana", "k@x.rw")).toBe("Keza Uwimana");
    expect(safeProviderName("see www.spam.com", "jean.claude_h@x.rw")).toBe("jean claude h");
    expect(safeProviderName("", "ab@x.rw")).toBe("ab");
    expect(safeProviderName(undefined, "a@x.rw")).toBe("Student");
    expect(safeProviderName("A<b>", "x@y.z")).toBe("A b");
  });
  it("turns error codes into plain messages", () => {
    expect(socialErrorMessage("account_not_linked")).toMatch(/already have an Algojua account/);
    expect(socialErrorMessage("EMAIL_NOT_VERIFIED")).toMatch(/Confirm your email/);
    expect(socialErrorMessage("access_denied")).toMatch(/cancelled/);
    expect(socialErrorMessage("whatever")).toMatch(/couldn't sign you in/);
  });
});
