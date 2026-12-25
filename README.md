# Algojua

Algojua turns a class's own material into a study companion. Lecturers upload notes, slides, readings and past papers once; every student gets:

- **A tutor that cites the page**: answers come from the class material, each claim links to the page and the paragraph lights up in the document.
- **Whiteboard lessons**: a narrated lesson written step by step on a board, with a teacher avatar, captions, and questions mid-lesson.
- **Study tools made once per document and shared with the class**: summary, notes, chapters, flashcards (FSRS spaced repetition), quiz, study plan and audio recap. Lecturers can check, edit and approve them.
- **Practice exams** from the material, shaped by up to 3 past papers or a syllabus, or a past paper practised as written; 5 question types, timer, autosave, instant marking (written answers marked against key points).
- **Mastery map and lecturer dashboard**: weak concepts, students who need attention, the questions students ask.
- **Safety for schools**: roles per institution, class join codes, parental consent for under-16s before AI features, student names never sent to the AI model.

## Stack
Next.js 16 (App Router, TypeScript, Tailwind), Postgres 16 with pgvector, a Postgres-backed job queue with a worker process, pdf.js for reading and showing PDFs, any OpenAI-compatible model API (DeepSeek, OpenRouter, …) configured per institution in Settings.

## Run locally
```bash
npm ci --legacy-peer-deps
export DATABASE_URL=postgres://user:pass@localhost/elimora   # Postgres with the pgvector extension available
npm run migrate
npm run dev            # http://localhost:3000
npm run worker         # optional: background jobs (uploads and study sets also run inline in dev)
```
Tests: `npm test` (unit), `scripts/smoke.sh` (API end to end, no model), `scripts/smoke-ai.sh` with `node tests/e2e/mock-llm.mjs` (AI paths against a stand-in provider), `tests/e2e/qa.mjs` (browser walk-through with Playwright).

## Deploy
See [docs/DEPLOY.md](docs/DEPLOY.md): Docker Compose on one server (app, worker, Postgres, Caddy HTTPS, nightly backups).
