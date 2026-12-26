# Learner memory

The tutor remembers each student, per class and per idea, so it can reteach the exact point they got wrong,
bring ideas back just before they are forgotten, and pick practice for them.

## What is kept

| Table | What | Comes from |
|---|---|---|
| `learner_concepts` | One row per student, class and idea (`concept_key`, a normalised label): mastery, right/wrong counts, repeated mistakes, review interval and next review, the last mistake in plain words, what helped | Quiz, practice exam, practice, flashcard and lesson quick-question answers |
| `learner_events` | The evidence: one row per idea per attempt (outcome 0..1, the mistake, the question) or exposure (a reteach in chat or a lesson, `variant` personal/holdout), linked to its source (`attempt`, `study_set`, `chat_message`, `practice`) | Same, plus chat and lesson questions that touch a remembered idea |
| `learner_profiles` | The student's own choices: explanation style, pace, memory paused | The "What I remember" page only. Nothing is inferred. |

Ideas come from the material's own study sets (a question's `concept`, a flashcard's `concept`, a lesson section's
title). Mistakes are written from the question's answer key without AI ("Chose X instead of Y"; a lesson's own reason
for a wrong option; the marker's feedback for written answers). Student text kept is a short, scrubbed piece of
their answer (no emails, phone numbers or links).

## How it is used

- **Chat and lesson questions** (`memoryForTurn`): only the remembered ideas that match the question (at most 3)
  plus the student's chosen style and pace go into the prompt, a few hundred characters. No match, no extra tokens.
  When the idea was got wrong last time, the tutor is told to address that exact mistake and check it.
- **"Since last time"** card in an empty chat (`/api/spaces/:id/recap`): the latest mistake and ideas due. No AI.
- **Practise what's due** (`/api/spaces/:id/practice`): questions from the class's own ready quizzes, weighted to
  mistakes, then due, then weak ideas. No AI (written answers are still marked by the AI).
- **Review timing**: right answers push the next review out (about 1, 2, 5, 12 days...), a wrong one makes the idea
  due at once. Mastery shown to the tutor fades with time since the last look.

## Measuring that it works

`impact()` (shown to the lecturer, `/api/spaces/:id/memory`): for every mistake followed by another try on the same
idea, the repeat-mistake rate and the mark change, split by whether a personal reteach or personal practice came in
between. Optional comparison group: `MEMORY_HOLDOUT_PERCENT` (0 by default, max 50) gives that share of student-idea
pairs the normal tutor while still logging the exposure, for a fair comparison. Turning it on means those students get
less help, so it is the institution's decision.

## Privacy

- Nothing is kept or used for a student under 16 without a parent's consent (`aiAllowed`), or while memory is paused.
- Students see everything (`/app/memory`), and can delete one idea, a class or everything. Deleting also removes the
  idea's mastery score; quiz and exam marks stay as the class record.
- Lecturers see only their own class (`requireManage`), counted over the class's students.
- Removing a student from a course deletes their memory of that course.
- Retention: events after 12 months (6 for students of a school), remembered mistakes after 6 months
  (`purgeOld`, run at most hourly in the background of a write).
- The prompt tells the model not to quote the record or guess anything personal.

## Adaptive next step

The memory also feeds the adaptive model and the "Your next step" card; see docs/ADAPTIVE.md.

Since Dec 26, a mistake counts as standing while the last answer on that idea wasn't fully right (below 0.7, so a partly right quiz counts) and it was made in the last week. Before, the line was below 0.5.

