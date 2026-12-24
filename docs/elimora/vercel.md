# Elimora on Vercel

Live at https://elimora-demo.vercel.app (Vercel project `elimora-demo`, region Cape Town).

## How it is deployed

- One Python function from `deploy/vercel/` (Vercel project root directory).
- `deploy/vercel/pyproject.toml`: only what the Elimora backend needs, plus
  `psycopg2-binary` for Postgres. Not the heavy optional stack in the root
  `requirements.txt`.
- `deploy/vercel/build.py`: Vercel's build step. Copies the backend packages,
  `main.py`, the web client and two optional sample chapters into the folder.
- `deploy/vercel/app.py`: entrypoint. Uses `DATABASE_URL` (or `POSTGRES_URL`),
  turns on school sign-up (`ELIMORA_SELF_SERVE=on`), creates tables on a cold
  start and redirects `/` to the web client.
- Deploys are made from the `elimora-r1` branch with Vercel's API; a push alone
  does not deploy.

## Environment variables (set in Vercel, never in the repo)

| Name | What |
|---|---|
| `SECRET_KEY` | Long random value that signs sign-in tokens. |
| `DATABASE_URL` | Postgres connection string. The Neon integration (Storage tab) sets it. |
| `ELIMORA_LLM_BASE_URL`, `ELIMORA_LLM_MODEL`, `ELIMORA_LLM_API_KEY` | Optional AI model. Without them the tutor quotes the notes. |

## Storage

Accounts, schools, classes, passages and the uploaded files themselves are all
stored in Postgres (`material_files` holds the original bytes), so nothing
depends on the function's disk. Without `DATABASE_URL` the app falls back to
SQLite in `/tmp`, which Vercel clears; the sign-up page then warns that
accounts may be cleared.

## Limits

- Vercel caps request bodies at 4.5 MB, so the web client refuses files over 4 MB.
- Hobby plan is for non-commercial use under Vercel's terms.
- School sign-up is open to anyone (`ELIMORA_SELF_SERVE=on`); there is no
  e-mail verification or rate limit yet.

## Checks

```bash
# all tests, also against a throwaway Postgres database
pytest -q
TEST_DATABASE_URL=postgresql://... pytest -q tests/test_elimora.py
# end to end against a running server (creates a "QA check" school each run)
python scripts/elimora/check_live.py https://elimora-demo.vercel.app
```
