# Release 1 implementation checklist (living)

Legend: [x] done and verified · [~] in progress · [ ] pending · [!] blocked
Each item is ticked only when it works, its tests pass, permissions are verified and regressions pass.

## Step 1 — Audit and plan
- [x] Audit of the code base (`docs/AUDIT-AND-PLAN.md`)
- [x] Auth evaluation and decision (`docs/AUTH-DECISION.md`)
- [x] Implementation plan and this checklist

## Step 2 — Architecture and auth
- [x] Better Auth 1.7.32 installed and pinned, telemetry off, schema check script (`npm run check:auth-schema`)
- [x] Migration 0003: Better Auth tables mapped onto users/institutions; memberships; existing users and password hashes migrated (tested on the dev database and on an empty database)
- [x] Roles and permissions defined once (`src/lib/identity/permissions.ts`) and used by authz
- [x] `src/lib/auth.ts`: session, membership + status + institution status + permission; `spaceAccess` on memberships
- [x] Every API route moved onto the new authz; old auth routes and session table removed
- [x] DB triggers against cross-tenant links (course members, code/invitation courses, redemptions)
- [x] Email verification, password reset, mail outbox (SMTP when configured)
- [x] Invitations (staff and students, bulk up to 200), accept flow with verified email match, cancel, expiry
- [x] Membership states active / suspended / deactivated; global ban (platform admin); institution status
- [x] Platform admin role and first platform route (404 for everyone else)
- [x] Enrollment codes with use limit, expiry, revocation, redemption log; seat check on every join path
- [x] API integration tests: 31 tests (`npm run test:api`) — auth 7, roles/states/codes 15, tenant isolation/platform 9
- [x] Regression: vitest 75/75, smoke.sh, smoke-ai.sh, Playwright walk-through (desktop + phone + forms) with no problems
- Known gaps carried forward: institution login page and portal (Step 4); learner sign-up still offers "my institution" until Step 4 moves it; settings screen is a stop-gap for people management.

## Step 3 — Individual learner
- [x] Registration paths: on my own (self-funded, free plan), school/university code, sponsored programme code (purpose checked)
- [x] Code preview before sign-up (`/api/codes/[code]`, rate-limited); code redeemed only after email confirmation
- [x] One sign-up entry point (`/api/register`); Better Auth's raw sign-up endpoint closed; safe `next` after confirmation (invitations)
- [x] Verify email, sign in, reset password, check-email and welcome pages; every new user gets "My library"
- [x] Join an institution or course later (home "Join with a code", birth year asked for schools); home groups courses by institution; suspended/closed memberships explained
- [x] Account page: name, password change (signs out other devices), institutions with role and how they joined
- [x] Institution sign-up and login pages separated from the learner pages (portal itself: Step 4)
- [x] Fixed: home hero card was invisible (class conflict); `cn` now merges Tailwind classes
- [x] Tests: 7 new API tests (38 total), smoke, browser walk-through incl. code sign-up on a phone and join-later: no problems
- Open: payment for self-funded learners not built (needs a provider decision)

## Step 4 — Institution portal
- [x] Separate login (`/institution/login`), set-up page and portal layout (dark admin sidebar, institution switcher, phone menu); learners are turned away with a clear message
- [x] Dashboard: enrolled/suspended/closed, active this week/month, inactive 14+ days, licence places, 8-week chart (active learners, new students), results (scores, attempts, mastery, code joins), courses table, students needing attention, recently joined, recent activity, alerts (seats low, licence ending, consent pending)
- [x] Teachers see the same dashboard limited to their own courses' students
- [x] Students: search, status filters (incl. inactive and consent needed), sort, suspend/close/re-activate, bulk invite (200), record guardian consent, CSV export (formula-injection safe), profile page (courses, mastery, scores, weekly activity)
- [x] Staff: invite with role, change role (owner-only for admins), suspend/close; owner and self locked
- [x] Enrollment codes: create (course, use limit, expiry; sponsored for programmes), copy, switch off, who joined
- [x] Invitations list and cancel; activity log with paging; settings (institution name, AI model)
- [x] Learning activity now counted per institution (`institution_activity`, migration 0004 with backfill)
- [x] Fixed: names with web addresses refused (they appear inside invitation emails); autosave after an exam was submitted elsewhere no longer errors in a loop
- [x] Tests: 45 API tests (6 new portal tests), browser walk-through of every portal page on desktop and phone: no problems

## Step 5 — Teaching and learning
- [x] Courses (code, department, programme, level, description, archive/restore), teacher and contributor assignment — migration 0005, `/api/institution/courses`, portal Courses pages
- [x] Groups and enrolment — groups CRUD with members (DB trigger: course students only); enrol active institution students, un-enrol; deleting a group that was a material's only audience returns it to draft (never widens access)
- [x] Upload, draft, publish to course or groups, unpublish, delete — `?visibility=draft` on upload, PATCH `/api/documents/[id]`; contributors' uploads are always drafts and they cannot publish
- [x] Students see only published, targeted materials — `learnerCanSee` applied to course page list, document GET/pages/file, study sets, chat retrieval, exams, home, review; archived courses 404 for students
- [x] Material access and engagement tracking — `document_views`; "opened by X of Y" per material; per-student materials opened, exam average, mastery, last active
- Tests: `tests/api/courses.test.ts` (7). Full API suite 52/52, unit 75/75, smoke and AI smoke pass, browser walk-through steps 63–71.

## Step 6 — Licensing and monitoring
- [x] Licences and seats; enforced on every join path — code, course code, invitation (sending and accepting), reactivation; row lock on the institution. Closing an account frees a place. Lowering places never removes students
- [x] Licence end — students keep access for a 14-day grace period (`LICENCE_GRACE_DAYS`), then lose course access (status `licence_ended`, notice on their home page); staff keep the portal to renew and export
- [x] Utilisation and licence status in the portal — `/institution/licence`: state banner, places meter, licence history, places taken by codes, joins per month; owners/admins request more places (`licence_requests`, migration 0006), team notified by email
- [x] Monitoring — `/institution/reports`: joins per week by source, per-code joins and retention, per-course completion (share of published material each student opened), opened-everything, active/inactive, exam average; courses CSV and students CSV (formula-injection guarded, shared `src/lib/csv.ts`). Teachers see their own courses; contributors have no reports
- [x] Platform admin (Algojua team console) — `/platform` with its own sign-in: all institutions with licence state, places, requests; issue/change licences, answer/decline requests (emails the requester), pause/reactivate an institution (emails its admins). Rights granted only by `scripts/platform-admin.ts` on the server; `/admin/set-role` disabled over the web. Every action lands in the institution's activity log
- Tests: `tests/api/licence.test.ts` (7). API 59/59, unit 75/75, smoke and AI smoke pass, browser walk-through steps 72–77 with no problems.

## Step 7 — UI/UX refinement
- [x] No placeholders — "coming soon" text removed; learner privacy card now states what is true for that learner (personal library private, which institutions see course progress, names never sent to the AI)
- [x] Empty/loading/error states — every page with data handles loading and errors (checked by script); empty states on courses, materials, students, groups, licences, requests
- [x] Responsive — phone layouts for portal courses (materials as a card list), reports and licence (two-column stat grid); phone screenshots 80–85 added to the walk-through
- [x] Accessible forms — course form labels fixed; the walk-through now checks every screen (82) for unlabelled fields, nameless buttons/links, images without alt text and sideways scrolling: none found (checker itself verified against a planted unlabelled field and button)

## Step 8 — Testing and release readiness
- [x] Playwright UAT: 10 flows from spec §6 — `tests/e2e/uat.mjs`, all through the real screens: 11/11 pass (found and fixed: team-access script crashed; console's licence default for answering a request)
- [x] Edge cases: invalid inputs, duplicates, expired codes, licence limits, API failures — UAT flow 11 plus API tests
- [x] Security and permission review; critical/high fixed — `docs/SECURITY-REVIEW.md`: dependency advisories 8 → 0, DNS-rebinding guard on link import, no account enumeration at sign-up, cross-site request block, protective headers; residual risks listed
- [x] Release report — `docs/RELEASE-REPORT.md`

## After release — brand and landing (Dec 25)
- [x] Renamed the app to Algojua; SMTP credentials never logged; separate SMTP settings accepted
- [x] New mark, wordmark, favicon, Apple and Android icons, web manifest — `docs/BRAND.md`
- [x] Landing page rebuilt with CSS motion and reduced-motion support; claims checked against the code (removed "data stays in Rwanda" and "you approve study sets"); 317 KB on first load, largest paint about 1.8 s on throttled slow 4G with a 4× slower CPU, no layout shift
- [x] Regression after the change: tsc, eslint (src, tests), unit 83/83, API 62/62, smoke and AI smoke, walk-through 85 screens with no problems, UAT 11/11, production build
- [x] "How it works" video on the landing page: real app recording (upload, cited answer, whiteboard lesson, practice exam), 42 s, 0.9 MB, step labels synced to the clip; loads only when scrolled to, no autoplay for reduced motion or Save-Data, play/pause and full screen; first page load unchanged (319 KB)
- [x] Live canvas tutor (docs/CANVAS-PLAN.md): full-screen lesson with a tutor panel; raise your hand at any moment (tutor stops mid-sentence, answers on the board, asks "Does that make sense?", explains more simply on request, then resumes from the interrupted sentence or check); check questions the tutor waits on with feedback; 3D models from Algojua's own library (atoms H–Ca, 9 molecules from standard geometry, 3D graphs from a safe formula parser, animal cell, plant cell, mitochondrion, DNA), three.js loaded only when a model appears (145 KB gzipped). Tests: engine and model geometry unit tests (101 total), tests/e2e/tutor.mjs 23/23, walk-through 85 screens, UAT 11/11, API 62/62, build

## Sign-in, sign-up and organisation onboarding (Dec 26)
- [x] Sign-up: school and sponsor options removed; name, email, password with strength meter and show/hide; a code in the link still joins; shared AuthShell layout for sign-in and sign-up
- [x] Welcome step after confirming the email: "Do you have an enrollment code?" Code checked as it is typed (per student when signed in, so a class on one school network isn't locked out), birth year asked for school codes, or carry on alone; focus follows each step
- [x] Organisation request page `/organisations`; team console "New organisations" with set-up (organisation, licence, administrator invitation in one transaction) and resend; administrator creates their own login and lands in the portal; first-steps box for a new organisation
- [x] Reviewer fixes: receipt repeats nothing typed; address variants (+tags, Gmail dots) count as one; global hourly cap; a mail failure after set-up is reported, not an error; no second administrator (locked resend, check on accept); safer `next` on sign-in; no "individual plan" or "free" promise; error text contrast 5.75:1 with role=alert; tap targets 44 px
- [x] Tests: unit 235, API 116 (6 skipped), onboarding e2e 36/36 on phone and computer, UAT 11/11, QA clean, memory 11/11, tutor 33/33, labs 38/38, adaptive 24/24, video 12/12; onboarding, UAT, adaptive and labs also on the production build
- [x] Live-test follow-ups: no "sponsor" wording left for learners or on the request form ("Learning programme"); team can delete a test organisation (typed-name confirmation, audit kept); request emails fall back to TEAM_EMAIL or the sending mailbox when no team account exists. Unit 247, API 118, onboarding 43/43, UAT 11/11, QA clean, production build
- [ ] Payments for organisation subscriptions (needs Muhirwa to pick a provider)

## Whiteboard layout and teacher voice (Dec 31)
- [x] Board fills its space like a real teacher: columns top to bottom, then left to right (1 on phones and portrait tablets, 2 on laptops, 3 on very wide screens); a new part continues on the same board when there's room; the board turns only when the next piece really doesn't fit (measured in the browser, `boardLayout.ts`); placed writing never moves; question cards, labs and chips get their own place when they appear; the board keeps one size from the first board on
- [x] Clearer writing: body text 17-18px in the darkest ink, lists 16-17px, notes and tables a size up, writing starts at the top of the board, underlines and circles never cut off at the edge
- [x] Warmer voice at no extra requests: new Gemini TTS style direction (conversational teacher at a board), lesson prompt asks for spoken teacher phrasing and formulas said in words, longer pauses after a question (1.1 s) and before a new part (1.2 s). Voice key now ends in `:t2`, so each cached lesson is spoken once more in the new style the next time it plays
- [x] Tests: unit 491 (layout 8, pacing 2, voice style), API 118 (6 skipped), new tests/e2e/board.mjs 18/18 (13-step lesson on 1440×900, 1280×720, phone), tutor 33/33 dev and 39/39 production build with server voice (3 voice requests for 6 steps), labs 38/38, adaptive 35/35, memory 11/11, video 12/12, UAT 11/11, QA clean, onboarding 43/43
- [ ] How the new voice sounds: needs a human ear on the live site

## Blocked / open
- Real AI model never tested (needs Muhirwa's key) — not blocking.
- Outgoing email needs an SMTP account at deploy time — development uses the outbox.
- Payments for self-funded learners and licences — out of R1 until Muhirwa picks a provider.
- [x] Whiteboard: video-style playback bar replaced by tutor controls (Raise hand, Pause the tutor / Continue, Part N/M with a More menu); tutor e2e 26/26 (Dec 25)
- [x] Google Gemini as the server-wide AI model (GEMINI_API_KEY, optional GEMINI_MODEL / GEMINI_EMBEDDING_MODEL / GEMINI_REASONING_EFFORT); friendly AI error messages; Gemini preset in Settings; 14 unit tests; full tutor e2e run on the server-wide setting (Dec 25)
- [ ] Gemini checked against Google's real API with a real key (needs the key in Vercel; not done from here)
- [x] Live canvas test fixes (Dec 25): busy Gemini fails fast and tries a backup model (GEMINI_FALLBACK_MODEL); no endless spinner (sets stuck over 4 min are failed); AI failures end the job at once; raise-hand limit 120 s; chat and quick answers think minimally; empty note cards fixed; wrong check answers explained on the card; citation links light up the passage (?chunk=); shortcuts work without tapping the board; personal library has no lecturer approval; vercel.json pins fra1. Unit 127, API 64, tutor 30/30, QA clean, UAT 11/11.
- [ ] Re-run the live canvas test on Vercel after deploy (deploy thread)
- [x] Remake keeps the current version until the new one is ready (remake jobs); tools list follows the set's state; /api/health shows VERCEL_REGION (Dec 25)
- [x] Hardcoded and dummy content audit (Dec 25): landing portal preview has no invented figures (illustration); test-model how-it-works video removed; test model moved to tests/e2e; recorder uses the server's real model; time zone is a setting; mail sender and link address come from settings, not made-up defaults; exam progress shows only real states; outdated OpenRouter preset entry removed; guard test tests/no-dummy.test.ts
- [ ] Record a real how-it-works video with the live Gemini model (needs a recording run against a server with the key)
- [x] Tutor voice (Dec 25): Gemini TTS on the server (Interactions API), signed and CDN-cached sentence audio, played sentence by sentence with captions in step, stops on Raise hand and restarts the sentence on Continue, prefetches the next step, device voice fallback (tested with the voice service down), ElevenLabs adapter behind TTS_PROVIDER, timing logs without content or keys, /api/health/ai deep check. tutor e2e 34/34 with the server voice, 30/30 without
- [ ] Gemini TTS checked against Google's real API with the live key (deploy thread: /api/health/ai and a lesson)
- [x] Voice fixes from the live test (Dec 25): about 3 steps per provider request cut at pauses (3 requests for 6 steps in the e2e), MP3 32 kbit/s (16-22 KB per step vs up to 500 KB WAV), step audio kept in tts_audio, shared pause on Google 429 with RetryInfo, device voice meanwhile (e2e with the provider refusing: 31/31), resumed steps seek inside the same audio, quick question carried over and live on both cards, chat greets only on the first message
- [ ] Re-check on algojua.vercel.app with the real Gemini key (deploy thread)

- [x] Silent voice fixed (Dec 25): lamejs wrote broken, almost silent MP3 at 24 kHz / 32 kbit/s (labelled 22.05 kHz, -65 dB); now 40 kbit/s, header checked on every encode, audio version mp3-2 so old files aren't reused, ffmpeg loudness test and a browser decode-and-measure check. Also "Test the voice", an on-screen notice when no voice can play (captions forced on), stored audio still used while the provider asks to wait, voice path logged (/api/tts/log)
- [ ] Muhirwa to confirm he hears the tutor on Android, Windows and Mac after the deploy
- [x] YouTube videos as material (Dec 25): link check (watch, youtu.be, shorts, embed, live), transcript from a pasted copy or Gemini watching the public video (Interactions API, video uri), chapters and summary, pages per chapter with paragraph times kept in rects.t, privacy-enhanced embedded player, transcript follows the video, times and citations seek, study tools work unchanged. Tests: unit 12, API 3 (+1 with AI), browser 12/12 pasted and 14/14 AI
- [ ] YouTube on the live site: oEmbed title, the real embedded player and Gemini watching a real video are unverified here (no internet from the test machine)
- [x] Video fixes from the live test (Dec 25): Gemini 429 per-minute waited out in the same job (up to 45 s), daily quota ends at once with a plain message and a paste-transcript box on the failed video (/api/documents/:id/transcript); other failures retried by the job runner on its own (it waits for jobs due soon instead of exiting) with "Trying again in N seconds" shown; ingest messages no longer replaced by "couldn't use"; retry routes get maxDuration 300; player keeps sending "listening" until YouTube answers, seeks by message first and reloads only if the player never answers, shows YouTube's refusal with a link to the same moment on YouTube
- [x] Learner memory (Dec 25, docs/LEARNER_MEMORY.md): per student, class and idea: mastery, exact last mistake (from the answer key, no AI), what helped, spaced review timing, evidence events linked to the attempt/lesson/chat; written from quizzes, exams, practice, flashcards and lesson quick questions (answer key read on the server); chat and lesson questions get only the matching ideas plus the student's chosen style and pace; "Since last time" card in chat; "Practise what's due" from the class's own quizzes; "What I remember" page (see, delete one/class/all, pause, style, pace); lecturer card with common mistakes and the repeat-mistake comparison; retention 12/6 months, under-16 consent, removal from a course deletes it. Tests: unit 10, API 11, browser 11/11
- [ ] Learner memory with the real Gemini model on the live site (deploy thread): a chat after a wrong quiz answer should go over that exact mistake
- [x] Comparison group decided (Dec 26, Muhirwa: "Keep it off"): every student gets the personalised tutor; MEMORY_HOLDOUT_PERCENT stays 0. Evidence comes from mistakes followed by a reteach or practice vs. those not
- [ ] Later: a personal AI lesson or quiz made for one student's weak ideas (a Google call each time)
- [x] Labs inside lessons (Dec 26): graph (formulas in x, sliders, read-off), spreadsheet (cells, formulas, SUM/AVERAGE/MIN/MAX/COUNT/MEDIAN/ROUND) and JavaScript code box (tests) open on the whiteboard; the lesson waits, then says the answer. Own formula engine, no eval; graph and sheet answers computed by Algojua (atX / solution formula), never taken from the AI; code runs in a sandboxed iframe + worker with no network and a 4 s stop. Answers checked on the server (/api/study-sets/:id/lab) and remembered (kind 'lab', migration 0010). No third-party tools (GeoGebra, PhET, CircuitJS1 not used). Tests: unit 11 + engine 3, API 3, browser 24/24 (computer and phone)
- [x] Python in the code lab (Dec 26): Pyodide 314.0.8 (MPL-2.0, unmodified) copied to public/pyodide by postinstall and served from our own site with CORS; runs in a sandboxed frame's module worker (data: URL), CSP allows only /pyodide/ files; starts in about 3 s here, kept for the page, stopped after 6 s of running and restarted. Browser test 30/30 (3100 and the production build on 3300)
- [ ] Labs with the real Gemini model on the live site: does it add a lab when the topic needs one, and are its formulas valid (deploy thread)
- [x] Adaptive next step (Dec 26, docs/ADAPTIVE.md). Built:
  - an Elo-style student model (overall rating, per-idea offset, learned question difficulty, guessing, forgetting) fed by every answer, with no double counting;
  - a next-step picker (recent mistake, lecturer focus, capped review, next part with warm-up, stretch, mix) with a plain reason, evidence and two alternatives;
  - lessons open at the suggested part, and a step's practice asks only about its ideas, near a target chance;
  - lecturer controls (mode, difficulty, focus, course order, skip topics) and where each student is heading;
  - recommendation logging and "Is it working?" measures.

  Reviewed by a learning-science reviewer (plan), a code and test reviewer (14 findings fixed) and a design reviewer (12 wording and phone fixes). Tests: unit 27 (including simulated students: predictions close about 74% of the gap to perfect), API 14, browser 24/24 on desktop and phone.
- [ ] Adaptive steps with real students on the live site: check the acceptance and calibration figures after a week of use
- [x] Lab fixes from the live test (Dec 26):
  - at most 2 labs per lesson, enforced in code;
  - sheet formula ranges in the lab and in the lesson text of that part are moved onto the data (=SUM(B1:B4) becomes B2:B5 when B1 is the heading); a range wholly on numbers is left as written;
  - Python starter code is re-indented, or replaced by a skeleton built from the tests;
  - a raised-hand answer that only copies the board is asked again once, and answers never add labs.

  Labs browser test 38/38.


## Phase 0: safe to pilot (Dec 31)
- [x] Cited-answer test set: 80 questions on 2 original course texts, scorer (facts, cited page, invented citations, declines), team console /platform/evals (one question per request, never starts by itself), script scripts/eval-cited.ts. Demo model: 95% with 1 planted invented citation, so below target as designed.
- [ ] Live DeepSeek run of the test set (needs Muhirwa's yes: uses AI credit).
- [ ] 200-question sets for two real pilot courses, written with the lecturers (guide target: 95%).
- [x] Help levels per test (open / hints only / off), course default, tutor off across all the student's spaces while a test is open, study tools paused during hints/off tests.
- [x] Test deadlines enforced on the server (late saves refused, late hand-in uses answers saved in time).
- [x] Written answers of students without consent are held for the teacher (no AI marking); lecturer marking screen.
- [x] AI cost and speed recorded per call (migration 0015), /platform/ai-usage with cost per active student vs RWF targets (prices from AI_PRICES_USD_PER_MTOK, rate from USD_RWF).
- [x] Emails, phone numbers, ID and card numbers removed from text before it goes to the AI, voice included.
- [x] Download my data and Delete my account in Settings.
- [x] Staff views of a student's work recorded in the activity log.
- [x] Daily clean-up of old email bodies, rate-limit rows, expired tokens and sessions.
- [x] A minor's uploads and videos wait for consent before any AI reading.
- [x] docs/DATA-MAP.md, docs/BREACH-RESPONSE.md, docs/PHASE0-LEGAL-STEPS.md, docs/EVALS.md, draft /privacy page.
- [ ] Muhirwa's legal steps: NCSA registration, data-location decision, lawyer review (docs/PHASE0-LEGAL-STEPS.md).
- Known: /platform page shells return 200 to outsiders (their APIs return 404; existing design).

## Whiteboard cut-offs (Dec 31, after the live test of 63e223a)
- [x] Equations wrap after "=", "+" or an arrow in a narrow column, and a piece that still doesn't fit shrinks (down to 62%) instead of scrolling sideways.
- [x] Diagrams pick side by side or stacked to fit the column with labels at least 85% of full size, widen boxes so labels stay whole (up to 5 lines, no "…"), and leave room for loop-arrow labels.
- [x] The board gives diagrams and equations the column width on their first drawing, so a step is placed at its final height.
- [x] Lesson writer told a quick question must make the student think, not repeat the card just written (prompt rule; not checkable by a test).
- Board browser test now also runs a 500px phone and checks equations, diagram labels and diagram text size.

## Phase 1: pilot-ready (Dec 31)
- [x] Class view "This week": 5 most misunderstood ideas (vs last week), students who need help with reasons (one rule, src/lib/classview.ts HELP_RULE), AI use in the course; CSV; dean/coordinator "This week" page across courses with department filter. Lecturer views only show mistake texts the app wrote (safeMistakeText), never students' own words.
- [x] Exam questions: lecturer checks, edits, deletes or replaces each question; a class exam can't be shared until every question is checked; REB topic tags for school courses (from the syllabus if uploaded); marks per question and a printable mark scheme; timed mock mode (tutor off, feedback and mark scheme after the time, answers kept out of memory until then).
- [x] Unchecked study sets in a class are visible only to their maker and lecturers (lists, direct links, adaptive picks, flashcard review).
- [x] Course set-up: "Get it ready for students" on upload makes a lesson, quiz and flashcards; readiness checklist on the course and teach pages; time to ready recorded (migration 0019) with a 30-day median API for the team console.
- [x] Voice sync: drawing starts when the voice really starts, re-planned to the real audio length, pauses while audio buffers, captions follow the audio clock, lesson resumes after leaving the app, "Tap to continue" when the phone pauses audio, fallback to the device voice when audio never starts.
- [x] Labs on phones (Muhirwa's report): typing kept when the keyboard opens, Python download with progress and a stall limit instead of 90 s, cached once; lab specs from DeepSeek read correctly; checks exact for whole-number sheets, no wrong answers accepted by loose matching.
- [x] Labs open only on a laptop, desktop or tablet (Muhirwa, Dec 31). A phone is a touch screen under 600 px on its short side (src/lib/client/device.ts); on a phone each lab shows a note and the lesson carries on, nothing is sent or counted in mastery, Python never downloads, and "Your next step" never picks a lab. Tablets keep 44 px lab controls.
- [x] The board stays on the same board when the screen changes size (keyboard, browser bar, turning back from sideways), whether following the tutor or looking back (tests/e2e/resize.mjs).
- [x] A phone held sideways: the dock moves to the right-hand side and the board writes in the full height beside it (a 235-250 px column on small and large phones; screens under 500 px high and 560 px or wider).
- [x] Equations no longer resize back and forth without end at some column widths (it stopped the lesson on a small phone held sideways); each width is measured once at full size, then only shrinks.
- [ ] Real Android phone check of lessons, voice sync and the new screens, and a real tablet check of labs (simulated only so far).
- [ ] Pilot test: one university and two schools for a term; lecturers report time saved.

## Polish round 1 (Jan 1): the "Now" areas
- [x] Course upload: photos of notes (JPEG, PNG, WebP) and scanned PDFs are read by the vision model page by page, tables as tables and formulas as LaTeX; scans go in small parts (own PDF splitter, no new package), with a daily page limit per person (150) and per institution (2,000); photo metadata (GPS) removed before storing and before the model; a minor's upload waits for consent. A 100-page text PDF was ready 0.9 s after upload locally (demo model). Not checked: a real Gemini call and its time.
- [x] Embeddings wait for a busy model instead of stopping for good, and unfinished documents are finished later (embedLeftovers).
- [x] Class lists from a spreadsheet (CSV, English or French columns, Excel exports): preview with a status per row, one seat check for the list, per-row results, under-16 birth years kept on the invitation so guardian consent applies.
- [x] Head of department: the coordinator role, optionally limited to one department everywhere (courses, students, codes, invitations, reports, exports, consent, course pages). Only owner/admin move a course between departments.
- [x] Invitations: no silent replacement of another role's invitation, a daily limit per person (600) and institution (2,000), waiting invitations hold seats.
- [x] Work survives a dropped connection: chat, whiteboard questions, timed exams (answers kept on the device, saves in order, hand-in retried), quizzes (marked once), flashcard ratings (queued, sent once), lecturer drafts. Stored per person and cleared on sign-out (shared school computers).
- [x] Python lab on a slow network: the first run's result was lost when the lab was drawn again while Python started; fixed. Simulated 4G tablet: Run answered 2.3 s after the tap.
- [x] Lecturer and dean screens tested end to end with a 40-student sample university (scripts/seed-sample-class.ts, tests/e2e/lecturer.mjs); answers waiting for marking no longer count as zero in "needs help".
- [x] Touch targets at least 44 px on phones on the lecturer pages.
- [ ] Real phone and tablet checks; real Gemini timing for photos and scans; the cited-answer score on DeepSeek (needs a team-admin sign-in).

