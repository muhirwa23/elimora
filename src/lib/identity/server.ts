import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { admin, organization } from "better-auth/plugins";
import { adminAc, userAc } from "better-auth/plugins/admin/access";
import pg from "pg";
import { sslFor } from "../dbssl";
import { db } from "../db";
import { hashPassword, verifyPassword } from "../crypto";
import { appUrl, sendMail } from "../mail";
import { nameProblem } from "../names";
import { ac, roles } from "./permissions";
import { safeProviderName, socialProviderOptions } from "./social";

// Better Auth reads bigint counters (rate limits) as numbers.
pg.types.setTypeParser(20, (v) => Number(v));

const g = globalThis as unknown as { __elimoraAuthPool?: pg.Pool };
function pool(): pg.Pool {
  if (!g.__elimoraAuthPool) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    const parsed = Number(process.env.DB_POOL_MAX);
    const max = Number.isFinite(parsed) && parsed > 0 ? parsed : (process.env.VERCEL === "1" ? 2 : 5);
    g.__elimoraAuthPool = new pg.Pool({ connectionString: url, max, ssl: sslFor(url) ? {} : undefined });
  }
  return g.__elimoraAuthPool;
}

function secret(): string {
  const s = process.env.BETTER_AUTH_SECRET || process.env.APP_SECRET;
  if (!s || s.length < 32) {
    if (process.env.NODE_ENV === "production") throw new Error("APP_SECRET (or BETTER_AUTH_SECRET) must be at least 32 characters.");
    return "elimora-dev-secret-not-for-production-use-0000";
  }
  return s;
}

/** Endpoints Algojua does not expose: membership changes go through Algojua's own services, which apply seat, role and status rules. */
const DISABLED = [
  // Sign-up goes through /api/register, which validates the path (code, institution) and rate-limits.
  "/sign-up/email",
  "/organization/create", "/organization/update", "/organization/delete", "/organization/check-slug",
  "/organization/invite-member", "/organization/accept-invitation", "/organization/reject-invitation",
  "/organization/cancel-invitation", "/organization/get-invitation", "/organization/list-invitations",
  "/organization/list-user-invitations", "/organization/remove-member", "/organization/update-member-role",
  "/organization/leave", "/organization/list-members", "/organization/get-full-organization",
  "/organization/create-role", "/organization/delete-role", "/organization/update-role", "/organization/list-roles", "/organization/get-role",
  "/organization/create-team", "/organization/update-team", "/organization/remove-team", "/organization/list-teams",
  "/organization/add-team-member", "/organization/remove-team-member", "/organization/list-team-members",
  "/organization/list-user-teams", "/organization/set-active-team",
  "/admin/impersonate-user", "/admin/stop-impersonating", "/admin/set-user-password", "/admin/create-user", "/admin/remove-user", "/admin/update-user",
  // Platform-admin rights are granted only from the server (scripts/platform-admin.ts), never over the web.
  "/admin/set-role",
  // Google or Microsoft sign-in makes or finds the account by its verified email; adding another provider to a
  // signed-in account (which would let that provider sign in to it later) isn't offered.
  "/link-social", "/unlink-account",
];

const ts = { createdAt: "created_at", updatedAt: "updated_at" };

function build() {
  return betterAuth({
    appName: "Algojua",
    baseURL: appUrl(),
    secret: secret(),
    database: pool(),
    telemetry: { enabled: false },
    trustedOrigins: [appUrl(), ...(process.env.TRUSTED_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean) ?? [])],
    disabledPaths: DISABLED,
    socialProviders: socialProviderOptions(),
    databaseHooks: {
      user: {
        create: {
          // Names from Google or Microsoft follow Algojua's name rules; an unusable one is replaced, never refused.
          before: async (data) => ({ data: { ...data, name: safeProviderName(data.name, data.email) } }),
          // Every account has its own library from the start, however it was made (email, Google, Microsoft).
          after: async (user) => {
            await db()`insert into spaces (institution_id, kind, name, owner_id)
              select null, 'personal', 'My library', ${user.id}::uuid
              where not exists (select 1 from spaces where owner_id = ${user.id}::uuid and kind = 'personal')`;
          },
        },
        update: {
          before: async (data) => {
            if (typeof data.name === "string") {
              const name = data.name.trim();
              const problem = nameProblem(name);
              if (problem) throw new APIError("BAD_REQUEST", { message: problem });
              return { data: { ...data, name } };
            }
            return { data };
          },
        },
      },
    },
    advanced: {
      cookiePrefix: "elimora",
      database: { generateId: "uuid" },
      // Vercel sets X-Vercel-Forwarded-For; Caddy replaces X-Forwarded-For with the real client address; private hops are skipped from the right.
      // Without a usable header, Better Auth puts every visitor in one shared rate-limit bucket in production.
      ipAddress: { ipAddressHeaders: ["x-vercel-forwarded-for", "x-forwarded-for", "cf-connecting-ip", "x-real-ip"], trustedProxies: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.1/32"] },
    },
    user: {
      modelName: "users",
      fields: { emailVerified: "email_verified", ...ts },
      additionalFields: {
        language: { type: "string", required: false, defaultValue: "en", input: false },
        plan: { type: "string", required: false, defaultValue: "free", input: false },
        birthYear: { type: "number", required: false, fieldName: "birth_year", input: false },
        needsGuardianConsent: { type: "boolean", required: false, defaultValue: false, fieldName: "needs_guardian_consent", input: false },
        onboardedAt: { type: "date", required: false, fieldName: "onboarded_at", input: false },
      },
    },
    session: {
      modelName: "auth_sessions",
      fields: { expiresAt: "expires_at", ipAddress: "ip_address", userAgent: "user_agent", userId: "user_id", ...ts },
      expiresIn: 7 * 24 * 3600,
      updateAge: 24 * 3600,
    },
    account: {
      modelName: "accounts",
      // Google and Microsoft hand back tokens with a sign-in; Algojua doesn't use them, and keeps them encrypted.
      encryptOAuthTokens: true,
      fields: {
        accountId: "account_id", providerId: "provider_id", userId: "user_id", accessToken: "access_token",
        refreshToken: "refresh_token", idToken: "id_token", accessTokenExpiresAt: "access_token_expires_at",
        refreshTokenExpiresAt: "refresh_token_expires_at", ...ts,
      },
    },
    verification: { modelName: "verifications", fields: { expiresAt: "expires_at", ...ts } },
    rateLimit: {
      enabled: process.env.ELIMORA_AUTH_RATE_LIMIT !== "off",
      storage: "database",
      modelName: "rate_limits",
      fields: { lastRequest: "last_request" },
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 600, max: 20 },
        "/sign-up/email": { window: 3600, max: 20 },
        "/request-password-reset": { window: 3600, max: 5 },
        "/send-verification-email": { window: 3600, max: 5 },
        "/sign-in/social": { window: 600, max: 30 },
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 8,
      maxPasswordLength: 200,
      autoSignIn: false,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 3600,
      password: {
        hash: async (password) => hashPassword(password),
        verify: async ({ hash, password }) => verifyPassword(password, hash),
      },
      sendResetPassword: async ({ user, url }) => {
        await sendMail(user.email, "Reset your Algojua password",
          `Hello ${user.name},\n\nUse this link to choose a new password. It works once and expires in one hour:\n${url}\n\nIf you didn't ask for this, you can ignore this email.`,
          "reset_password");
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 24 * 3600,
      sendVerificationEmail: async ({ user, url }) => {
        await sendMail(user.email, "Confirm your email for Algojua",
          `Hello ${user.name},\n\nConfirm your email address to start using Algojua:\n${url}\n\nThe link expires in 24 hours.`,
          "verify_email");
      },
    },
    plugins: [
      organization({
        ac,
        roles,
        allowUserToCreateOrganization: false,
        membershipLimit: 1_000_000,
        creatorRole: "owner",
        schema: {
          organization: {
            modelName: "institutions",
            fields: { createdAt: "created_at" },
            additionalFields: { kind: { type: "string", required: true, input: true } },
          },
          member: { modelName: "memberships", fields: { organizationId: "institution_id", userId: "user_id", createdAt: "created_at" } },
          invitation: {
            modelName: "invitations",
            fields: { organizationId: "institution_id", expiresAt: "expires_at", inviterId: "inviter_id", createdAt: "created_at" },
          },
          session: { fields: { activeOrganizationId: "active_organization_id" } },
        },
      }),
      admin({
        adminRoles: ["platform_admin"],
        roles: { platform_admin: adminAc, user: userAc },
        defaultRole: "user",
        schema: {
          user: { fields: { role: "platform_role", banned: "banned", banReason: "ban_reason", banExpires: "ban_expires" } },
          session: { fields: { impersonatedBy: "impersonated_by" } },
        },
      }),
      nextCookies(),
    ],
  });
}

type Auth = ReturnType<typeof build>;
const ga = globalThis as unknown as { __elimoraAuth?: Auth };
export function auth(): Auth {
  if (!ga.__elimoraAuth) ga.__elimoraAuth = build();
  return ga.__elimoraAuth;
}
