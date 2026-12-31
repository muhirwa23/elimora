# Cited-answer test set

The test set measures the tutor's answers in the student chat: are they correct, do they cite the right page of the
course material, do they ever cite a source that doesn't exist, and does the tutor say so when the course doesn't
cover a question? The product guide's target is **95% or more correct with zero invented citations**.

It runs the real pipeline. `src/lib/answer.ts` holds the steps the student chat uses (find the passages, build the
prompt, stream the model, split off the follow-ups, drop citations to unknown sources), and both the chat route and
the test set call it. A change to retrieval, the tutor prompt or the model shows up in the score.

## What the numbers mean

| Number | Meaning |
| --- | --- |
| **Headline** | Share of all questions answered correctly. It **meets the target only when every question of the run has been asked, at least 95% of them passed (compared exactly, so 94.96% shown as 95% doesn't count) and there is not one invented citation**: one invented citation anywhere means the run is below target, whatever the percentage. A run still being asked shows "not judged yet". |
| In the course | Questions the material answers. Correct = every required fact present, nothing forbidden, no invented citation, and at least one citation to a page that holds the answer (in the right document). |
| Not in the course | Questions on nearby topics the material doesn't cover. Correct = the tutor says the material doesn't cover it, invents no citation, and (in a course kept to its material, as these are) doesn't answer from general knowledge. |
| Invented citations | `[n]` markers in the model's raw text that point at no source it was given. The chat removes these before students see them, so this number is the only place they show. |
| Citation precision | Of the citations in in-course answers, the share that point at an expected page. Low precision with a good score means the tutor cites loosely. |
| First word | Time from the question to the first word of the answer (median and 90th percentile). It includes the search. |
| Tokens | Tokens the chat calls used, read from the AI usage log (purpose `eval`). Search embeddings are not counted. |

A failure always says why: which fact was missing, which page was cited instead, which citation was invented, or that
the tutor didn't decline.

How facts are matched (`src/lib/evals/score.ts`): case is ignored and runs of spaces count as one; a number reads the
same with or without thousands separators (115,762.50 = 115 762.50 = 115762.50) but a list such as "2, 300" stays two
numbers; "%", "percent" and "per cent" are the same; spaces round symbols don't matter ("I = P × r × t" = "I=P×r×t");
LaTeX and Markdown decoration is ignored. A number never matches inside a bigger one ("2" is not in "12" or "2.5"), a
word must start a word ("red" is not in "covered"), and a word of under four letters must be the whole word ("red" is
not in "reduced"). Citations inside `$...$` maths don't count, but money is not taken for maths ("US$ 50 [7] and $1"
still counts the [7]). A decline is recognised in the prompt's own wording and in the usual others ("I can't find",
"isn't in your notes", "your notes have nothing on ...").

## Running it

### The live model (the team console)

The live DeepSeek run is done by the Algojua team from **/platform/evals** (team console, platform admins only;
everyone else gets 404). The page warns how many questions a run asks, because each run uses AI credit, and it never
starts on its own: press **Start a run**. It then asks one question per request, so no request comes near a
serverless time limit, and shows progress and the score as it fills in. Stop pauses after the current question;
**Continue** asks the rest later. Every run is kept in the `eval_runs` table (migration 0016, applied at runtime).

The console uses the server's own model, exactly as students get it: DeepSeek when `DEEPSEEK_API` is set, with Gemini
behind it. The course documents live in one hidden, platform-owned institution ("Algojua answer check (internal)",
suspended, no members, no licence) with one archived course that keeps the tutor to its material. It is made on the
first run and reused; a document is read in again only when its course text changes. Nothing is visible to schools.

### A script against a database

```sh
# The server's model (DeepSeek or Gemini from the environment):
DATABASE_URL=postgres://... npx tsx scripts/eval-cited.ts

# Another OpenAI-compatible model, e.g. the scripted demo model for a free local check:
node tests/e2e/demo-llm.mjs &   # port 4020
DATABASE_URL=postgres://elimora:elimora@localhost/elimora \
EVAL_LLM_BASE_URL=http://localhost:4020/v1 EVAL_LLM_API_KEY=demo-key \
EVAL_LLM_MODEL=demo EVAL_LLM_EMBEDDING_MODEL=demo-embed \
npx tsx scripts/eval-cited.ts
```

Options: `--set <name>` and `--case <id>` (both repeatable), `--limit <n>`, `--no-write`. The script makes a throwaway
institution, course and user, reads the documents in through the normal ingest, asks every question, prints the
report, writes it to `evals/results/`, and deletes everything it made. It exits 0 when the headline meets the target,
2 when it doesn't and 1 on an error, so it can gate a release.

The demo model answers each test question from the case's own facts and cites whichever retrieved passage holds the
case's evidence, so a local run checks retrieval and citations without a paid model. Three of its answers are wrong on
purpose (a wrong number, an invented citation, an answer from general knowledge) to show the scorer catching them.
On 31 Dec 2026, after the stricter matching, it scored 95% with 1 invented citation (76 of 80, below the target
because of the invented citation): the three planted failures plus one real retrieval miss, where the passage
holding the answer wasn't among the eight the search returned (which cases miss varies a little between runs,
because passages with tied search scores come back in a different order). The demo model reads the case files when
it starts, so restart it after changing `evals/cited/*.json`.

## Adding a course's own set

The starter set (photosynthesis and respiration for S5 biology, simple and compound interest for business maths)
proves the method and catches regressions. **Each pilot course needs its own set of about 200 questions, written with
the course's lecturer** from the lecturer's own material.

1. Put the course text in `evals/courses/<name>.md`, one `# Heading` per page (about 300–440 words a page; end every
   body paragraph with punctuation). For a PDF, copy its text page by page so the page numbers match the PDF.
2. Write `evals/cited/<name>.json`: `name`, `title`, `document` (`title`, `file`), and `cases`. See `evals/README.md`
   for the case format. Aim for about 85% in-course questions spread over every page, and 15% on nearby topics the
   course doesn't cover. Ask the lecturer for the questions students really ask, including the calculations.
3. Register the set: add its JSON import to `src/lib/evals/sets.ts` and its text to `src/lib/evals/course-texts.ts`.
4. Run `npx vitest run tests/evals-data.test.ts`: it checks that each case's facts and evidence are on its pages and
   that nothing in a not-in-course case is in fact covered.
5. Run the script with the demo model, then the live run from /platform/evals.

Keep a set's questions and answers private to the course: the lecturer's material may not be public.
