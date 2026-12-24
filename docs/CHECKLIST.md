# Release 1 implementation checklist (living)

Legend: [x] done and verified · [~] in progress · [ ] pending · [!] blocked
Each item is ticked only when it works, its tests pass, permissions are verified and regressions pass.

## Step 1 — Audit and plan
- [x] Audit of the code base (`docs/AUDIT-AND-PLAN.md`)
- [x] Auth evaluation and decision (`docs/AUTH-DECISION.md`)
- [x] Implementation plan and this checklist

## Step 2 — Architecture and auth
- [ ] Better Auth installed, pinned, telemetry off
- [ ] Migration: Better Auth tables mapped onto users/institutions; memberships; existing users and hashes migrated
- [ ] Roles and permissions defined once (access control) and used by authz
- [ ] `authz.ts`: session, membership + status + institution status + permission; resource helpers
- [ ] Every API route moved onto authz; old auth removed
- [ ] DB constraints/triggers against cross-tenant links
- [ ] Email verification, password reset, mail outbox
- [ ] Invitations (staff and students), accept flow with email match
- [ ] Membership states active / suspended / deactivated; global ban; institution suspension
- [ ] Platform admin role
- [ ] API integration tests: auth, permissions, tenant isolation
- [ ] Regression: vitest, smoke.sh, smoke-ai.sh, Playwright QA

## Step 3 — Individual learner
- [ ] Registration: self-funded, org code, sponsored code
- [ ] Verify email, sign in, reset password pages
- [ ] Onboarding
- [ ] Join an institution later with a code; learner home across institutions

## Step 4 — Institution portal
- [ ] Separate login and layout
- [ ] Dashboard with real metrics
- [ ] Student management (search, filter, sort, profile, progress, suspend/activate/deactivate, invite, bulk invite, export)
- [ ] Staff management with roles
- [ ] Enrollment codes (create, expire, limit, revoke, who joined)
- [ ] Institution settings, AI provider, audit log

## Step 5 — Teaching and learning
- [ ] Courses (code, department, programme, archive), teacher assignment
- [ ] Groups and enrolment
- [ ] Upload, draft, publish to course or groups, unpublish, delete
- [ ] Students see only published, targeted materials (pages, chat retrieval, study sets, exams)
- [ ] Material access and engagement tracking

## Step 6 — Licensing and monitoring
- [ ] Licences and seats; enforced on every join path
- [ ] Utilisation and licence status in the portal
- [ ] Monitoring: code joins, enrolment dates, activity, progress, completion; exports
- [ ] Platform admin: institutions, licences, suspension

## Step 7 — UI/UX refinement
- [ ] No placeholders; empty/loading/error states everywhere
- [ ] Responsive (phone, tablet, desktop) and accessible forms

## Step 8 — Testing and release readiness
- [ ] Playwright UAT: 10 flows from spec §6
- [ ] Edge cases: invalid inputs, duplicates, expired codes, licence limits, API failures
- [ ] Security and permission review; critical/high fixed
- [ ] Release report

## Blocked / open
- Real AI model never tested (needs Muhirwa's key) — not blocking.
- Outgoing email needs an SMTP account at deploy time — development uses the outbox.
- Payments for self-funded learners and licences — out of R1 until Muhirwa picks a provider.
