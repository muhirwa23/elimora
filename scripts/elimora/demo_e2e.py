"""End-to-end demo against a running Elimora server, over HTTP.

Runs the 16VC demo flow: a teacher uploads a PDF, a student gets page-cited
answers, the board teaches a worked example, and the student takes a quiz.

Usage (server must be running, and a platform admin must exist):
    ELIMORA_URL=http://127.0.0.1:8080 ELIMORA_ADMIN_EMAIL=... ELIMORA_ADMIN_PASSWORD=... \
        python scripts/elimora/demo_e2e.py
"""

import json
import os
import pathlib
import time
import urllib.error
import urllib.request
import uuid

BASE = os.getenv("ELIMORA_URL", "http://127.0.0.1:8080")
SAMPLE = pathlib.Path(__file__).parent / "sample"
PW = "demo-password-1"
RUN = uuid.uuid4().hex[:6]


def call(method, path, token=None, body=None, files=None):
    headers = {}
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
            out = json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{method} {path} -> {e.code}: {e.read()[:300]!r}")
    return out, (time.perf_counter() - t0) * 1000


def signin(email):
    return call(
        "POST",
        "/api/v1/auths/signin",
        body={
            "email": email,
            "password": PW
            if "admin@" not in email
            else os.environ["ELIMORA_ADMIN_PASSWORD"],
        },
    )[0]["token"]


def signup(email, name, invite):
    return call(
        "POST",
        "/auths/signup",
        body={"email": email, "name": name, "password": PW, "invite": invite},
    )[0]["token"]


def main():
    admin = call(
        "POST",
        "/api/v1/auths/signin",
        body={
            "email": os.environ["ELIMORA_ADMIN_EMAIL"],
            "password": os.environ["ELIMORA_ADMIN_PASSWORD"],
        },
    )[0]["token"]
    school, _ = call(
        "POST",
        "/api/v1/schools",
        admin,
        {"name": f"Demo Secondary School {RUN}", "kind": "secondary"},
    )
    inv, _ = call(
        "POST",
        f"/api/v1/schools/{school['id']}/admin-invites",
        admin,
        {"email": f"head-{RUN}@example.com"},
    )
    head = signup(f"head-{RUN}@example.com", "Head Teacher", inv["invite"])
    tinv, _ = call("POST", "/api/v1/invites", head, {"role": "teacher"})
    teacher = signup(f"teacher-{RUN}@example.com", "Ms Uwase", tinv["invite"])
    cls, _ = call(
        "POST",
        "/api/v1/classes",
        teacher,
        {"name": "S5 B Mathematics", "subject": "Mathematics", "level": "S5"},
    )
    print(f"1. School, admin, teacher and class created: {cls['name']}")

    mat, ms = call(
        "POST",
        f"/api/v1/classes/{cls['id']}/materials",
        teacher,
        files=("quadratics.pdf", (SAMPLE / "quadratics.pdf").read_bytes()),
    )
    print(
        f"2. Teacher uploaded quadratics.pdf: {mat['status']}, {mat['pages']} pages, {mat['passages']} passages, {ms:.0f} ms"
    )

    sinv, _ = call(
        "POST", "/api/v1/invites", teacher, {"role": "student", "class_id": cls["id"]}
    )
    student = signup(f"student-{RUN}@example.com", "Aline", sinv["invite"])
    print("3. Student joined with the class invite link")

    for q in [
        "What does the discriminant tell us?",
        "How do I find the vertex of x^2 - 4x + 3?",
        "Who won the 2022 World Cup?",
    ]:
        r, ms = call(
            "POST", f"/api/v1/classes/{cls['id']}/tutor/ask", student, {"question": q}
        )
        t = r["turn"]
        cites = (
            ", ".join(f"{c['material_title']} p.{c['page']}" for c in t["citations"])
            or "none"
        )
        print(
            f"4. Asked {q!r}: grounded={t['grounded']} citations=[{cites}] steps={len(t['steps'])} source={t['source']} ({ms:.0f} ms)"
        )

    key, _ = call(
        "POST",
        f"/api/v1/classes/{cls['id']}/answer-keys",
        teacher,
        {
            "topic": "Vertex of a parabola",
            "problem": "Find the vertex of y = x^2 - 4x + 3",
            "steps": [
                "a = 1, b = -4, c = 3",
                "x = -b / (2a) = 4 / 2 = 2",
                "y = 2^2 - 4(2) + 3 = -1",
            ],
            "final_answer": "Vertex (2, -1)",
        },
    )
    r, _ = call(
        "POST", f"/api/v1/classes/{cls['id']}/tutor/examples/{key['id']}", student
    )
    ops = [op["op"] for s in r["turn"]["steps"] for op in s["board"]]
    print(
        f"5. Board lesson from the teacher's answer key: {len(r['turn']['steps'])} steps, ops={ops}, tool={r['turn']['suggested_tool']['tool']}"
    )

    biz, _ = call(
        "POST",
        "/api/v1/classes",
        teacher,
        {"name": "S5 B Entrepreneurship", "subject": "Entrepreneurship", "level": "S5"},
    )
    call(
        "POST",
        f"/api/v1/classes/{biz['id']}/materials",
        teacher,
        files=("business.pdf", (SAMPLE / "business.pdf").read_bytes()),
    )
    binv, _ = call(
        "POST", "/api/v1/invites", teacher, {"role": "student", "class_id": biz["id"]}
    )
    call("POST", "/api/v1/invites/join", student, {"invite": binv["invite"]})
    made, _ = call("POST", f"/api/v1/classes/{biz['id']}/questions/generate", teacher)
    approved = []
    for q in made["questions"][:5]:
        call("PATCH", f"/api/v1/questions/{q['id']}", teacher, {"status": "approved"})
        approved.append(q)
    call(
        "POST",
        f"/api/v1/classes/{cls['id']}/questions",
        teacher,
        {
            "topic": "The Quadratic Formula",
            "prompt": "Solve 2x^2 + 3x - 2 = 0. Which pair is right?",
            "choices": ["x = 0.5 or x = -2", "x = 2 or x = -0.5", "x = 1 or x = -2"],
            "answer_index": 0,
        },
    )
    print(
        f"6. Entrepreneurship class: {made['created']} question drafts made from business.pdf; teacher approved 5. Maths: teacher wrote 1"
    )

    today, _ = call("GET", f"/api/v1/classes/{biz['id']}/practice/today", student)
    right = 0
    for i, q in enumerate(today):
        full = next(a for a in approved if a["id"] == q["id"])
        choice = (
            full["answer_index"]
            if i % 3
            else (full["answer_index"] + 1) % len(q["choices"])
        )  # one wrong in three
        res, _ = call(
            "POST",
            f"/api/v1/questions/{q['id']}/answer",
            student,
            {"chosen_index": choice},
        )
        right += res["correct"]
    mastery, _ = call("GET", f"/api/v1/classes/{biz['id']}/mastery", student)
    print(
        f"7. Student took the quiz: {right} of {len(today)} right. Mastery: "
        + "; ".join(f"{m['topic']}={m['state']}" for m in mastery)
    )

    dash, _ = call("GET", f"/api/v1/classes/{biz['id']}/dashboard", teacher)
    print(
        f"8. Teacher dashboard: active {dash['active_students_7d']}/{dash['students']}, asked {dash['questions_asked_7d']}, not covered {dash['not_covered_7d']}, practice answers {dash['practice_answers_7d']}, weak topics {[w['topic'] for w in dash['weak_topics']]}"
    )
    print(
        f"\nOpen {BASE}/elimora/ and sign in as teacher-{RUN}@example.com or student-{RUN}@example.com (password {PW})."
    )


if __name__ == "__main__":
    main()
