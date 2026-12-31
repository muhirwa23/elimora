# Phase 0: legal steps before the pilot

These steps are for Muhirwa, as founder, to take. The code cannot take them.

Each step is one line, with why it matters. Below the list, each step shows what the code already supports.

**Not legal advice. Have a Rwandan data protection lawyer confirm every step before real students use Algojua.**

## The law

The law is **Law Nº 058/2021 of 13/10/2021 relating to the protection of personal data and privacy**, published in the Official Gazette of 15/10/2021. The supervisory authority is the **National Cyber Security Authority (NCSA)**.

**Articles I read in the Gazette text (online archive copy):**

- **Art. 9:** a child under sixteen (16) needs the consent of a holder of parental responsibility.
- **Art. 20:** data portability.
- **Art. 23:** erasure.
- **Art. 29:** anyone who intends to be a data controller or processor must register with the supervisory authority.
- **Art. 30:** what the application must contain, including the countries data will be transferred to.
- **Art. 31:** the registration certificate is issued within 30 working days.

**Articles I saw by title only:**

- **Art. 40:** designation of the personal data protection officer.
- **Art. 43:** notification of a personal data breach.
- **Art. 45:** communication of a breach to the data subject.
- **Art. 48:** sharing and transfer outside Rwanda.
- **Art. 49:** contract for transfer.

**Check with a lawyer:**

- the 48-hour breach deadline;
- the rule that storing personal data outside Rwanda needs an NCSA certificate. A PwC Rwanda summary says this, but I did not read the article myself.

## The steps

1. **Register Algojua with NCSA as a data controller** (and as a processor for the schools). Art. 29 makes this a condition of processing personal data at all, and it takes up to 30 working days.
2. **Choose where student data lives for the pilot.** Pick one, or combine them:
   - **(a)** Move to Stretch Cloud in Rwanda before the pilot. This is the simplest legally.
   - **(b)** Get NCSA authorisation to store and transfer data abroad (the demo uses Vercel and Neon in Germany).
   - **(c)** Use a model hosted in Rwanda for student text.

   Why it matters: today student questions go to DeepSeek (China) and Google (USA), and the demo database is in Germany. Each of these is a transfer outside Rwanda, so it needs a legal basis. The Art. 30 application must name these countries.
3. **Have a lawyer confirm the consent and transfer set-up.** Check who asks for consent, how it is recorded, and whether transfers need the student's consent on top of NCSA authorisation. A wrong set-up makes every pilot record unlawful.
4. **Have the lawyer finalise the privacy notice** at `/privacy`. It is marked as a draft on purpose: it must say exactly what the law requires, in words students and parents understand.
5. **Sign a data processing agreement with each school.** The school is the controller for its students, and Algojua processes for it. The contract fixes who does what: consent, access requests, deletion at the end of the contract, and breach notice.
6. **Appoint a data protection contact** (Art. 40 covers the officer). Put their name and contact in the privacy notice, the NCSA registration and the school contracts. Set `PRIVACY_CONTACT_EMAIL` so the notice shows it.
7. **Check the AI providers' terms for use with students.** Google's Gemini API terms may not allow apps for under-18s on the direct API (Vertex AI may be needed). On a free tier, Google may use the content to improve its products. DeepSeek stores data in China. A lawyer should confirm whether each one can be used for school students.
8. **Name a backup person for breaches** and walk through [BREACH-RESPONSE.md](BREACH-RESPONSE.md) once before the pilot.

## What the code already supports, step by step

Built = in commit 63e223a. New = file present in the working tree on Dec 31, not yet committed or tested live. Planned = not in the code.

| Step | What exists |
|---|---|
| 1. NCSA registration | [DATA-MAP.md](DATA-MAP.md) lists the data, the purposes, the processors and their countries: the content the application needs. |
| 2. Data location | Built: a full Docker set-up for one Rwandan server (`docker-compose.yml`, `deploy/install.sh`, `docs/DEPLOY.md`), with Postgres, a worker, HTTPS and nightly backups. Built: a school can switch to its own AI provider (`providerFor` in `src/lib/ai/provider.ts`), which could be a model hosted in Rwanda behind an OpenAI-compatible address. New: `src/lib/ai/redact.ts` removes emails, phone numbers, national ID numbers and card numbers from every prompt and every text to embed, in `src/lib/ai/provider.ts`. Planned: no Rwandan model is set up. |
| 3. Consent | Built: a birth year is asked when a student joins a school. Under-16s at an institution are blocked from every AI feature until staff record a guardian's consent (`aiAllowed` in `src/lib/auth.ts`; guardian name, contact and method are kept in `guardian_consents`). New: uploads by an under-16 without consent wait, and are not sent to AI (`src/lib/ingest/index.ts`). Planned: no consent step for the transfer abroad itself. |
| 4. Privacy notice | Built (New today): `src/app/privacy/page.tsx`, public, marked as a draft, linked from the landing page and sign-in footers. |
| 5. School agreement | Partly built: each school's data is kept apart (memberships, course scopes). Staff access is limited by role (`src/lib/access.ts`). Organisation deletion is in the team console. New: staff views of student data are written to the audit log (`src/lib/privacy/access-log.ts`). Planned: a contract template. |
| 6. Data protection contact | The privacy notice reads `PRIVACY_CONTACT_EMAIL` if it is set. Otherwise it tells people to ask their school or write to the Algojua team. |
| 7. Provider terms | Built: names and emails never go into prompts. Built: the provider can be swapped per school (Settings > AI model) or for the whole server (env keys). Planned: no switch for Vertex AI. |
| 8. Breach response | Built: an `audit_log` and `auth_sessions` with IP and browser. [BREACH-RESPONSE.md](BREACH-RESPONSE.md) has the SQL and the notice templates. |
| Rights of students | Built: see and delete learning memory, or pause it (`/app/memory`, `DELETE /api/memory`). New: download my data (`GET /api/me/export`) and delete my account (`POST /api/me/account/delete`). New: the daily clean-up of old email bodies, rate-limit rows and expired sessions (`src/lib/privacy/retention.ts`). Built: learning memory is cleared after 6 to 12 months (`purgeOld`). |
