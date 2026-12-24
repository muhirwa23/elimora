"""Vercel entrypoint for upstream Open TutorAI (no code changes to the app).

Storage: with a Postgres DATABASE_URL (for example the Neon database added in
the Vercel project's Storage tab) users and chats are kept for good. Without one
it falls back to SQLite in /tmp, which Vercel clears whenever an instance is
recycled, and each instance has its own copy.
"""

import os
import pathlib
import secrets

HERE = pathlib.Path(__file__).resolve().parent

if not os.getenv("DATABASE_URL") and os.getenv("POSTGRES_URL"):
    os.environ["DATABASE_URL"] = os.environ["POSTGRES_URL"]
if not os.getenv("DATABASE_URL"):
    data = pathlib.Path("/tmp/open-tutorai")
    data.mkdir(parents=True, exist_ok=True)
    os.environ["DATABASE_URL"] = f"sqlite:///{data}/open-tutorai.db"
os.environ.setdefault("UPLOAD_DIR", "/tmp/open-tutorai/uploads")
os.environ.setdefault("VECTOR_DB_PATH", "/tmp/open-tutorai/vector_db")
# The UI's files are on Vercel's CDN (public/); the backend only needs the app
# shell to answer deep links.
os.environ.setdefault("FRONTEND_BUILD_DIR", str(HERE / "spa"))
if not os.getenv("SECRET_KEY"):
    print("SECRET_KEY not set: using a random key for this instance")
    os.environ["SECRET_KEY"] = secrets.token_hex(32)

from data.database import init_database  # noqa: E402
from main import app  # noqa: E402,F401

# Create tables on cold start (idempotent).
init_database()
