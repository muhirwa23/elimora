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
# The backend's own catch-all only needs the app shell (index.html) to answer
# deep links; the UI's folders are mounted below.
os.environ.setdefault("FRONTEND_BUILD_DIR", str(HERE / "spa"))
if not os.getenv("SECRET_KEY"):
    print("SECRET_KEY not set: using a random key for this instance")
    os.environ["SECRET_KEY"] = secrets.token_hex(32)

from fastapi.responses import FileResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402

from data.database import init_database  # noqa: E402
from main import app  # noqa: E402

# Create tables on cold start (idempotent).
init_database()

# The built Svelte UI (see build.py). Literal folder names let Vercel see these
# mounts and serve the files from its CDN instead of this function. They are
# moved in front of the backend's "/" catch-all so they win.
_n = len(app.router.routes)
app.mount("/_app", StaticFiles(directory="web/_app", check_dir=False), name="ui-_app")
app.mount("/assets", StaticFiles(directory="web/assets", check_dir=False), name="ui-assets")
app.mount("/audio", StaticFiles(directory="web/audio", check_dir=False), name="ui-audio")
app.mount("/avatar", StaticFiles(directory="web/avatar", check_dir=False), name="ui-avatar")
app.mount("/classroom", StaticFiles(directory="web/classroom", check_dir=False), name="ui-classroom")
app.mount("/draco", StaticFiles(directory="web/draco", check_dir=False), name="ui-draco")
app.mount("/favicon", StaticFiles(directory="web/favicon", check_dir=False), name="ui-favicon")
app.mount("/images", StaticFiles(directory="web/images", check_dir=False), name="ui-images")
app.mount("/pyodide", StaticFiles(directory="web/pyodide", check_dir=False), name="ui-pyodide")
app.mount("/static", StaticFiles(directory="web/static", check_dir=False), name="ui-static")
app.mount("/themes", StaticFiles(directory="web/themes", check_dir=False), name="ui-themes")
app.mount("/wasm", StaticFiles(directory="web/wasm", check_dir=False), name="ui-wasm")
_ui_mounts = app.router.routes[_n:]
del app.router.routes[_n:]
app.router.routes[0:0] = _ui_mounts

_ROOT_FILES = HERE / "web_root"
_ROOT_NAMES = [
    "favicon.png",
    "grad-students.png",
    "manifest.json",
    "opensearch.xml",
    "robots.txt",
    "user.png",
]


def _root_file_route(name: str):
    def serve():
        return FileResponse(_ROOT_FILES / name)

    return serve


# Top-level UI files such as /favicon.png; these routes must also come before
# the "/" catch-all.
_n = len(app.router.routes)
for _name in _ROOT_NAMES:
    app.add_api_route(f"/{_name}", _root_file_route(_name), include_in_schema=False)
_root_routes = app.router.routes[_n:]
del app.router.routes[_n:]
app.router.routes[len(_ui_mounts) : len(_ui_mounts)] = _root_routes
