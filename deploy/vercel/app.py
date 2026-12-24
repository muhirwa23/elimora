"""Vercel entrypoint for Elimora.

Storage: with a Postgres DATABASE_URL (for example the Neon database added in
the Vercel project's Storage tab) accounts, classes and uploaded files are kept
for good. Without one the app falls back to SQLite in /tmp, which Vercel clears
whenever an instance is recycled; the sign-up page then says so.
"""

import os
import pathlib
import secrets

# Vercel's Neon integration sets DATABASE_URL; some setups only set POSTGRES_URL.
if not os.getenv("DATABASE_URL") and os.getenv("POSTGRES_URL"):
    os.environ["DATABASE_URL"] = os.environ["POSTGRES_URL"]
if not os.getenv("DATABASE_URL"):
    data = pathlib.Path(os.getenv("ELIMORA_DATA_DIR", "/tmp/elimora"))
    data.mkdir(parents=True, exist_ok=True)
    os.environ["DATABASE_URL"] = f"sqlite:///{data}/elimora.db"
os.environ.setdefault("UPLOAD_DIR", "/tmp/elimora/uploads")
os.environ.setdefault("VECTOR_DB_PATH", "/tmp/elimora/vector_db")
os.environ.setdefault("ELIMORA_SIGNUP_MODE", "invite")
os.environ.setdefault("ELIMORA_SELF_SERVE", "on")
if not os.getenv("SECRET_KEY"):
    # Set SECRET_KEY in the Vercel project. Without it each instance makes its own.
    print("SECRET_KEY not set: using a random key for this instance")
    os.environ["SECRET_KEY"] = secrets.token_hex(32)

from fastapi.responses import RedirectResponse  # noqa: E402

from data.database import init_database  # noqa: E402
from main import app  # noqa: E402

# Create tables on cold start (idempotent). The ASGI lifespan does this too,
# but not every serverless start runs it before the first request.
init_database()


@app.get("/", include_in_schema=False)
def _root():
    return RedirectResponse("/elimora/")
