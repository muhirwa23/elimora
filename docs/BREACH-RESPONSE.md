# Breach response runbook

Use this when personal data may have been seen, copied, changed or lost by someone who should not have it.

- A suspicion is enough to start. Examples: a leaked key, a wrong person seeing a student's work, a lost laptop with a database dump, or strange database activity.
- **Draft. Have a lawyer check the notice wording and the deadlines before the pilot.**

## Who leads

- **Lead:** Muhirwa Jean Bosco (founder; data protection contact until someone else is appointed, see [PHASE0-LEGAL-STEPS.md](PHASE0-LEGAL-STEPS.md)).
- **Backup:** the second named person on the Algojua team. Name them before the pilot.
- The lead decides, keeps the record (below) and sends every notice. Nobody else talks to schools, parents or the press about the breach.

## First hour: contain it

1. **Write down the time you learned of it.** The 48-hour clock is counted from when you became aware.
2. **Stop the leak.**
   - Close the hole: revoke the access, take the page offline, or block the account.
   - Pausing the app for everyone is acceptable:
     - Vercel: pause the project or roll back.
     - Stretch Cloud: `docker compose stop app worker`.
3. **Sign everyone out.** Run `delete from auth_sessions;`.
4. **Rotate the keys that may be exposed.** Replace each one at its provider, then in Vercel's environment settings or the server's `.env`, then redeploy or restart. These are the real names in the code:

   | Key | What it unlocks | Note |
   |---|---|---|
   | `DATABASE_URL` / `POSTGRES_URL` (demo), `POSTGRES_PASSWORD` (Docker) | The whole database | On Neon, reset the role's password |
   | `APP_SECRET` (old name `SECRET_KEY`) | Encrypts the AI keys that schools save. Also signs sessions when `BETTER_AUTH_SECRET` is not set. | After a change, schools must re-enter their AI key in Settings > AI model |
   | `BETTER_AUTH_SECRET` | Signs sign-in cookies | Changing it signs everyone out |
   | `CRON_SECRET` | The nightly jobs endpoint | |
   | `DEEPSEEK_API` / `DEEPSEEK_API_KEY` | DeepSeek account | |
   | `GEMINI_API_KEY` | Google AI Studio project | |
   | `ELEVENLABS_API_KEY` | ElevenLabs, if used | |
   | `ELIMORA_LLM_API_KEY` | Other AI provider, if used | |
   | `SMTP_PASSWORD` or the password inside `SMTP_URL` | The Gmail mailbox that sends | Make a new Gmail app password and delete the old one |
   | Keys saved by a school (`ai_providers`) | That school's AI account | Ask the school to rotate theirs |

5. **Keep the evidence. Do not delete it.**
   - Export the Vercel logs (or `docker compose logs > breach-logs.txt`).
   - Take a database dump.
   - Copy the `audit_log` rows from the time of the breach.

## Find who is affected

Run these in `psql` against the production database. Change the times to match the breach window.

```sql
-- Who did what in the window (staff views of student data are action 'student.view').
select l.created_at, l.action, l.institution_id, u.email as actor, l.detail
from audit_log l left join users u on u.id = l.user_id
where l.created_at between '2027-01-10 00:00+02' and '2027-01-11 00:00+02'
order by l.created_at;

-- Sign-ins in the window, with IP address and browser (to spot a stranger's sessions).
select s.created_at, s.updated_at, u.email, s.ip_address, s.user_agent
from auth_sessions s join users u on u.id = s.user_id
where s.created_at between '2027-01-10 00:00+02' and '2027-01-11 00:00+02'
order by s.created_at;

-- Everyone at one school (when one school's data is involved), with guardian contact for under-16s.
select u.name, u.email, m.role, u.needs_guardian_consent, g.guardian_name, g.guardian_contact
from memberships m join users u on u.id = m.user_id
left join guardian_consents g on g.user_id = u.id
where m.institution_id = '<institution id>' order by m.role, u.name;

-- Students of one course.
select u.name, u.email from space_members sm join users u on u.id = sm.user_id
where sm.space_id = '<course id>' and sm.role = 'student';

-- Count of people per school, for the NCSA notice.
select i.name, count(*) filter (where m.role = 'student') as students, count(*) as people
from memberships m join institutions i on i.id = m.institution_id group by i.name;
```

Write down:

- which kinds of data were involved (see [DATA-MAP.md](DATA-MAP.md));
- how many people were affected;
- how many of them are under 16.

## Within 48 hours: notify NCSA

- Rwanda's data protection law (Law Nº 058/2021, Article 43, "Notification of personal data breach") requires notice to the supervisory authority, NCSA. The 48-hour deadline is from the project's notes. **Check the exact deadline and NCSA's current reporting channel with a lawyer.**
- Send what you know by the deadline, even if the investigation is not finished. Add the rest later.

```
To: National Cyber Security Authority (NCSA), personal data protection office
Subject: Personal data breach notification – Algojua (registration no. [  ])

1. Controller: Algojua ([company name, registration no.]), contact: [name, phone, email]
2. When it happened: [date/time, or "between ... and ..."]. When we learned of it: [date/time]
3. What happened: [plain description, e.g. "a database password was exposed in a public file"]
4. Data involved: [e.g. names, emails, chat questions, test scores]
5. People affected: [number] in [number] schools/universities, of whom [number] are under 16
6. Likely consequences: [e.g. "emails could be used for phishing; no passwords or payment data involved"]
7. What we have done: [contained at ..., keys rotated, sessions ended, ...]
8. What we will do: [fixes, dates]
9. How we are telling the people affected: [schools on ..., parents through schools on ...]
10. Still unknown: [list], next update by [date]
```

## Notify the people affected

Article 45 of the law ("Communication of a personal data breach to the data subject") covers this. Tell schools first, because they hold the parent contacts and the relationship. Send without delay once you know who is affected.

**To each school or university (dean or head):**

```
Subject: Algojua – data incident affecting [school name]

Dear [name],

On [date] we found that [what happened, in one sentence]. It affects [number] of your students
and staff. The information involved is [list]. [Passwords / payment details] were not involved.

What we did: [contained, keys changed, everyone signed out on ...].
What we ask you to do: [e.g. tell students to watch for fake emails; share the parent notice below].
We have reported it to NCSA on [date].

Questions: [name, phone]. We will update you by [date].
[Name], Algojua
```

**To parents or guardians (sent by or with the school):**

```
Subject: Information about your child's Algojua account

Dear parent or guardian,

Your child uses Algojua, the study tutor at [school name]. On [date], [what happened, in plain words].
This may include your child's [name / email / questions asked / scores].
It does not include [passwords / payment details / anything else not involved].

We have fixed the problem and reported it to the National Cyber Security Authority.
You do not need to do anything[, but please tell your child to ignore emails asking for their password].

If you have questions, contact [school contact] or [Algojua contact, phone].
```

## Afterwards

- **Keep a breach record** for every incident, including small ones that needed no notice:
  - dates and times;
  - what happened and the cause;
  - the data and people involved;
  - each notice sent, when and to whom;
  - the fixes.
  Store it outside the app database (for example in the company's shared drive).
- **Fix the cause.** Add a test that would have caught it, and update [DATA-MAP.md](DATA-MAP.md) if data flows changed.
- **Review in 2 weeks:** did the fix hold, and does this runbook need a change?
