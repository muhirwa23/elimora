"""End-to-end check of a running Elimora (local or deployed), as real users.

Signs up a new school (needs ELIMORA_SELF_SERVE=on on the server), creates a
class, uploads the sample notes, asks the tutor, adds a worked example,
approves practice questions, invites a student who signs up and practises, and
reads the teacher's insights. Every run creates a new "QA check" school with
example.com addresses, so run it against production sparingly.

Usage: python scripts/elimora/check_live.py https://your-deployment.vercel.app
"""

import json
import pathlib
import sys
import time
import urllib.error
import urllib.request
import uuid

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8080").rstrip("/")
SAMPLE = pathlib.Path(__file__).parent / "sample"
RUN = uuid.uuid4().hex[:6]
PW = f"qa-{uuid.uuid4().hex[:12]}"
fails = []


def call(method, path, token=None, body=None, files=None, raw=False):
    headers = {"User-Agent": "elimora-check"}
    data = None
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if files:
        boundary = uuid.uuid4().hex
        name, content = files
        data = (
            (
                f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
                "Content-Type: application/octet-stream\r\n\r\n"
            ).encode()
            + content
            + f"\r\n--{boundary}--\r\n".encode()
        )
        headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
    elif body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            out = r.read()
            if not raw:
                out = (
                    json.loads(out)
                    if "json" in r.headers.get("content-type", "")
                    else out
                )
    except urllib.error.HTTPError as e:
        raise SystemExit(f"FAIL {method} {path} -> {e.code}: {e.read()[:300]!r}")
    return out, (time.perf_counter() - t0) * 1000


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + (f"  ({detail})" if detail else ""))
    if not ok:
        fails.append(name)


page, ms = call("GET", "/elimora/")
check("web client loads", b"Elimora" in page, f"{ms:.0f} ms")
cfg, _ = call("GET", "/api/v1/elimora/config")
check(
    "school sign-up is open",
    cfg["self_serve"],
    f"persistent storage: {cfg['persistent']}",
)

admin = call(
    "POST",
    "/auths/signup-school",
    body={
        "email": f"qa-admin-{RUN}@example.com",
        "name": "QA Admin",
        "password": PW,
        "school_name": f"QA check {RUN}",
        "school_kind": "secondary",
    },
)[0]["token"]
cls, _ = call(
    "POST",
    "/api/v1/classes",
    admin,
    {"name": "QA Mathematics", "subject": "Mathematics", "level": "S5"},
)
check("school and class created", bool(cls.get("id")))
mat, ms = call(
    "POST",
    f"/api/v1/classes/{cls['id']}/materials",
    admin,
    files=("quadratics.pdf", (SAMPLE / "quadratics.pdf").read_bytes()),
)
check(
    "PDF upload is read",
    mat["status"] == "ready",
    f"{mat.get('pages')} pages, {ms:.0f} ms",
)
raw, _ = call("GET", f"/api/v1/materials/{mat['id']}/file", admin, raw=True)
check(
    "original file comes back intact", raw == (SAMPLE / "quadratics.pdf").read_bytes()
)

r, ms = call(
    "POST",
    f"/api/v1/classes/{cls['id']}/tutor/ask",
    admin,
    {"question": "What does the discriminant tell us?"},
)
cites = ", ".join(
    f"{c['material_title']} p.{c['page']}" for c in r["turn"]["citations"]
)
check("cited answer", r["turn"]["grounded"] and bool(cites), f"{cites}; {ms:.0f} ms")
r, _ = call(
    "POST",
    f"/api/v1/classes/{cls['id']}/tutor/ask",
    admin,
    {"question": "Who won the 2022 World Cup?"},
)
check("off-topic question refused", not r["turn"]["grounded"])
key, _ = call(
    "POST",
    f"/api/v1/classes/{cls['id']}/answer-keys",
    admin,
    {
        "topic": "Vertex of a parabola",
        "problem": "Find the vertex of y = x^2 - 4x + 3",
        "steps": [
            "a = 1, b = -4, c = 3",
            "x = -b / (2a) = 2",
            "y = 2^2 - 4(2) + 3 = -1",
        ],
        "final_answer": "Vertex (2, -1)",
    },
)
r, _ = call("POST", f"/api/v1/classes/{cls['id']}/tutor/examples/{key['id']}", admin)
check("worked example on the board", len(r["turn"]["steps"]) >= 3)
call(
    "POST",
    f"/api/v1/classes/{cls['id']}/questions",
    admin,
    {
        "topic": "The Quadratic Formula",
        "prompt": "Solve 2x^2 + 3x - 2 = 0. Which pair is right?",
        "choices": ["x = 0.5 or x = -2", "x = 2 or x = -0.5", "x = 1 or x = -2"],
        "answer_index": 0,
    },
)

inv, _ = call(
    "POST", "/api/v1/invites", admin, {"role": "student", "class_id": cls["id"]}
)
student = call(
    "POST",
    "/auths/signup",
    body={
        "email": f"qa-student-{RUN}@example.com",
        "name": "QA Student",
        "password": PW,
        "invite": inv["invite"],
    },
)[0]["token"]
today, _ = call("GET", f"/api/v1/classes/{cls['id']}/practice/today", student)
for q in today:
    call("POST", f"/api/v1/questions/{q['id']}/answer", student, {"chosen_index": 0})
check(
    "student joins by link and practises", len(today) >= 1, f"{len(today)} question(s)"
)
dash, _ = call("GET", f"/api/v1/classes/{cls['id']}/dashboard", admin)
check("teacher insights", dash["students"] == 1 and dash["practice_answers_7d"] >= 1)
again = call(
    "POST",
    "/api/v1/auths/signin",
    body={"email": f"qa-admin-{RUN}@example.com", "password": PW},
)[0]
check("signing in again works", bool(again.get("token")))

print("\nALL PASSED" if not fails else f"\n{len(fails)} FAILED: {fails}")
sys.exit(1 if fails else 0)
