# Elimora demo on Vercel

The demo runs as one Python function on Vercel, from `deploy/vercel/`.

- `deploy/vercel/pyproject.toml`: only the packages the Elimora backend needs
  (about 50 MB), not the heavy optional stack in the root `requirements.txt`.
- `deploy/vercel/build.py`: Vercel's build step. It copies the backend packages,
  `main.py`, the web client and two sample PDFs from the repository root into
  `deploy/vercel/`. The Svelte UI, tests and docs are not deployed.
- `deploy/vercel/app.py`: the entrypoint. It points the database and uploads at
  `/tmp/elimora`, builds the demo school on a cold start through the app's own
  routes, redirects `/` to `/elimora/`, and adds `/api/v1/demo-info`, which the
  sign-in page uses to show "Sign in as teacher / student" buttons.

Vercel project settings: root directory `deploy/vercel`, framework FastAPI,
environment variable `SECRET_KEY` (a long random value, set in Vercel only).

## What this demo is and isn't

- **Demo data only.** Teacher `teacher@example.com`, student `student@example.com`,
  shared password shown on the sign-in page. Never put real student data here.
- **Data does not last.** Vercel functions have a temporary disk. Each new
  instance starts from the seeded demo; uploads and answers last only as long as
  that instance (usually minutes to hours). If two instances run at once, a sign-in
  from one still works on the other because the demo is seeded with fixed ids,
  but what a visitor adds on one instance is not on the other. A pilot needs a real database
  (Postgres) and file storage (Vercel Blob or S3) instead of `/tmp`.
- **Upload size:** Vercel limits a request body to 4.5 MB, so larger PDFs fail here.
- **No AI model** is connected unless `ELIMORA_LLM_*` variables are set in Vercel;
  the tutor then quotes the notes.
- **Hobby plan** is for non-commercial use under Vercel's terms; a paid pilot
  belongs on Pro or another host.

Check a live deployment end to end:

```bash
python scripts/elimora/check_live_demo.py https://<your-deployment>.vercel.app
```
