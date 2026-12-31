# Cited-answer test set

These files measure whether Algojua's tutor answers from the course material correctly: the facts are right, the
answer cites the page that holds them, it never cites a source that doesn't exist, and it says so when the course
doesn't cover a question. The guide's target is **95% or more correct with zero invented citations**.

- `courses/` – the course texts the questions are about. Plain text: each `# Heading` starts a new page when Algojua
  reads it in (pages of roughly 300–440 words, so the ingest's ~450-word page size puts each heading on a new page).
  Every body paragraph ends with punctuation, so none is mistaken for a heading.
- `cited/` – one test set per course document: the document's title and file, then its cases.
- `results/` – reports written by `scripts/eval-cited.ts` (not committed).

A case:

```json
{
  "id": "int-15",
  "question": "What is 100,000 RWF worth after 3 years at 5 percent per annum compounded annually?",
  "kind": "in_course",
  "mustInclude": [],
  "anyOf": [["115,762.50", "115,762.5", "115,763"]],
  "expectPages": [3],
  "forbid": [],
  "evidence": "which rounds to 115,763 RWF"
}
```

- `kind`: `in_course` (the answer is in the document) or `not_in_course` (a nearby topic the document doesn't cover).
- `mustInclude`: every item must appear in the answer. Matching ignores case, extra spaces, spaces round symbols,
  thousands separators (115,762.50 = 115 762.50), "percent" vs "%", LaTeX and Markdown. A number never matches inside
  a bigger one ("2" is not found in "12" or "2.5"), a word must start a word ("red" is not in "covered"), and a word
  under four letters must be whole ("red" is not in "reduced"), so write short stems out ("save", "saving", not "sav").
- `anyOf`: groups of alternatives; one item of each group must appear.
- `expectPages`: the pages of this document that hold the answer. At least one citation must point at one of them.
- `forbid`: must not appear. For a not-in-course case, put the answer the course doesn't give here, so a tutor that
  declines and then answers anyway is caught. List the other ways of writing it too ("18%", "eighteen percent",
  "0.18"; "semi-permeable", "selectively permeable"), but nothing a decline would naturally say, and nothing that is
  anywhere in the course (the data test checks: "18%" alone can't be used for VAT, because the interest notes say
  "18 percent").
- `evidence` (optional): a phrase copied from the expected page. A test checks it is really there, and the scripted
  demo model cites the passage that holds it.

`tests/evals-data.test.ts` checks every case against its course text: the evidence and facts are on the expected
pages, and nothing in a not-in-course case's `forbid` list is anywhere in the course.

**The starter set proves the method and catches regressions; it is not the pilot bar.** Each real pilot course needs
its own set of about 200 questions written with the course's lecturer, from the lecturer's own material, as the
guide asks. See `docs/EVALS.md` for how to add one.
