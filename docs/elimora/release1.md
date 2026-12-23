# Elimora release 1: what is built, how to run it, known limits

Status: work in progress on branch `elimora-r1`, built on Open TutorAI Community
Edition `196c547` (BSD-3-Clause, copyright R2D-dev; licence and attribution kept).
Follows the "Elimora release 1 build plan": milestones 1 and 2 done, plus a
first version of the lesson board (3), practice and mastery (4) and the teacher
dashboard (6).

## What a pilot class can do

1. The platform admin creates a school and sends its first admin a one-time link.
2. The school admin invites teachers; a teacher creates a class and sends each
   student a one-time link (ticking "needs parent consent" for under-16s).
3. The teacher uploads PDF, Word, PowerPoint or text notes. Each page is split
   into passages that keep their page number and heading.
4. A student asks a question. Elimora searches **only that class's** materials and
   answers on the lesson board, quoting the notes, with the material and page.
   If the notes don't cover the question, it says so and doesn't answer.
5. The teacher writes a worked solution once; the board teaches it step by step,
   every step in order, and offers a live graph when there's a function.
6. Elimora drafts multiple-choice questions from definitions in the notes; the
   teacher approves them; students practise daily with spaced repetition (FSRS)
   and see a mastery map per topic.
7. The teacher dashboard shows weekly activity, weak topics, questions the notes
   didn't cover and answers students marked as wrong.

## Code map

| Part | Where |
|---|---|
| Schools, classes, members, invites, consent | `data/models/school.py`, `learning/classrooms/service.py`, `gateway/http/routers/schools.py` |
| Invite-only sign-up | `gateway/http/routers/auth.py` (`ELIMORA_SIGNUP_MODE`) |
| Text extraction with pages, passages | `content/materials/extraction.py`, `chunking.py`, `service.py` |
| Class search (BM25, cached per class) | `ai/retrieval/class_search.py` |
| Lesson turn format, composer, model client | `ai/tutor/lesson.py`, `composer.py`, `llm.py`, `service.py` |
| Practice, FSRS, mastery, dashboard | `learning/practice/` |
| HTTP routes | `gateway/http/routers/learn.py` |
| Web client (board, avatar, teacher and student pages) | `elimora_web/` served at `/elimora/` |
| Tests | `tests/test_elimora.py` |
| Eval, demo, sample notes, UI smoke test | `scripts/eval_citations.py`, `scripts/elimora/` |

## Run it

```bash
python3.12 -m venv .venv && . .venv/bin/activate
pip install -r requirements-ci.txt pypdf==4.3.1 fsrs==6.3.4
export SECRET_KEY=$(python -c "import secrets; print(secrets.token_hex(32))")
python scripts/elimora/create_platform_admin.py you@example.com "Your Name"
uvicorn main:app --port 8080
# open http://localhost:8080/elimora/
```

Optional model (otherwise the tutor runs offline and only quotes the notes):

```bash
export ELIMORA_LLM_BASE_URL=https://api.openai.com/v1   # any OpenAI-compatible API, Ollama's /v1 too
export ELIMORA_LLM_API_KEY=...
export ELIMORA_LLM_MODEL=gpt-4o-mini
```

The model only sees the retrieved passages, must cite their ids, and the server
fills in titles and pages itself. A model turn that cites anything else, or
answers without a citation, is thrown away and the quoted answer is used.

Checks:

```bash
pytest -q                                   # all tests
python scripts/eval_citations.py scripts/elimora/sample/eval_questions.json \
  scripts/elimora/sample/quadratics.pdf scripts/elimora/sample/business.docx
ELIMORA_ADMIN_EMAIL=... ELIMORA_ADMIN_PASSWORD=... python scripts/elimora/demo_e2e.py
```

## Measured on the build machine (Dec 23 2026)

- Test suite: upstream 221 tests pass before and after; 18 Elimora tests pass (239 in all).
- Citation check set (30 questions written as students would ask, about the 13
  sample pages): 26/30 cite the right page; 1 answered as "not covered"; 3 cite a
  nearby page. 0 of 5 off-topic questions got an answer. The grounding thresholds
  were tuned on this same set, so expect lower on new material: build a fresh
  30-question set from each pilot teacher's notes before students get access.
- Upload of the 8-page sample PDF: about 250 ms including indexing. Answer time
  without a model: about 20 ms on the server.
- Search index build: about 1 s for 5,000 passages of 400 words (worst case,
  synthetic); queries 2 to 30 ms after that.
- UI: an automated jsdom check (`scripts/elimora/ui-smoke/`) passes 11 checks
  against the running server. No real browser or phone test yet.

## Known limits (honest list)

- **Search is keyword-based (BM25).** It misses synonyms ("big" vs "large") and
  mixed-language questions. Next: hybrid with a small multilingual embedding model.
- **No model was used in testing.** No API key on the build machine. The model
  path is tested with a fake model; answer quality with a real one is unmeasured,
  and so is cost per session.
- **Board math is plain text** (x^2), no KaTeX yet. The avatar is a light 2D face
  with the browser's voice; Open TutorAI's 3D avatar is not connected to the board
  yet (it lives in the Svelte UI, which this client doesn't use).
- **The web client is separate from Open TutorAI's Svelte UI.** It needs no build
  step and is about 50 KB, which suits phones, but the two UIs aren't merged.
- **Question drafts come from definition sentences only.** Worked-maths notes
  produce few drafts; teachers can write their own questions.
- **Not done from the plan yet:** safety filter for under-18 chat, cost cap per
  student, Smart Lab code tool, error monitoring, backups, load test, migrations
  (tables are created with `create_all`; an existing upstream database won't get
  the new `users` columns without a migration).
- **Upstream endpoints** are not yet locked down for students (see
  `endpoint-permissions.md`).
- **Rwanda data protection** (Law 058/2021): registration, where data is stored,
  breach notice. The code records consent; the legal steps are yours, with a lawyer.
