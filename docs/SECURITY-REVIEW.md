# Security and permission review — Release 1

Date: 24 Dec 2026. Branch `muhirwa/project-thread-i1zbtp`. Scope: the Next.js app (70 API routes, 34 pages), Postgres schema (migrations 0001–0006), the Docker/Caddy deployment files. Not in scope: a production server (none exists yet), the real AI provider, a real SMTP provider.

Each item says what was checked, how, and the result. "Verified" means a test or a measurement shows it; "Reviewed" means read in the code without a dedicated test.

## Findings fixed in this review

| # | Severity | Finding | Fix | Evidence |
|---|----------|---------|-----|----------|
| S1 | High | Production dependencies had 8 known advisories: nodemailer (4 high: SMTP command injection), domutils/htmlparser2 via linkedom (high: CPU exhaustion from crafted HTML, reachable through "paste a link"), KaTeX (low). | nodemailer 7 → 11.1.0; npm overrides: linkedom uses htmlparser2 12 (domutils 4.1.2); one KaTeX 0.19.1 everywhere. | `npm audit --omit=dev`: **0 vulnerabilities**. Real SMTP send to a local SMTP server with nodemailer 11 accepted; linkedom + Readability still extract article text; KaTeX renders. |
| S2 | Medium | Link import checked the address once, then fetched it — a DNS-rebinding window (public address at check time, internal address at connection time). | Fetch now uses Node http/https with a lookup that re-checks every resolved address at connection time; 15 s timeout; 3 MB body cap while streaming. | `tests/web-fetch.test.ts`: connecting to an internal address after the first check is refused; 127.0.0.1, 10/8, 169.254.169.254, ::1, file:, ftp: refused up front; body capped. |
| S3 | Medium | Sign-up told anyone whether an email already had an account (account enumeration; many users are minors). | A duplicate sign-up now gets the same answer as a new one; the address owner is emailed "you already have an account" (at most 3 per hour); the password is still hashed so timing matches. | `tests/api/auth.test.ts`: duplicate gets 200 + same body, one account remains, owner gets the notice, duplicate password can't sign in. |
| S4 | Medium | No cross-site check on state-changing API calls beyond SameSite=Lax cookies. | `route()` refuses POST/PATCH/PUT/DELETE whose `Origin` is another site or `null`. | `tests/api/security.test.ts`: a forged-origin POST and a `null`-origin PATCH with a valid session are refused (403) and change nothing; same-site calls still work. |
| S5 | Low | No protective HTTP headers. | `X-Frame-Options: DENY`, `CSP: frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production; `X-Powered-By` off. | `tests/api/security.test.ts` checks pages and API responses. |
| S6 | High (operational) | The only way to grant Elimora team access, `scripts/platform-admin.ts`, crashed (top-level await under tsx). | Wrapped in `main()`. | Ran grant/revoke for a real and a missing account; UAT flow 9 uses it. |
| S7 | Medium (earlier steps) | Platform role could be set over the web by a platform admin via Better Auth's `/admin/set-role`. | Endpoint disabled; rights only from the server script. | `tests/api/licence.test.ts`: set-role refused for an owner and for a platform admin; role unchanged. |

Earlier steps fixed and tested: a URL in a display name (phishing in invitation emails), CSV formula injection in exports, a 500 on a cross-space chat document, exam autosave loop.

## Authorization and tenant isolation

- **Route inventory (Reviewed, scripted):** every API route was listed with the guard it calls. All call `requireUser`/`currentUser` except four intentionally public routes: Better Auth's handler, `/api/register` (rate-limited), `/api/codes/[code]` preview (rate-limited, shows only institution name/kind and course name) and `/api/health`. Routes without an institution guard are owner-scoped in SQL (`where user_id = ${user.id}`): attempts, chats, highlights, home, progress, review, switch, onboarding.
- **Three layers (Verified):** API guards (`requirePermission` returns 404 when you're not a member, so other institutions' ids are not confirmed; 403 when your role lacks the permission), service checks in `tenancy.ts`/`courses.ts`, and database triggers that refuse cross-institution links (space members, codes, invitations, groups, document audiences).
- **Tests:** 62 API tests, including tenancy (9), RBAC (15), courses (7), licence/console (7) and security (3). UAT flow 10 drives a second institution's admin through the real screens and APIs against the first institution's course, student, document, dashboard, reports and member list: all refused, and its reports and student list are empty.
- **Learner visibility (Verified):** drafts and group-targeted material are hidden from other students in lists, document/page/file reads, study sets, chat retrieval, exams, home and review (`courses.test.ts`, UAT flow 7, including a direct API request).
- **Not done (stated, not hidden):** Postgres row-level security. Isolation relies on API guards + service checks + triggers. RLS is the recommended next layer once a second engineer can review the policies.

## Authentication

- Better Auth 1.7.32 (pinned), email verification required, password reset revokes sessions, scrypt hashes, rate limits on sign-in/sign-up/reset/code checks (database storage, trusted proxy ranges), session cookie `HttpOnly; SameSite=Lax` (Verified), `Secure` when served over HTTPS (Better Auth default in production; not observable here without HTTPS).
- **Recommendation:** two-factor sign-in for institution owners/admins and Elimora team accounts before real student data is loaded (Better Auth has a plugin; not built in Release 1).

## Data handling

- Names and emails are not sent to the AI model (the tutor prompt takes the class name and the question; Reviewed in `src/lib/tutor.ts`).
- Uploaded files are served with a server-chosen MIME type from a fixed list and `nosniff`, so an upload can't become an HTML page on Elimora's origin (Reviewed).
- Upload size: 50 MB in the app, 60 MB at Caddy before the app parses the body (Reviewed).
- SQL: all queries use postgres-js tagged templates; no `unsafe()` calls (scripted search).
- XSS: one `dangerouslySetInnerHTML`, for KaTeX output with `trust` off (Reviewed).

## Known residual risks (accepted for a pilot, listed for decision)

1. No row-level security in Postgres (see above).
2. No two-factor sign-in for admins.
3. A student keeps their own past chat history (which quotes course passages) after losing access to a course. Low.
4. Real AI provider, real SMTP provider and HTTPS cookies are untested here; they need a check on the server.
5. No third-party penetration test and no load test.
6. GitHub's Dependabot reports alerts on the repository's default branch (`main`, the old Open TutorAI code). This branch's production dependencies have 0 advisories.
