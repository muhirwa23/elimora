# Authentication and authorisation decision

Decision: **Better Auth 1.7 (MIT), embedded in the Next.js app, with its organization and admin plugins, on the existing Postgres.**
Status: decided 24 Dec 2026 (Step 1), implemented and tested in Step 2 (Better Auth 1.7.32, pinned).

## 1. Requirements (spec §9)
Individual registration and login; institution-specific login experiences; secure sessions; email verification; password reset; RBAC; organisation membership; invitation-based registration; organisation codes and enrollment; many users per institution; secure creation of admin/teacher accounts; central user management; activation/suspension/deactivation; authorisation on every API; institution admins limited to their own organisation; a separate restricted platform-admin environment; no duplicated auth logic between portals.

## 2. Options compared

| | Keycloak | Authentik | Better Auth |
|---|---|---|---|
| What it is | Standalone identity server (Java/Quarkus), Apache-2.0, CNCF project | Standalone identity server (Python/Django + Go), MIT core, paid enterprise tier | TypeScript library running inside our Next.js app, MIT |
| How Algojua talks to it | OIDC redirect to a separate login site; our app keeps its own copy of users/roles | OIDC/SAML redirect to a separate login site; same | Direct function and HTTP calls in the same process; same database |
| Multi-tenancy | "Organizations" feature (since Keycloak 25/26): members, invitations, org-scoped login | Groups, tenants (enterprise), flows | `organization` plugin: organisations, members, invitations, custom roles with an access-control model, membership limits |
| Institution-specific login | Login themes (FreeMarker) per realm or organisation — styled outside our design system | Flows and brands, styled outside our app | Our own React pages; each portal renders its own login and calls the same API |
| Email verification / reset | Built in, its own templates | Built in, its own templates | Built in; we send the mail (our templates, our outbox) |
| Suspend / deactivate | Disable user (global) | Deactivate user (global) | `admin` plugin ban (global) + our membership status (per institution) |
| Extra infrastructure | A second service with its own database schema and JVM memory, upgrades and backups | A second service plus worker; its own upgrades and backups | None: one more set of tables in our Postgres; one npm dependency |
| Fit with a 2 CPU / 4 GB single server (Stretch Cloud plan) | Weak: competes with app, worker, Postgres for memory [inferred] | Weak, same reason [inferred] | Good |
| Fit with our domain rules (seats, codes, minors' consent, course enrolment) | Rules live in our app anyway; two sources of truth for membership | Same | Rules live next to membership data, one transaction |
| SSO with schools' Google/Microsoft later | Excellent (SAML/OIDC broker) | Excellent | Good (social and generic OIDC plugins; SAML through an SSO plugin) |
| Maturity | Very mature, large enterprises | Mature, active | Younger (v1, 2024+), fast-moving, widely adopted in the TS ecosystem |

## 3. Why Better Auth
1. **Fit with the stack and architecture**: TypeScript + Next.js + Postgres already; Better Auth runs in-process on the same database, so membership, seats and enrollment codes can be checked and written in one transaction. Keycloak/Authentik would add a second identity database that must be kept in sync with ours.
2. **Operations**: Algojua runs on one small server. A separate JVM or Django identity service doubles the moving parts to patch, back up and monitor, for features (SAML, LDAP, federation) that R1 does not need.
3. **Institution-specific login experiences** are just our pages. With Keycloak/Authentik each would be a theme in another templating system, outside our design system.
4. **SaaS needs are covered by plugins we can read**: organisations, members, invitations, roles with permissions (`createAccessControl`), membership limits, admin ban/unban, rate limiting with database storage, email verification and password reset hooks.
5. **Migration**: it lets us keep our existing scrypt password hashes through a custom hash/verify function, so no existing user is forced to reset.

Trade-offs accepted:
- It is a library, not a hardened standalone IdP: we own the security of the pages and mail templates, and must follow its releases closely (pin exact version, read changelogs).
- Enterprise SSO (SAML with a university's directory) is weaker than Keycloak. If a large university demands SAML later, Keycloak can be added as an upstream identity provider behind Better Auth's generic OIDC without changing our membership model.

## 4. Integration architecture

```
Browser ── /login, /signup ───────────┐
       ── /institution/login ─────────┼──► /api/auth/[...all]  (Better Auth handler, one instance)
       ── /platform/login ────────────┘           │
                                                  ▼
                                     src/lib/auth/server.ts  betterAuth({...})
                                       • emailAndPassword (verification + reset)
                                       • organization plugin (institutions, memberships, invitations, roles)
                                       • admin plugin (platform_admin, ban)
                                       • rateLimit storage: database
                                       • telemetry: disabled
                                                  │ pg Pool (DATABASE_URL)
                                                  ▼
                       Postgres: users, accounts, auth_sessions, verifications,
                                 institutions, memberships, invitations (+ our tables)

Every other API route ──► src/lib/authz.ts
   requireSession() → user (+ platform role, ban state)
   requireMembership(institutionId, permission) → active member, active institution, role has permission
   resource helpers: courseAccess / documentAccess (derive institution from the resource)
```

- **Tables**: Better Auth models are mapped onto our snake_case tables (`user → users`, `organization → institutions`, `member → memberships`, `session → auth_sessions`, `account → accounts`, `verification → verifications`, `invitation → invitations`). IDs are Postgres UUIDs (`generateId: "uuid"`), so every existing foreign key to `users(id)` and `institutions(id)` keeps working.
- **Who writes memberships**: Better Auth owns identity, credentials, sessions, verification, reset and global bans. Every change to institution membership (invitations, acceptance, codes, role and status changes) goes through Algojua's one tenancy service (`src/lib/tenancy.ts`), because those changes must also apply seats, role rules and audit. The organization plugin's own HTTP endpoints that would bypass those rules are switched off (`disabledPaths` in `src/lib/identity/server.ts`); only `list`, `set-active`, `get-active-member(-role)` and `has-permission` stay on. Admin-plugin impersonation, set-password, create-user, update-user and remove-user are switched off too.
- **Custom flows on top of Better Auth** (our code, inside one transaction): enrollment-code redemption (validate code → check seats → create membership with `access_source` → course/group enrolment → redemption row); invitation acceptance with seat check; institution creation (organisation + owner + trial licence).
- **Sessions**: database sessions, cookie `elimora.session_token`, `HttpOnly`, `SameSite=Lax`, `Secure` in production, 7-day expiry refreshed daily. Cookie cache **off**, so a ban or suspension applies on the next request. The session's `activeOrganizationId` selects the institution in the institution portal.
- **Roles**: institution roles (owner, admin, coordinator, course_admin, teacher, contributor, student) defined once with `createAccessControl` and used both by Better Auth (invitations, member management) and by our `authz.ts` checks. Platform role (`platform_admin`) lives on the user and is checked only by `/platform` routes.
- **Account states**: global — active / banned (platform admin, revokes all sessions). Per institution — membership `active / suspended / deactivated`, checked on every request in `authz.ts`. Institution — `active / suspended` (platform admin).
- **Email**: `src/lib/mail.ts` writes every message to `mail_outbox` and sends it by SMTP when `SMTP_URL` is set. Without SMTP (development, tests) messages stay in the outbox and the dev console shows the link.

## 5. Security considerations
- Passwords: scrypt (existing format kept), minimum 8 characters, maximum 200; Better Auth's own limits on top.
- Email verification required before an account can sign in; verification and reset tokens are single-use and time-limited (Better Auth `verifications`).
- Reset and verification requests always answer the same way whether or not the email exists (no account enumeration).
- Rate limits on sign-in, sign-up, reset, verification and code redemption, stored in Postgres so they survive restarts. The client address is the X-Forwarded-For value that Caddy writes; values a client adds itself are ignored.
- CSRF: Better Auth checks `Origin` against `trustedOrigins`; our state-changing routes require JSON bodies and the session cookie is `SameSite=Lax`.
- Staff accounts can only be created by invitation from an authorised member (removes the old self-service staff code, finding A4).
- Invitations are opaque IDs, expire after 7 days, can be revoked, and are accepted only by a signed-in user whose verified email matches the invited email.
- Enrollment codes: 8 characters from a 31-character alphabet without look-alikes (31^8 ≈ 8.5 × 10^11, about 39.6 bits), optional expiry and use limit, revocable, rate-limited redemption, every redemption recorded.
- Tenant isolation: institution ids always come from the server (resource or session), never from the request body; constraints in the database; automated cross-tenant tests.
- Least privilege for institution admins: they manage memberships in their institution only; they cannot ban global accounts, see other institutions, or change licences.
- Platform admin: separate pages and routes, its own role, no impersonation (disabled to protect learners' privacy), all actions in the audit log.
- Minors: under-16 guardian-consent rule kept; consent is attached to the person, recorded by staff of an institution the student belongs to.
- Secrets: `BETTER_AUTH_SECRET` (or the existing `APP_SECRET`) and `SMTP_URL` only in `.env`; never in the repository.
- Telemetry: Better Auth telemetry disabled.
