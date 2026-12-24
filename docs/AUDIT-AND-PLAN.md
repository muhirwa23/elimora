# Elimora — Release 1 audit and implementation plan

Status: Step 1 deliverable, written 24 Dec 2026 on branch `muhirwa/project-thread-i1zbtp` (cut from `elimora-app` at 3b7d5d0).
Sources of the requirements: Muhirwa's brief sections 1–8 (product re-evaluation, two portals, institution portal, multi-tenancy, UX, UAT, acceptance criteria, phases) and sections 9–10 (open-source auth, strict step-by-step execution). Deployment is out of scope.

Every statement below is marked **[verified]** (read in code or observed in a run), **[measured]**, **[inferred]** or **[assumption]**.

---

## 1. What exists today

### Stack [verified]
- Next.js 16.5 App Router, React 19, TypeScript, Tailwind v4. Client pages fetch JSON route handlers with SWR.
- Postgres 16 + pgvector through `postgres` (postgres-js). Raw SQL migrations (`db/migrations`, runner `scripts/migrate.ts`).
- Job queue in Postgres (`jobs`, `FOR UPDATE SKIP LOCKED`), worker `scripts/worker.ts`, inline runner via `after()`.
- AI through any OpenAI-compatible endpoint, key per institution (AES-256-GCM) or env fallback.
- Docker Compose: db, migrate, app, worker, caddy (HTTPS), nightly pg_dump backup.

### Learning features — keep [verified by smoke.sh, smoke-ai.sh, Playwright QA run on 24 Dec]
Upload (PDF, DOCX, PPTX, text, web page) → paragraph chunks with page rectangles → hybrid search (FTS + optional embeddings, RRF) → cited chat with paragraph highlight jump; 8 study-set generators (summary, notes, flashcards, quiz, …) with offline fallbacks; spaced repetition (FSRS); mastery and streaks; exams from material or past papers with 5 question types and LLM/keyword marking; narrated whiteboard lesson with browser voice; model picker; class dashboard for lecturers. These work and are **not** rebuilt.

### Test assets [verified]
- 75 vitest unit tests — all are UI-logic tests (exam UI, study views, whiteboard, workspace, add-material). **No unit or integration test covers the API, authentication or authorisation.**
- `scripts/smoke.sh` (offline API end-to-end), `scripts/smoke-ai.sh` (against `tests/e2e/mock-llm.mjs`), `tests/e2e/qa.mjs` (Playwright, desktop + Pixel 7).

---

## 2. Findings

### 2.1 Authentication and identity — replace
| # | Finding | Severity |
|---|---|---|
| A1 | Custom auth (scrypt + own session table). No email verification, no password reset, no invitations, no account suspension or deactivation. [verified] | Critical (spec §9) |
| A2 | `users.institution_id NOT NULL`: one person = one institution. An individual learner gets a fake "personal" institution; a learner cannot keep their own account and also join a school; a teacher cannot belong to two schools. [verified] | Critical (spec §2, §4) |
| A3 | Roles are a single column `admin / lecturer / student`. No owner, coordinator, course administrator or contributor, and no permission model. Role checks are scattered `requireRole` calls. [verified] | High (spec §3, §9) |
| A4 | **Anyone holding the institution's staff code self-registers as a lecturer.** Staff accounts are not created or approved by an admin. [verified, `api/auth/signup`] | High (security) |
| A5 | Rate limiting is in memory: lost on restart, not shared between app instances. [verified] | Medium |
| A6 | One login page for everyone; no institution login; no platform-admin environment. [verified] | High (spec §2) |
| A7 | `proxy.ts` only checks that a cookie exists (by design; real checks are in routes). [verified] | Info |

### 2.2 Authorisation and tenant isolation — improve
| # | Finding | Severity |
|---|---|---|
| T1 | API isolation is reasonable today: every id-based route resolves the resource and checks institution, ownership or class membership (`spaceAccess`, `documentAccess`, `user_id = …` filters). I checked all 39 route files. [verified] | Keep the pattern |
| T2 | Isolation depends entirely on each route remembering to check; nothing at the database level stops a cross-tenant link (e.g. a `space_members` row joining a user to another school's class). [verified] | High |
| T3 | No automated test proves two institutions cannot see each other's data (spec §6 flow 10). [verified] | High |
| T4 | Admin and lecturer see **every** document in a class, and students also see every document — there is no draft/published state or audience, so a lecturer cannot prepare material before releasing it. Retrieval (chat) searches all class documents for everyone. [verified] | High (spec §3 publishing) |

### 2.3 Institution product — build
| # | Finding | Severity |
|---|---|---|
| P1 | The institution "portal" is a Settings tab inside the student shell (members list, consent, AI provider). [verified] | Critical (spec §3: "not acceptable") |
| P2 | No courses/programmes beyond "class" spaces, no departments, no student groups, no publishing to groups. [verified] | High |
| P3 | No enrollment codes with expiry, use limits, revocation or "who joined with this code". Class join codes never expire. [verified] | High |
| P4 | No licences, seats, enrollment limits or utilisation. [verified] | High |
| P5 | No student management actions (search/filter/sort beyond a role filter, activate/suspend, bulk invite, export). [verified] | High |
| P6 | Monitoring exists only per class (class dashboard). No institution-wide dashboard. [verified] | High |

### 2.4 Learner product — improve
| # | Finding | Severity |
|---|---|---|
| L1 | No distinction between self-funded, sponsored and organisation-code learners. [verified] | High (spec §2A) |
| L2 | Joining with a class code only works for an institution the user already belongs to (`spaces/join` compares institution ids). [verified] | High |
| L3 | No onboarding after registration. [verified] | Medium |

### 2.5 Data model and integrity
- `spaces.institution_id NOT NULL` forces personal libraries into an institution (follows from A2). [verified]
- `chunks.space_id` duplicates `documents.space_id` (kept for search speed; must stay consistent). [verified] Low.
- Good: FKs with sensible `on delete` rules, unique email index on `lower(email)`, check constraints on enums. [verified]

### 2.6 Other risks noted
- Secondary-school students (S4–S6) may not have their own email address. Email verification and password reset assume one. **[assumption for R1: every learner has an email; username-only school accounts is an open question for Muhirwa]**.
- No outgoing email service configured. [verified]
- Better Auth sends anonymous telemetry unless disabled. [verified in package contents] → disable.

---

## 3. Retain / improve / replace

| Area | Decision |
|---|---|
| Ingestion, retrieval, cited chat, study sets, exams, review, mastery, whiteboard, AI provider layer, job queue, Docker | **Retain** unchanged except where visibility rules (T4) must filter documents. |
| `spaceAccess` / `documentAccess` pattern | **Improve**: move into one authorisation module (`src/lib/authz.ts`) driven by memberships + permissions. |
| Custom auth (`lib/auth.ts`, `api/auth/*`, `sessions`, `password_hash`) | **Replace** with Better Auth (see `AUTH-DECISION.md`). Existing scrypt hashes are kept through a custom hash/verify, so no password reset is forced. |
| Single-institution user model | **Replace** with global identity + memberships. |
| Settings-tab admin area | **Replace** with a separate institution portal (`/institution`). |
| Class spaces | **Extend** into courses (code, department, programme, status), with staff assignment, groups and publishing. |
| Personal libraries | **Retain**, owned by the user with no institution. |

---

## 4. Target architecture

### 4.1 Three environments, one identity layer
| Environment | Path | Who | Login page |
|---|---|---|---|
| Learner portal | `/app/*` | everyone with an account | `/login`, `/signup` |
| Institution portal | `/institution/*` | staff members of the active institution | `/institution/login` |
| Platform admin | `/platform/*` | users with platform role `platform_admin` | `/platform/login` |

All three call the same Better Auth handler (`/api/auth/*`). The pages differ in branding, copy and where they send the user after sign-in; authorisation differs by membership and permission, never by which page was used.

### 4.2 Domain model (new/changed)
- `users` — global identity (Better Auth user, mapped to the existing table so all existing FKs survive). Adds `email_verified`, `platform_role`, `banned`…; drops `institution_id`, `role`, `password_hash`.
- `accounts` — Better Auth credentials (password hash moves here).
- `auth_sessions`, `verifications` — Better Auth.
- `institutions` — Better Auth organisation (mapped). Adds `slug`, `logo`, `status` (active/suspended), keeps `kind` (university, school, organisation, programme), `country`, `settings`.
- `memberships` — Better Auth member: `institution_id`, `user_id`, `role`, plus `status` (active/suspended/deactivated), `access_source` (owner, invitation, org_code, sponsored_code, admin_created), `code_id`, `joined_at`.
- `invitations` — Better Auth invitation (email, role, expiry, inviter).
- `enrollment_codes` — institution, code, purpose (student / sponsored), optional course and group, `max_uses`, `uses`, `expires_at`, `revoked_at`, `created_by`.
- `code_redemptions` — who joined with which code and when.
- `licences` — institution, plan, seats, `starts_on`, `ends_on`, status. Seats used = active student memberships.
- `spaces` (courses) — `institution_id` nullable only for `kind='personal'`; adds `course_code`, `department`, `programme`, `status` (active/archived).
- `course_groups`, `course_group_members` — cohorts inside a course.
- `space_members` — course enrolment (student) and staff assignment (teacher).
- `documents` — adds `visibility` (`draft` / `published`), `published_at`, `published_by`; `document_audiences` (document → group) for targeted publishing. No row = whole course.
- `mail_outbox` — every outgoing email; sent by SMTP when configured, otherwise kept for development and tests.

### 4.3 Roles and permissions (institution scope) [proposal]
| Permission | owner | admin | coordinator | course_admin | teacher | contributor | student |
|---|---|---|---|---|---|---|---|
| institution: update settings, branding, AI provider | ✓ | ✓ | | | | | |
| institution: delete / transfer ownership | ✓ | | | | | | |
| staff: invite, change role, suspend | ✓ | ✓ | | | | | |
| students: invite, bulk invite, suspend, activate, deactivate | ✓ | ✓ | ✓ | | | | |
| enrollment codes: create, revoke | ✓ | ✓ | ✓ | ✓ | | | |
| courses: create, archive, assign teachers | ✓ | ✓ | ✓ | ✓ | | | |
| courses: edit, manage groups and enrolment | ✓ | ✓ | ✓ | ✓ | assigned | | |
| materials: upload, edit | ✓ | ✓ | ✓ | ✓ | assigned | assigned | |
| materials: publish, unpublish, delete | ✓ | ✓ | ✓ | ✓ | assigned | | |
| reports: view | ✓ | ✓ | ✓ | ✓ | assigned courses | | |
| reports: export | ✓ | ✓ | ✓ | | | | |
| licences: view | ✓ | ✓ | | | | | |
| audit log: view | ✓ | ✓ | | | | | |
| guardian consent: record | ✓ | ✓ | ✓ | | assigned courses | | |
| learn: published materials of enrolled courses | | | | | | | ✓ |

Rules: an admin cannot grant `owner`; only the owner transfers ownership; nobody changes their own role; the last owner cannot leave or be suspended. Licences are **changed only by a platform admin** (no payment system in R1 [assumption]). Departments are a label in R1; coordinators act institution-wide [assumption, revisit with pilots].

### 4.4 Learner access types (spec §2A)
- **Self-funded** — registers alone; gets a personal library and the free personal plan. Paying for access is recorded as `plan` on the user but **no payment provider in R1** (it costs money and needs Muhirwa's decision). [assumption]
- **Organisation-code learner** — enters an institution's enrollment code at sign-up or later; becomes an active student member (seat checked), optionally enrolled in the code's course/group.
- **Sponsored learner** — enters a code of a `programme` institution (a sponsor such as an NGO or bursary scheme); same mechanics, `access_source = sponsored_code`, and the sponsor sees only its own learners.
A learner can hold several of these at once; the learner home groups courses by institution.

### 4.5 Tenant isolation, three layers
1. **Authorisation**: one module; the institution id is always derived on the server from the resource or the session's active institution, never trusted from the client. Membership status and institution status are checked on every request (suspension takes effect immediately).
2. **Database**: constraints and triggers that make cross-tenant links impossible — course enrolment requires an active membership of the same institution; group members must be enrolled in the group's course; audiences must belong to the document's course; codes must point at a course of their own institution.
3. **Tests**: an automated two-institution suite that tries every endpoint with the other tenant's ids and expects 404/403.
Postgres row-level security is **not** in R1: it needs every query and background job to run inside a per-tenant transaction, which is a large rewrite of working code. Recommended as hardening after R1. [decision — Muhirwa can overrule]

---

## 5. Execution order (spec §10 steps)
1. **Audit and plan** — this document, `AUTH-DECISION.md`, `CHECKLIST.md`.
2. **Architecture and auth** — Better Auth integration, migration of existing users, memberships, roles/permissions, authz module, DB constraints, account lifecycle, invitations, email outbox, platform admin role; rewrite every route onto the authz module; API integration tests for auth, permissions and tenant isolation.
3. **Individual learner** — registration (self-funded / code / sponsored), verification, reset, onboarding, joining an institution later, learner home across institutions.
4. **Institution portal** — separate login and layout, dashboard, students, staff, codes, invitations, audit log, institution settings.
5. **Teaching and learning** — courses, staff assignment, groups, upload, draft/publish to course or groups, student visibility (including retrieval), engagement tracking.
6. **Licensing and monitoring** — licences, seat limits enforced at every join path, utilisation, code reports, monitoring and exports; platform admin licence management.
7. **UI/UX refinement** — remove placeholders, empty/loading/error states, responsive and accessible.
8. **Testing and release readiness** — automated API/integration, Playwright UAT of the 10 flows in spec §6 plus edge cases, security checks, fix critical/high.

Each step ends with tests passing, the regression suites (`vitest`, `smoke.sh`, `smoke-ai.sh`, Playwright QA) re-run, and a short report.

## 6. Open questions for Muhirwa (not blocking)
1. Do S4–S6 students have their own email addresses? If not, schools need username + school-issued accounts.
2. Payment for self-funded learners and licence purchase: which provider (MTN MoMo, Airtel Money, card) and when?
3. Departments: should coordinators be limited to their department in R1?
