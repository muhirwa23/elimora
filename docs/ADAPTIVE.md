# Adaptive learning: each student's next step

Algojua picks one next step for each student in each class, with a reason in plain words, and two other options.
Lecturers can steer it. Everything here is our own code. No AI call is needed to choose a step.

## The student model (src/lib/adaptive/model.ts)

**Model.** An Elo-style rating, also known as a one-parameter IRT model, with guessing:
`P(right) = g + (1 − g) · σ(θ + δ − b)`

| Symbol | Meaning |
|---|---|
| θ | The student's overall ability in the class |
| δ | Their offset on one idea |
| b | The question's difficulty |
| g | The chance of guessing right: 1/options for multiple choice, 0.5 for true/false, 0 for written answers |

**Why not BKT.** We chose this over Bayesian Knowledge Tracing for three reasons:
- it learns each question's difficulty;
- it shares strength across ideas through θ, which gives new ideas a sensible start;
- it needs no per-skill fitting, which a pilot class can't supply.

**How it updates.** Every answer updates θ and δ.
- The error is scaled by (1 − g) and by how much the evidence counts:

  | Evidence | Weight |
  |---|---|
  | Repeat question | 0.3 |
  | Flashcard rating | 0.3 |
  | Written answer | 0.5, rounded to 0, ½ or 1 |
  | Quick question | 0.6 |

- Step sizes start larger and settle as answers build up, and grow again after a long gap. θ moves at a third of δ's rate.

**How question difficulty is learned.** A question's difficulty learns only from first tries by students who already have at least 3 answers on that idea. It starts from easy −0.8, medium 0 or hard +0.8.

**Forgetting.** Predictions use the same forgetting curve as the memory's spaced review.

**What "Mastered" means.** All of these must hold:
- the predicted chance is at least 80%;
- at least 3 graded answers;
- at least one of them on a medium or hard question;
- 2 of the last 3 answers right;
- the answers span at least a day.

**Cold start.** A new idea starts from the class's average offset on it, shrunk towards 0 while few students have tried it. Students with answers from before the model existed have them replayed in order.

**Safety of the stored numbers.**
- The stored ratings are never set from bad input: NaN and infinite values are refused.
- One student's answers in a class are written one at a time, using an advisory lock.
- Question rows are locked in a fixed order, so two students' answers can't deadlock.

## The next step (src/lib/adaptive/policy.ts)

The candidates, in this order:

1. **A recent mistake** (in the last 7 days, last answer not fully right):
   - If the student is still weak on the idea (chance below 60%) or got it wrong twice in a row: go over it with the tutor, using the chat with the exact mistake.
   - Otherwise: two quick questions, to check it was a slip.
   - After two tutor explanations of the same idea in a day, the tutor moves on and the lecturer sees "Still stuck".
2. **The lecturer's focus for the week.** It takes no more than about half of a day's steps.
3. **A short mixed review** of ideas that are due:
   - target about 85% right;
   - interleaved across ideas;
   - no more than about a third of the day's steps while new material is waiting.
4. **The next part of the course**, in the lecturer's order. In "Adapt to each student" mode, a two-question warm-up comes first when the part before it is still shaky.
5. **Harder questions** (target 60%) on an idea that comes easily, only when nothing is due.
6. **A mix of 5 questions** from the course.

**Practice difficulty (`calibrateDifficulty`).** Practice aims for a 75% chance of a right answer by default (lecturers can choose 85, 75 or 65), calibrated with hysteresis so a single slip or lucky guess never causes erratic jumps: it steps down to gentler pacing (~85%) after two misses in a row, a recurring mistake, or sustained low mastery, and steps up to stretch (~62%) only after sustained right answers. The chosen pacing is shown in plain words on the card and practice header.

**Autonomous labs & anti-looping.** Lessons with interactive labs (graph, spreadsheet or code) are picked automatically for hands-on remediation (when a student failed a lab or still struggles after a tutor explanation) and for post-lesson / productive-zone application, linking straight to the lab beat (`?set=...&section=...&step=...`). Recently taken steps enter a short cooldown so the tutor rotates smoothly instead of looping, and practice/lab outcomes close out open taken recommendations (`completed_at`, `outcome`).

**What a step carries.** Each step has:
- a title, for example "Go over Fractions with the tutor";
- one sentence for the student, for example 'Last time you chose "3/5" instead of "2/3".';
- a third-person line for the lecturer;
- the evidence behind it.

No ratings or numbers from the model are ever shown to students, and nobody is compared with classmates.

## Lecturer controls (teach page, `GET/PATCH /api/spaces/:id/adaptive`)

- **Mode:** "Adapt to each student" or "Follow my order". Mistakes and reviews still come first in both.
- **Practice difficulty.**
- **This week's focus.**
- **Course order** of documents.
- **Topics to skip.**
- **Where each student is heading.** Labels need 5 answers. Students whose memory is paused, or waiting for a guardian's consent, show only "Memory is off".

## Is it working?

Every answer stores the prediction made *before* it. The lecturer view shows, over 90 days:

- the model's Brier score against a baseline of the student's running accuracy;
- calibration bins, also split cold (under 3 answers on the idea) and warm;
- how often suggested steps are started and finished;
- how often a mistake comes back within 14 days.

**Logging.** Every recommendation is logged with all candidates and their scores, plus the policy version (`policy-2`) and the model version (`elo-1`).

**Limits.** There is no comparison group (Muhirwa, Dec 26: "Keep it off"), so these figures show the trend over time. They are not a controlled test.

## Privacy

Paused memory, or memory waiting for a guardian's consent, means nothing is read or logged. The step then follows the course order only.

| Action | Effect on adaptive data |
|---|---|
| Delete all memory, or a class's memory | Also deletes the rating and suggested steps |
| Forget one idea | Deletes its suggested steps; the rating is rebuilt from what is left |
| Old data | Suggested steps are deleted after 180 days |

## Database

Migration `0011_adaptive.sql`, also applied at runtime by `ensureMemorySchema`:

- **learner_concepts:** adds `delta`, `delta_n`, `wrong_streak`;
- **learner_events:** adds `item_ref`, `predicted`, `base_student`, `base_item`, `client_id` (with a unique index on user and client_id);
- **new tables:** `learner_abilities`, `learner_item_stats`, `recommendations`.

## FSRS forgetting-curve scheduling (src/lib/adaptive/fsrs.ts)

Algojua pairs two complementary models on each `(user_id, space_id, concept_key)` row in `learner_concepts`:

- **Elo (`theta`, `delta`, `b`)** estimates *how well* the student understands an idea and calibrates question difficulty.
- **FSRS (`fsrs_stability`, `fsrs_difficulty`, `fsrs_reps`, `fsrs_lapses`, `fsrs_state`, `fsrs_due_at`, `fsrs_last_review_at`)** schedules *when* that idea is about to fade in memory using `ts-fsrs` (deterministic, day-scale intervals, 90% target retention).

Every graded outcome (quizzes, exams, practice, interactive labs, flashcards, and mistake-fix exercises) updates both models inside `recordOutcomes`:
- `scoreToFsrsRating(score, hintsUsed, elapsedMs)` maps outcomes to `Again` (`< 0.50`), `Hard` (`< 0.75` or `>= 2` hints), `Easy` (`>= 0.95` with 0 hints and normal speed), or `Good`.
- `computeRetrievability(state, now)` computes the `0..1` probability of recall.
- In `policy.ts`, previously learned concepts (`p >= 0.45` or at least one correct answer) whose FSRS retrievability drops below `0.85` (or whose `fsrs_due_at <= now`) receive a priority boost and surface a plain-English reason (`"Due for a quick memory refresh — recall is fading."`) plus a retention badge on `NextStepCard`.
- Existing rows without FSRS columns default gracefully so older data and legacy tests remain backward-compatible.

## Fix the Tutor's Mistake (src/lib/adaptive/mistake-fix.ts)

Following the 2025 erroneous worked-example meta-analysis, **Fix the Tutor's Mistake** flips roles: the tutor presents a 3–4 step worked solution with one deliberate error matching the student's real recorded misconception, and the student must spot the step **and** write a short self-explanation of *why* it is wrong.

- **Strict pedagogical gating (`canRecommendFixMistake`):** Never recommended cold to beginners (`attempts === 0`) or without a non-empty recorded misconception. Prioritized when a concept has an active misconception and either moderate mastery or fading FSRS retrievability.
- **No answer leakage:** `POST /api/spaces/[id]/mistake-fix` persists the full exercise in `mistake_fix_exercises` and returns only the sanitized payload (problem + worked steps, never `errorStepIndex`, `correctStep`, or `expectedReasoning`).
- **Required self-explanation & closed loop:** `POST /api/spaces/[id]/mistake-fix/grade` enforces `explanation.trim().length >= 12`, grades step accuracy + explanation quality (AI grader; returns 503 `ai_unavailable` when AI is unavailable rather than serving canned fallback scores), returns a side-by-side **Wrong Step vs. Corrected Step** contrast, and feeds the result back into `recordOutcomes` (updating Elo + FSRS, clearing the misconception on pass, and closing open recommendations).
