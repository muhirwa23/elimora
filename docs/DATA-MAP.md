# Algojua data map

What personal data Algojua keeps, where it lives, who sees it, which outside services get it, and when it goes.

- Written Dec 31, 2026, against commit 63e223a plus the privacy work in progress in the same working tree.
- Every line was checked in the code. Where a feature is planned or still being built, it says so.
- Not legal advice. The legal steps are in [PHASE0-LEGAL-STEPS.md](PHASE0-LEGAL-STEPS.md).

Status words used below:

- **Built**: in the code at commit 63e223a.
- **New**: the file exists in the working tree on Dec 31 (written by another agent the same day). It is not yet committed, deployed or tested live.
- **Planned**: not in the code.

## 1. Where the data is stored

| Setup | App servers | Database | Status |
|---|---|---|---|
| Demo (algojua.vercel.app) | Vercel functions in Frankfurt, Germany (`vercel.json` pins region `fra1`) | Neon Postgres in Frankfurt (from the project's deploy notes; the region is set in Neon's dashboard, not in the code; the code only reads `DATABASE_URL` or `POSTGRES_URL`) | Built |
| Production for the pilot | One server on Stretch Cloud in Rwanda, all in Docker (`docker-compose.yml`, `docs/DEPLOY.md`) | Self-hosted Postgres with pgvector on the same server, with a nightly dump to `backups/` (kept 14 days by default) | Planned: the Docker files exist, but nothing is running on Stretch Cloud yet |

Uploaded files are kept inside Postgres (`document_files.bytes`), not in a separate file store. So "where the database is" is also where the uploads are.

## 2. Each kind of personal data

| Data | Table(s) | Who can see it | Sent outside, and why | How long it is kept | How it is deleted |
|---|---|---|---|---|---|
| Name, email, email confirmed | `users` | The person. Lecturers of their courses (class dashboard). Staff of their institution (people list, student page, CSV export). Algojua team console: only the names and emails of organisation admins and of people who sent requests. Student names and emails are not shown there. | Email address and the email text go to the mail server (Gmail SMTP on the demo) for sign-up, password reset and invitations. Names and emails are not put into AI prompts (`tutorSystemPrompt` takes the user but does not use the name). | Until the account is deleted | Account deletion (see the last rows). The database cascades from `users`. |
| Password | `accounts.password` (hashed by Better Auth) | Nobody, not even the team | No | Until the account is deleted | With the account |
| Birth year | `users.birth_year`. Asked only when a student joins a **school** with a code or invitation (`api/codes/[code]`, `tenancy.ts`) | Staff of the institution (student page) | No | Until the account is deleted | With the account |
| Guardian consent record: guardian's name and contact, method, who recorded it, when | `guardian_consents`. Also the flags `users.needs_guardian_consent` and `guardian_consent_at` | Staff who record it (`api/admin/consent`). Lecturers and staff see only whether consent is needed or recorded. | No | Until the account is deleted | With the account (cascade) |
| Sign-in sessions: IP address, browser (user agent), expiry | `auth_sessions` | Nobody in the app | No (the host sees IPs in its own logs) | Session lasts 7 days, renewed daily while used (`identity/server.ts`). New: the daily clean-up (`src/lib/privacy/retention.ts`) deletes expired sessions. | Signing out. Expired rows: the daily clean-up (New). |
| Rate-limit keys (may hold an IP or email) | `rate_limits` | Nobody in the app | No | New: deleted 2 days after the last request (`retention.ts`). Before that: no clean-up. | Daily clean-up (New) |
| Emails sent | `mail_outbox` (to, subject, body, status) | Nobody in the app | Gmail SMTP | New: bodies are cleared after 30 days, and unsent "kept" emails are deleted after 30 days (`retention.ts`). Before that: kept for ever. | Daily clean-up (New) |
| Chats: every question in full, and the tutor's answers | `chats`, `messages` | The student. The course lecturer sees the 40 latest questions in their class, without who asked them (`api/spaces/[id]/dashboard`) and a count of questions per student. Staff see the question counts per student. | Yes: see section 3 | Until the student deletes the chat or the account. No time limit. | Delete the chat (`api/chats/[id]`), or delete the account |
| Test and quiz answers, scores | `attempts`, `card_reviews`, `mastery` | The student. Lecturer (average score and mastery per student). Staff (scores per course, CSV export of average score). | Free-text answers go to the AI model for marking (`study/grading.ts`) | Until the account is deleted | With the account |
| Learning memory: ideas, mastery, the exact mistake last made, what helped, each answer event, next-step suggestions | `learner_concepts`, `learner_events`, `learner_abilities`, `recommendations`, `learner_profiles` | The student, on the Memory page (`/app/memory`). The lecturer sees repeated class mistakes (`classMemory`) and a student's next steps. | The mistakes linked to the question are added to the tutor's prompt (`memoryForTurn`) | Answer events: 12 months, or 6 months for school students. A remembered mistake is cleared after 6 months. Suggestions: 6 months. (`purgeOld` in `src/lib/memory/index.ts`, Built) | The student can delete one idea, one class or everything (`DELETE /api/memory`, Built), or pause memory |
| Uploads, web pages and YouTube links they add, and their highlights and notes | `documents`, `document_files`, `pages`, `chunks`, `highlights` | The student. If uploaded to a course: the course's lecturers and, once published, its students. | Text goes to Google Gemini to make search embeddings. A YouTube link goes to Gemini to write the transcript. | Until deleted | Delete the document or highlight, or delete the account (personal library spaces go with the user: migration 0014) |
| Activity days and views | `activity_days`, `institution_activity`, `document_views` | Lecturer and staff (last active, active days) | No | Until the account is deleted | With the account |
| AI usage counts (tokens per call, purpose, model; no text) | `ai_usage` | Lecturer (class total for 30 days), team | No | No time limit | The `user_id` is cleared when the user is deleted (`on delete set null`) |
| Audit log (who did what, with ids) | `audit_log` | Institution admins (activity page). New: staff views of student data are logged as `student.view` (`src/lib/privacy/access-log.ts`), at most once per viewer, view and student or course every 30 minutes, with ids and the kind of view only. Logged views: the course dashboard (class list and questions, `api/spaces/[id]/dashboard`), a student's record in the portal (`api/institution/students/[userId]`), students' next steps (`api/spaces/[id]/adaptive`), common class mistakes (`api/spaces/[id]/memory`), a student's written test answers opened for marking (`GET api/attempts/[id]/mark`), a test's class results (`GET api/exams/[id]`, lecturer only), and a course's per-student results in the portal (`GET api/institution/courses/[id]`). The student-list CSV is logged as `report.export` and marking as `attempt.mark`. Other staff screens that show student data (for example the reports page, `api/institution/reports`, and the people list, `api/institution/members`) are not logged. | No | No time limit | New: on account deletion, details that identify the person are scrubbed (`scrubAuditDetail` in `src/lib/privacy/rights.ts`), matching their user id or their whole email address only. Lines about their own use lose their `user_id`. **Kept for accountability**: lines recording a deleted staff member's actions on other people (`STAFF_ACTIONS_ON_OTHERS`: student views, guardian consent recorded, marking, role and status changes, exports, course enrolment and staff changes, invitations) keep their `user_id` (which no longer leads to a name) and get `detail.actorRole`, so a school can still answer "who looked at my child's work". **For the lawyer**: confirm this is allowed to outlive the staff member's erasure request. |
| Safety flags: category, severity, how it was found, a redacted excerpt (at most 280 characters) and a frozen, redacted copy of up to 3 turns before it, review status and note (guide 01) | `safety_flags` (migration 0025) | The institution's safety contacts (named in settings), owners and admins (`api/institution/safety/flags`). Every look is logged as `safety.flag_viewed`. Students never see flags. Algojua team: counts only, no text (`api/platform/safety/summary`). | The student's own words, redacted, go to the AI model for the check (`src/lib/safety/classify.ts`, purpose `safety_check`), unless the word lists already found an urgent sign or the student has no guardian consent yet (word lists only). | 12 months (`FLAG_KEEP_DAYS` in `src/lib/safety/upkeep.ts`, daily clean-up). Muhirwa chose this on Jan 2, 2027; a lawyer to confirm. | Daily clean-up after 12 months; with the student's account (cascade). |
| Safety re-check queue: the student's redacted words when the AI check timed out | `jobs` payload, kind `safety_recheck` | Nobody in the app | Same AI check, later | Removed from the job once checked, or after a day (`purgeSafety`) | Daily clean-up |
| Notices to staff: title, body (never a student's words), link, read time, email state | `notices` | The person it is for (`api/me/notices`) | The alert email goes through the mail server; it holds only a link | Read notices: 90 days (`NOTICE_KEEP_DAYS`) | Daily clean-up; with the account (cascade) |
| Tutor pauses and the student's appeal text | `tutor_pauses` | The student (their own pause); safety contacts, owners and admins (on the flag) | No | Until lifted; ended pauses 30 days after they end | Lifting the pause deletes it; daily clean-up; with the account |
| A student's photo that the safety check flagged | `document_files` | Nobody: the photo file is deleted at once; only the flag's redacted excerpt of the words read from it stays | The words read from it go to the AI check as above | Deleted at once | At once (`src/lib/ingest/index.ts`) |
| Writing tasks a lecturer sets: title, instructions, word range, due date, coach level, rubric, readings (guide 04) | `writing_tasks` (migration 0026) | The course's lecturers; students of the course once it is given out | The title, instructions and rubric go to the AI model with each coach call | While the course exists | Deleted by the lecturer before anyone hands in; with the course (cascade) |
| A student's writing: their restatement, outline, draft, reflection, stage times, sittings, feedback rounds, marks | `writing_work` | The student; the course's lecturers once it is handed in (`api/writing/work/[workId]`, each look logged as `student.view` "writing submission") | Their words (redacted) go to the AI model when they ask the coach or for feedback (purposes `writing:<stage>`, `writing:feedback`), and to the safety check (source `writing`) | With the student's account (same as test attempts) | With the account or the task (cascade); in the data download |
| Saved versions of the draft (gzip, at most 60, thinned) | `writing_versions` | The course's lecturers, with the handed-in work | No | With the work | With the work (cascade) |
| Writing record: sittings, stage changes, feedback rounds, hand-in and reopen times, large pastes (size, first 100 characters, whether it was the student's own earlier text; the pasted text itself is never kept) | `writing_events` | The course's lecturers, with the handed-in work; the student in their data download | The paste text is compared on the server with the student's own earlier text, then dropped | With the work | With the work (cascade) |
| Coach conversation and feedback | `writing_messages` | The student; lecturers see the feedback rounds (collapsed) with the handed-in work, not the chat | Sent to the AI model as recent history with the next coach message | With the work | With the work (cascade); in the data download |
| Code lab reviews: a hash of the student's code (not the code), passed and total tests, which of the lesson's own tests failed, the checked review (issues by line, kind, hint; it may quote one of the student's own lines back) (guide 08); a row with no review yet holds a place for two minutes while a review is written | `code_reviews` (migration 0027) | The student (their own reviews, in the lab, and in the data download as `codeReviews`). Lecturers: counts per lab, issue kinds and failing test calls only (`api/spaces/[id]/code-reviews`), never code or names | The code, numbered, and the browser's run results go to the AI model (purpose `code_review`); comments and strings in the code go to the safety check (source `lab`) | With the student's account or the lesson (cascade) | With the account or the lesson |
| Debate practice (guide 10): the motion, side, rounds, each turn (the student's and the AI opponent's, with course citations) and the feedback (four criteria with a level, a quote of the student's own words, advice) | `debate_sessions`, `debate_motions`, `debate_settings` (migration 0028) | The student only (in the app, and in the data download as `debates`). Lecturers: motions, and per motion the count of finished sessions, students and criterion levels (`api/spaces/[id]/debate/summary`), students only, never text, quotes or names; students' own motions counted together without their wording | Each student turn and the transcript go to the AI model (purposes `debate_opponent`, `debate_feedback`), course passages found from the turn go with them; a student's own motion goes to `debate_motion_check`; every turn and motion goes to the safety check (source `debate`) first | 12 months after the last turn (daily upkeep); open for 7 days without a turn: marked abandoned | With the account, the course (cascade) or after 12 months |
| Graph lab placements: where a student put a point, as "P at (x, y)", with the lab outcome (guide 06) | `learner_events.detail.work`, `learner_concepts.misconception` ("Placed P at ...") | The student's tutor memory; lecturers see app-written wrong spots with counts in the class view | A description of the graph and the points' positions (no student text) goes to the AI model for "Ask about my graph" (purpose `whiteboard:graph_hint`) | As other tutor memory | As other tutor memory |
| Organisation requests: contact name, email, phone, message | `organisation_requests` | Algojua team console | Emailed to the team (`TEAM_EMAIL`, or the sending mailbox) | No time limit | Planned: no delete button for a single request yet |

### Download and deletion by the student

- **Download my data**: New. `GET /api/me/export` returns a JSON file with what Algojua holds about the person (`buildExport` in `src/lib/privacy/rights.ts`). Passwords, tokens and keys are left out.
- **Delete my account**: New. `POST /api/me/account/delete` asks for the account email, typed in, and a sign-in less than 30 minutes old. It deletes the user, cascading to their data.
  - The only active owner of an organisation can't delete their account. The check runs again inside the delete transaction, with the organisation's owner rows locked, so two co-owners deleting at once can't leave it with no owner.
  - Rows with no foreign key to the user (`mail_outbox`, `invitations` sent to them, `organisation_requests`, `rate_limits`, `verifications`) are matched exactly on their user id or email, never on a longer address that contains it.
  - Invitations they sent stay with the organisation, with `inviter_id` cleared (migration 0017, applied at runtime by `src/lib/privacy/schema-0017.ts`).
  - Their audit lines: see the audit log row above.
- Both have buttons on the Settings page (`src/app/app/settings/page.tsx`, New).

## 3. One student question, step by step

```
Student types a question in a course chat (phone or laptop)
   |
   v
Algojua server (Vercel Frankfurt on the demo; Stretch Cloud Rwanda when planned production runs)
   1. Checks the student is signed in, may see the course, and (if under 16 at a school) has a recorded guardian consent.
   2. Saves the question in `messages` (Postgres).
   3. Turns the question into numbers for search ----------------------> Google Gemini embeddings API (USA company)
   4. Finds the matching course passages in Postgres.
   5. Reads the student's remembered mistakes for this idea.
   6. Builds the prompt:
        - tutor rules, and the course name;
        - "the student is under 18" if they learn at a school;
        - the remembered mistakes;
        - the last 8 messages of this chat;
        - the matching passages;
        - any text the student selected;
        - the question.
      No name, no email.
   7. Sends the prompt ------------------------------------------------> DeepSeek API, api.deepseek.com (China)
        if DeepSeek fails or is too slow, the same prompt goes to ---> Google Gemini API (USA company)
        (a school that saved its own AI provider in Settings > AI model uses that provider instead)
   8. Streams the answer back, saves it in `messages`, and records the exposure in learning memory.
   |
   v
Student sees the cited answer
```

Personal details in the text sent out (New, `src/lib/ai/redact.ts`):

- Before any AI call leaves the server, `src/lib/ai/provider.ts` runs every message through `redactMessages`, and every text to embed through `redactPersonal`.
- These replace email addresses, phone numbers, Rwandan national ID numbers and payment card numbers with tags such as `[email]`. Numbers in course material (years, amounts, ISBNs) are left alone.
- This covers DeepSeek, Gemini text and embeddings, and a school's own provider. Gemini voice and YouTube calls do not go through it. They carry the tutor's lines and video links, not student text.
- Uploads by a student under 16 who has no recorded guardian consent are not sent to any AI provider (New, `uploaderAiAllowed` in `src/lib/ingest/index.ts`). They are embedded by the daily upkeep once consent is recorded (`embedAfterConsent`).

## 4. Outside processors

| Service | What it gets | Country | When |
|---|---|---|---|
| Vercel (Vercel Inc.) | Everything passes through its functions. Request logs include IP addresses. | US company. Functions run in Frankfurt, Germany. | Demo only |
| Neon | The whole database | US company. Database in Frankfurt, Germany (project setting). | Demo only |
| DeepSeek (`DEEPSEEK_API`) | Prompts for answers, quizzes, lessons, exams and marking: questions, passages, chat history, remembered mistakes, free-text answers | China (DeepSeek's API at api.deepseek.com; its privacy policy says data is stored in the People's Republic of China; check the current policy) | Default text model when `DEEPSEEK_API` or `DEEPSEEK_API_KEY` is set |
| Google Gemini API (`GEMINI_API_KEY`) | Search embeddings of course text and of each question. The tutor's spoken lines (Gemini TTS). YouTube links to transcribe. All text prompts when DeepSeek fails or is not set. | Google LLC, USA. Processing location is chosen by Google. | Always, when the key is set |
| ElevenLabs (`ELEVENLABS_API_KEY`) | The tutor's spoken lines | US company | Only if configured (`TTS_PROVIDER=elevenlabs`, or ElevenLabs is the only voice key) |
| A school's own AI provider | Same as DeepSeek above, for that school | Depends on the provider | Only if a school saves one in Settings > AI model (`providerFor`) |
| Gmail SMTP (Google) | Email address and the email body (sign-in, reset and invitation links; an invitation names the person who sent it) | Google LLC, USA | Demo, when the `SMTP_*` settings point at Gmail |
| YouTube (Google), in the browser | The student's browser loads `youtube-nocookie.com` when a video is played | Google LLC, USA | Only when a YouTube video is opened |
| The browser's own speech recognition | Voice questions. In Chrome, the audio is processed by Google under the browser's terms, not sent by Algojua. | Browser vendor | Only when the student uses the microphone |

Not used: analytics, ads or tracking scripts. There are none in `src`.
