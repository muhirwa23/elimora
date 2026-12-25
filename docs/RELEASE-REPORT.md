# Release 1 readiness report

Date: 24 Dec 2026. Branch `muhirwa/project-thread-i1zbtp` (GitHub `muhirwa23/elimora`). Production deployment is out of scope for this release step; nothing was deployed.

## Result

All 8 steps of the plan are implemented and verified on a local stack (Next.js 16 dev server, Postgres 16 + pgvector, a stand-in AI provider). The 10 user-acceptance flows of the spec pass end to end through the real screens, with the edge cases. Open items that need Muhirwa or a real server are listed at the end.

## How it was verified (measured on 24 Dec 2026)

| Check | What it covers | Result |
|---|---|---|
| API integration tests (`npm run test:api`, 8 files) | sign-in, roles, tenant isolation, learner journey, portal, courses and publishing, licences and the team console, security baseline | **62 / 62 pass** |
| Unit and component tests (`npx vitest run`) | study tools, workspace, exams, whiteboard, upload rules, safe web fetching | **78 / 78 pass** |
| `scripts/smoke.sh` | sign-up → verify → upload → consent gate → chat → 8 study sets → exam → dashboard; student refused staff actions | pass |
| `scripts/smoke-ai.sh` (stand-in AI) | provider setup, cited chat, all generators, exam marking, bad-key message | pass |
| Browser walk-through (`tests/e2e/qa.mjs`) | 82 screens on desktop and phone, learner + portal + console, with automatic checks for unlabelled fields, nameless buttons, images without alt text, sideways scrolling, console errors and 5xx | **no problems** |
| UAT (`tests/e2e/uat.mjs`) | the 10 flows of spec §6 + edge cases, all through the UI | **11 / 11 flows pass, no unexpected server errors** |
| `npm audit --omit=dev` | production dependencies | **0 vulnerabilities** |
| `npx tsc`, `npx eslint`, `npx next build` | types, lint, production build | clean, no warnings |

## Spec §6 flows

| # | Flow | How the UAT proves it |
|---|---|---|
| 1 | Individual registers, signs in, accesses materials | Sign-up form → email link → sign out/in → paste notes → open the document and read its text |
| 2 | Learner joins an institution via org code | Admin makes a code in the portal; learner enters it from the home page; "You've joined …" |
| 3 | Admin signs in through the separate institution portal | Institution sign-up, then `/institution/login`; portal dashboard and admin navigation |
| 4 | Admin creates a teacher account | Staff invitation with the teacher role → teacher signs up from the link → accepts → listed as staff |
| 5 | Teacher uploads materials | Course created with the teacher assigned; teacher adds material in the portal; it starts as a draft |
| 6 | Teacher publishes to a course or group | Teacher enrols students, makes "Lab group A", publishes the material to that group |
| 7 | Students see and access published materials | Group member opens it and reads the text; a classmate outside the group neither sees it nor can fetch it directly (404) |
| 8 | Admin monitors enrolment and progress | Student profile lists the course; Reports shows 2 students, 100% completion of what was published to each, 1 who opened everything |
| 9 | Institution manages licences and capacity | A 1-use code refuses the second learner; admin requests 300 places; Algojua team (granted on the server) answers in the console; portal shows 300 places; with every place taken, a new learner is refused with a clear message and the portal says why |
| 10 | Two institutions can't reach each other's data | Second institution's admin is refused the first one's course page, student profile, document, dashboard, course API and document edit; its reports and student list are empty |
| + | Edge cases | Duplicate sign-up (no second account, no disclosure), wrong password, unknown and expired codes, blank course name (400), a failing API shows an error message rather than a broken page |

## Spec §7 acceptance criteria

| Criterion | Status | Evidence |
|---|---|---|
| Individual registration/login work | Met | UAT 1, `auth.test.ts`, walk-through 40–43 |
| Institution login separate and functional | Met | UAT 3, `/institution/login`, learners turned away (walk-through 62) |
| RBAC correct | Met | `rbac.test.ts` (15), roles defined once (`permissions.ts`), 404/403 semantics |
| Institution management genuinely different from student portal | Met | Separate layout, navigation and workflows (screens 50–85) |
| Student management end to end | Met | invite, codes, suspend/close/reactivate, profile, export (`portal.test.ts`, UAT 2/8) |
| Teacher/staff account management | Met | invite with role, role change rules (only owner grants admin), suspend (UAT 4, `rbac.test.ts`) |
| Uploads and publishing | Met | drafts, publish/unpublish, group audiences, contributor drafts (`courses.test.ts`, UAT 5–6) |
| Students access assigned materials | Met | UAT 7, `courses.test.ts` |
| Org codes work | Met | org, course and sponsored codes; limits, expiry, revocation (UAT 2/9/edge, `tenancy.test.ts`) |
| Monitoring and analytics work | Met | dashboard, reports, per-student and per-course progress, CSV exports (UAT 8, `licence.test.ts`) |
| Licensing and enrolment management work | Met | places on every join path, grace period, requests, team console (UAT 9, `licence.test.ts`) |
| Tenant isolation and security verified | Met, with residual risks | UAT 10, `tenancy.test.ts`, `security.test.ts`, `SECURITY-REVIEW.md` |
| Important workflows pass functional testing | Met | table above |
| No broken navigation, placeholders or critical errors | Met | walk-through: no console errors, 5xx or accessibility failures on 82 screens; no "coming soon" text |

## What is not verified (needs a real environment or a decision)

1. **Real AI model**: everything AI-related was tested against a stand-in provider. Muhirwa enters the DeepSeek (or other) key in Settings on the server; then run `scripts/smoke-ai.sh` against it.
2. **Real email**: tested against a local SMTP server only. Needs an SMTP account (`SMTP_URL`, `MAIL_FROM`) on the server.
3. **Production server**: HTTPS cookies, Caddy limits, backups and performance under load are untested until Algojua runs on the Stretch Cloud server.
4. **Two-factor sign-in for admins and the Algojua team**: recommended before real student data; not built.
5. **Postgres row-level security**: recommended next isolation layer; not built.
6. **Payments**: no payment provider; licences are issued by the Algojua team.
7. **Open questions to Muhirwa** (non-blocking): student emails for S4–S6 learners, payment provider, whether coordinators should be limited to their department.

## Commits

18c49ce plan → e206092 sign-in and tenancy → 2417d5e learner journey → ab3300b institution portal → 9cbaa2c courses and publishing → 7075ed4 licences, console, reports → 7ae1a3c screen polish → 5c78e6e UAT → (this commit) security fixes and reports.
