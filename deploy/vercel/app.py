"""Vercel entrypoint for the Elimora demo.

Each function instance keeps its database and uploads in /tmp, which Vercel
clears when the instance is recycled. So on a cold start this file builds a
fresh demo: one school, a teacher, a student, two classes with sample notes,
a worked example and approved practice questions. Everything is demo data.
Anything a visitor adds lasts only as long as that instance.
"""

import os
import pathlib
import random
import secrets
import threading
import uuid

HERE = pathlib.Path(__file__).resolve().parent
DATA = pathlib.Path(os.getenv("ELIMORA_DATA_DIR", "/tmp/elimora"))
DATA.mkdir(parents=True, exist_ok=True)
os.environ.setdefault("DATABASE_URL", f"sqlite:///{DATA}/elimora.db")
os.environ.setdefault("UPLOAD_DIR", str(DATA / "uploads"))
os.environ.setdefault("VECTOR_DB_PATH", str(DATA / "vector_db"))
os.environ.setdefault("ELIMORA_SIGNUP_MODE", "invite")
if not os.getenv("SECRET_KEY"):
    # Set SECRET_KEY in the Vercel project. Without it each instance makes its own.
    print("SECRET_KEY not set: using a random key for this instance")
    os.environ["SECRET_KEY"] = secrets.token_hex(32)

from fastapi.responses import JSONResponse, RedirectResponse  # noqa: E402
from starlette.testclient import TestClient  # noqa: E402

from main import app  # noqa: E402

DEMO_PASSWORD = os.getenv("ELIMORA_DEMO_PASSWORD", "elimora-demo-2027")
DEMO_ACCOUNTS = [
    {"role": "teacher", "name": "Ms Uwase", "email": "teacher@example.com"},
    {"role": "student", "name": "Aline", "email": "student@example.com"},
]
SAMPLE = HERE / "demo_sample"
_seed_lock = threading.Lock()


def _seed() -> None:
    """Build the demo school through the app's own HTTP routes (in process)."""
    from accounts.users.service import AccountService
    from data.database import SessionLocal, init_database

    init_database()
    db = SessionLocal()
    try:
        svc = AccountService(db)
        if svc.get_user_by_email(DEMO_ACCOUNTS[0]["email"]):
            return
        admin_pw = secrets.token_urlsafe(24)  # never shown; only used to seed
        svc.create_user(
            email="platform-admin@example.com",
            name="Platform admin",
            password_plain=admin_pw,
            is_admin=True,
        )
    finally:
        db.close()

    c = TestClient(app)

    def call(method, path, token=None, json=None, files=None):
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        r = c.request(method, path, headers=headers, json=json, files=files)
        if r.status_code >= 400:
            raise RuntimeError(f"seed {method} {path} -> {r.status_code}: {r.text[:300]}")
        return r.json()

    def signup(email, name, invite):
        body = {"email": email, "name": name, "password": DEMO_PASSWORD, "invite": invite}
        return call("POST", "/auths/signup", json=body)["token"]

    admin = call(
        "POST",
        "/api/v1/auths/signin",
        json={"email": "platform-admin@example.com", "password": admin_pw},
    )["token"]
    school = call("POST", "/api/v1/schools", admin, {"name": "Kigali Demo Secondary School", "kind": "secondary"})
    inv = call("POST", f"/api/v1/schools/{school['id']}/admin-invites", admin, {"email": "head@example.com"})
    head = signup("head@example.com", "Head Teacher", inv["invite"])
    tinv = call("POST", "/api/v1/invites", head, {"role": "teacher"})
    teacher = signup("teacher@example.com", "Ms Uwase", tinv["invite"])

    maths = call("POST", "/api/v1/classes", teacher, {"name": "S5 B Mathematics", "subject": "Mathematics", "level": "S5"})
    call(
        "POST",
        f"/api/v1/classes/{maths['id']}/materials",
        teacher,
        files={"file": ("quadratics.pdf", (SAMPLE / "quadratics.pdf").read_bytes())},
    )
    sinv = call("POST", "/api/v1/invites", teacher, {"role": "student", "class_id": maths["id"]})
    student = signup("student@example.com", "Aline", sinv["invite"])
    call(
        "POST",
        f"/api/v1/classes/{maths['id']}/answer-keys",
        teacher,
        {
            "topic": "Vertex of a parabola",
            "problem": "Find the vertex of y = x^2 - 4x + 3",
            "steps": ["a = 1, b = -4, c = 3", "x = -b / (2a) = 4 / 2 = 2", "y = 2^2 - 4(2) + 3 = -1"],
            "final_answer": "Vertex (2, -1)",
        },
    )
    call(
        "POST",
        f"/api/v1/classes/{maths['id']}/questions",
        teacher,
        {
            "topic": "The Quadratic Formula",
            "prompt": "Solve 2x^2 + 3x - 2 = 0. Which pair is right?",
            "choices": ["x = 0.5 or x = -2", "x = 2 or x = -0.5", "x = 1 or x = -2"],
            "answer_index": 0,
        },
    )

    biz = call("POST", "/api/v1/classes", teacher, {"name": "S5 B Entrepreneurship", "subject": "Entrepreneurship", "level": "S5"})
    call(
        "POST",
        f"/api/v1/classes/{biz['id']}/materials",
        teacher,
        files={"file": ("business.pdf", (SAMPLE / "business.pdf").read_bytes())},
    )
    binv = call("POST", "/api/v1/invites", teacher, {"role": "student", "class_id": biz["id"]})
    call("POST", "/api/v1/invites/join", student, {"invite": binv["invite"]})
    made = call("POST", f"/api/v1/classes/{biz['id']}/questions/generate", teacher)
    for q in made["questions"][:5]:
        call("PATCH", f"/api/v1/questions/{q['id']}", teacher, {"status": "approved"})
    print("Elimora demo data ready")


def ensure_demo() -> None:
    """Seed with fixed ids, so every instance holds the same users and classes.

    Vercel can run several instances at once, each with its own /tmp database.
    With the same ids everywhere, a sign-in made on one instance still works
    on another (the token names a user id, signed with the shared SECRET_KEY).
    """
    rng = random.Random("elimora-demo-v1")
    real_uuid4 = uuid.uuid4
    uuid.uuid4 = lambda: uuid.UUID(int=rng.getrandbits(128), version=4)
    try:
        with _seed_lock:
            _seed()
    finally:
        uuid.uuid4 = real_uuid4


@app.get("/", include_in_schema=False)
def _root():
    return RedirectResponse("/elimora/")


@app.get("/api/v1/demo-info", include_in_schema=False)
def _demo_info():
    return JSONResponse(
        {
            "demo": True,
            "password": DEMO_PASSWORD,
            "accounts": DEMO_ACCOUNTS,
            "note": "Demo data only. It resets from time to time.",
        }
    )


ensure_demo()
