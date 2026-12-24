"""Elimora release 1: tenancy, invites, materials, cited answers, lessons, practice."""

import pathlib

import pytest

from accounts.users.service import AccountService
from data.models import Material, MaterialFile, Passage

SAMPLE = pathlib.Path(__file__).resolve().parents[1] / "scripts" / "elimora" / "sample"
PW = "correct-horse-1"


@pytest.fixture(autouse=True)
def invite_mode(monkeypatch):
    monkeypatch.setenv("ELIMORA_SIGNUP_MODE", "invite")


def H(tok):
    return {"Authorization": f"Bearer {tok}"}


def signin(client, email):
    r = client.post("/api/v1/auths/signin", json={"email": email, "password": PW})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def signup(client, email, invite, name="User"):
    return client.post(
        "/auths/signup",
        json={
            "email": email,
            "name": name,
            "password": PW,
            "invite": invite,
            "role": "admin",
        },
    )


@pytest.fixture
def world(client, db):
    """Two schools. A: admin, teacher, 2 students in one class. B: admin, teacher."""
    AccountService(db).create_user("root@example.com", "Root", PW, is_admin=True)
    root = signin(client, "root@example.com")
    w = {"root": root}
    for tag in ("a", "b"):
        school = client.post(
            "/api/v1/schools",
            json={"name": f"School {tag}", "kind": "secondary"},
            headers=H(root),
        ).json()
        inv = client.post(
            f"/api/v1/schools/{school['id']}/admin-invites",
            json={"email": f"admin-{tag}@example.com"},
            headers=H(root),
        ).json()
        assert (
            signup(client, f"admin-{tag}@example.com", inv["invite"]).status_code == 200
        )
        admin = signin(client, f"admin-{tag}@example.com")
        tinv = client.post(
            "/api/v1/invites", json={"role": "teacher"}, headers=H(admin)
        ).json()
        assert (
            signup(client, f"teacher-{tag}@example.com", tinv["invite"]).status_code
            == 200
        )
        teacher = signin(client, f"teacher-{tag}@example.com")
        cls = client.post(
            "/api/v1/classes",
            json={"name": f"S5 Maths {tag}", "subject": "Maths", "level": "S5"},
            headers=H(teacher),
        ).json()
        w[tag] = {"school": school, "admin": admin, "teacher": teacher, "class": cls}
    # two students in school A's class, one needing parental consent
    a = w["a"]
    s1 = client.post(
        "/api/v1/invites",
        json={"role": "student", "class_id": a["class"]["id"]},
        headers=H(a["teacher"]),
    ).json()
    s2 = client.post(
        "/api/v1/invites",
        json={"role": "student", "class_id": a["class"]["id"], "needs_consent": True},
        headers=H(a["teacher"]),
    ).json()
    assert signup(client, "s1@example.com", s1["invite"], "Aline").status_code == 200
    assert signup(client, "s2@example.com", s2["invite"], "Eric").status_code == 200
    a["s1"], a["s2"] = (
        signin(client, "s1@example.com"),
        signin(client, "s2@example.com"),
    )
    return w


def upload(client, tok, class_id, name="quadratics.pdf", data=None):
    data = data if data is not None else (SAMPLE / name).read_bytes()
    return client.post(
        f"/api/v1/classes/{class_id}/materials",
        files={"file": (name, data, "application/octet-stream")},
        headers=H(tok),
    )


# ── Sign-up and roles ────────────────────────────────────────────────────────


def test_signup_needs_invite_and_never_makes_admin(client):
    r = client.post(
        "/auths/signup",
        json={
            "email": "first@example.com",
            "name": "F",
            "password": PW,
            "role": "admin",
        },
    )
    assert r.status_code == 403


def test_invite_decides_role_and_is_single_use(client, world):
    me = client.get("/api/v1/me", headers=H(world["a"]["s1"])).json()
    assert me["role"] == "student" and me["school"]["name"] == "School a"
    inv = client.post(
        "/api/v1/invites",
        json={
            "role": "student",
            "class_id": world["a"]["class"]["id"],
            "email": "only@example.com",
        },
        headers=H(world["a"]["teacher"]),
    ).json()
    assert signup(client, "other@example.com", inv["invite"]).status_code == 400
    assert signup(client, "only@example.com", inv["invite"]).status_code == 200
    assert signup(client, "again@example.com", inv["invite"]).status_code == 400


def test_students_and_teachers_cannot_escalate(client, world):
    a = world["a"]
    assert (
        client.post(
            "/api/v1/schools", json={"name": "New school"}, headers=H(a["admin"])
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/invites", json={"role": "teacher"}, headers=H(a["teacher"])
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/invites",
            json={"role": "student", "class_id": a["class"]["id"]},
            headers=H(a["s1"]),
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/classes", json={"name": "Mine"}, headers=H(a["s1"])
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/classes/{a['class']['id']}/roster", headers=H(a["s1"])
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/classes/{a['class']['id']}/dashboard", headers=H(a["s1"])
        ).status_code
        == 403
    )
    assert upload(client, a["s1"], a["class"]["id"]).status_code == 403
    assert client.get("/api/v1/classes").status_code in (401, 403)


# ── Tenancy ──────────────────────────────────────────────────────────────────


def test_school_b_cannot_see_school_a(client, world):
    a, b = world["a"], world["b"]
    cid = a["class"]["id"]
    mat = upload(client, a["teacher"], cid).json()
    q = client.post(
        f"/api/v1/classes/{cid}/questions",
        json={"prompt": "2+2?", "choices": ["3", "4"], "answer_index": 1},
        headers=H(a["teacher"]),
    ).json()
    for tok in (b["teacher"], b["admin"]):
        assert client.get(f"/api/v1/classes/{cid}", headers=H(tok)).status_code == 404
        assert (
            client.get(f"/api/v1/classes/{cid}/materials", headers=H(tok)).status_code
            == 404
        )
        assert (
            client.get(
                f"/api/v1/materials/{mat['id']}/pages/1", headers=H(tok)
            ).status_code
            == 404
        )
        assert (
            client.get(
                f"/api/v1/materials/{mat['id']}/file", headers=H(tok)
            ).status_code
            == 404
        )
        assert (
            client.delete(f"/api/v1/materials/{mat['id']}", headers=H(tok)).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/v1/classes/{cid}/tutor/ask",
                json={"question": "What is the vertex?"},
                headers=H(tok),
            ).status_code
            == 404
        )
        assert (
            client.get(f"/api/v1/classes/{cid}/questions", headers=H(tok)).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/v1/questions/{q['id']}/answer",
                json={"chosen_index": 1},
                headers=H(tok),
            ).status_code
            == 404
        )
        assert (
            client.get(f"/api/v1/classes/{cid}/roster", headers=H(tok)).status_code
            == 404
        )
        assert (
            client.get(f"/api/v1/classes/{cid}/dashboard", headers=H(tok)).status_code
            == 404
        )
        assert all(
            c["id"] != cid for c in client.get("/api/v1/classes", headers=H(tok)).json()
        )
    # B's teacher cannot invite into A's class either
    r = client.post(
        "/api/v1/invites",
        json={"role": "student", "class_id": cid},
        headers=H(b["teacher"]),
    )
    assert r.status_code == 404


def test_student_only_sees_own_classes(client, world):
    a = world["a"]
    other = client.post(
        "/api/v1/classes", json={"name": "S6 Physics"}, headers=H(a["teacher"])
    ).json()
    ids = [c["id"] for c in client.get("/api/v1/classes", headers=H(a["s1"])).json()]
    assert ids == [a["class"]["id"]]
    assert (
        client.get(
            f"/api/v1/classes/{other['id']}/materials", headers=H(a["s1"])
        ).status_code
        == 404
    )


# ── Materials and cited answers ──────────────────────────────────────────────


def test_upload_pdf_and_get_page_cited_answer(client, world):
    a = world["a"]
    cid = a["class"]["id"]
    mat = upload(client, a["teacher"], cid).json()
    assert mat["status"] == "ready" and mat["pages"] == 8
    r = client.post(
        f"/api/v1/classes/{cid}/tutor/ask",
        json={"question": "What is the formula for the axis of symmetry?"},
        headers=H(a["s1"]),
    )
    assert r.status_code == 200, r.text
    turn = r.json()["turn"]
    assert turn["grounded"] and turn["kind"] == "answer"
    assert turn["citations"][0]["page"] == 3
    assert turn["citations"][0]["material_title"] == "quadratics"
    page = client.get(
        f"/api/v1/materials/{mat['id']}/pages/3", headers=H(a["s1"])
    ).json()
    assert turn["citations"][0]["passage_id"] in {p["id"] for p in page["passages"]}


def test_question_outside_materials_is_not_answered(client, world):
    a = world["a"]
    cid = a["class"]["id"]
    upload(client, a["teacher"], cid)
    turn = client.post(
        f"/api/v1/classes/{cid}/tutor/ask",
        json={"question": "Who was the first president of Rwanda?"},
        headers=H(a["s1"]),
    ).json()["turn"]
    assert (
        turn["grounded"] is False
        and turn["citations"] == []
        and turn["kind"] == "not_covered"
    )


def test_docx_and_pptx_and_txt_uploads(client, world):
    a = world["a"]
    cid = a["class"]["id"]
    assert upload(client, a["teacher"], cid, "business.docx").json()["pages"] == 5
    txt = upload(
        client,
        a["teacher"],
        cid,
        "notes.txt",
        b"Photosynthesis makes glucose from light, water and carbon dioxide in the leaves.",
    ).json()
    assert txt["status"] == "ready"


def test_bad_files_fail_clearly(client, world):
    a = world["a"]
    cid = a["class"]["id"]
    r = upload(client, a["teacher"], cid, "scan.pdf", b"%PDF-1.4 not really a pdf")
    assert r.status_code == 200 and r.json()["status"] == "failed" and r.json()["error"]
    assert upload(client, a["teacher"], cid, "virus.exe", b"MZ").status_code == 400


def test_delete_removes_passages_and_file(client, world, db):
    a = world["a"]
    mat = upload(client, a["teacher"], a["class"]["id"]).json()
    path = db.get(Material, mat["id"]).path
    assert path.startswith("db:") and db.get(MaterialFile, mat["id"]) is not None
    assert db.query(Passage).filter(Passage.material_id == mat["id"]).count() > 0
    assert (
        client.delete(f"/api/v1/materials/{mat['id']}", headers=H(a["s1"])).status_code
        == 403
    )
    assert (
        client.delete(
            f"/api/v1/materials/{mat['id']}", headers=H(a["teacher"])
        ).status_code
        == 200
    )
    db.expire_all()
    assert db.query(Passage).filter(Passage.material_id == mat["id"]).count() == 0
    assert db.get(Material, mat["id"]) is None
    assert db.get(MaterialFile, mat["id"]) is None


def test_model_answer_with_invented_citation_is_rejected(client, world, monkeypatch):
    from ai.tutor import llm

    a = world["a"]
    cid = a["class"]["id"]
    upload(client, a["teacher"], cid)
    monkeypatch.setattr(llm, "configured", lambda: True)

    async def fake(system, user, timeout=45.0):
        return llm.LLMResult(
            '{"grounded": true, "title": "x", "steps": [{"say": "hi", "board": []}], "cite": ["made-up-id"]}',
            10,
            5,
        )

    monkeypatch.setattr(llm, "chat_json", fake)
    turn = client.post(
        f"/api/v1/classes/{cid}/tutor/ask",
        json={"question": "What does the discriminant tell us?"},
        headers=H(a["s1"]),
    ).json()["turn"]
    assert turn["source"] == "extractive" and turn["citations"][0]["page"] == 7


def test_model_answer_gets_pages_from_the_server(client, world, monkeypatch):
    from ai.tutor import llm

    a = world["a"]
    cid = a["class"]["id"]
    upload(client, a["teacher"], cid)
    monkeypatch.setattr(llm, "configured", lambda: True)

    async def fake(system, user, timeout=45.0):
        pid = user.split("[", 1)[1].split("]", 1)[0]  # first passage id in the prompt
        return llm.LLMResult(
            '{"grounded": true, "title": "Discriminant", "steps": [{"say": "It counts roots.", "board": [{"op": "write", "text": "b^2 - 4ac"}, {"op": "cite", "passage_id": "%s"}]}], "cite": ["%s"]}'
            % (pid, pid),
            100,
            40,
        )

    monkeypatch.setattr(llm, "chat_json", fake)
    turn = client.post(
        f"/api/v1/classes/{cid}/tutor/ask",
        json={"question": "What does the discriminant tell us?"},
        headers=H(a["s1"]),
    ).json()["turn"]
    assert turn["source"] == "model" and turn["citations"][0]["page"] == 7
    dash = client.get(
        f"/api/v1/classes/{cid}/dashboard", headers=H(a["teacher"])
    ).json()
    assert dash["model_tokens_7d"] == 140


# ── Board lessons from answer keys ───────────────────────────────────────────


def test_worked_example_teaches_every_step_in_order(client, world):
    a = world["a"]
    cid = a["class"]["id"]
    steps = [
        "a = 1, b = -4, c = 3",
        "x = -b / (2a) = 4 / 2 = 2",
        "f(2) = 4 - 8 + 3 = -1",
    ]
    key = client.post(
        f"/api/v1/classes/{cid}/answer-keys",
        json={
            "topic": "Vertex",
            "problem": "Find the vertex of y = x^2 - 4x + 3",
            "steps": steps,
            "final_answer": "(2, -1)",
        },
        headers=H(a["teacher"]),
    ).json()
    assert (
        client.post(
            f"/api/v1/classes/{cid}/answer-keys",
            json={"topic": "x", "problem": "y", "steps": ["z"], "final_answer": "w"},
            headers=H(a["s1"]),
        ).status_code
        == 403
    )
    turn = client.post(
        f"/api/v1/classes/{cid}/tutor/examples/{key['id']}", headers=H(a["s1"])
    ).json()["turn"]
    board_steps = [
        op["text"] for st in turn["steps"] for op in st["board"] if op["op"] == "step"
    ]
    assert board_steps == steps
    assert any(
        op["op"] == "box" and op["text"] == "(2, -1)"
        for st in turn["steps"]
        for op in st["board"]
    )
    assert turn["suggested_tool"]["tool"] == "graph"


# ── Practice, mastery, dashboard, consent ────────────────────────────────────


def test_practice_flow_updates_mastery_and_dashboard(client, world):
    a = world["a"]
    cid = a["class"]["id"]
    upload(client, a["teacher"], cid, "business.docx")
    made = client.post(
        f"/api/v1/classes/{cid}/questions/generate", headers=H(a["teacher"])
    ).json()
    assert made["created"] >= 5
    assert (
        client.get(f"/api/v1/classes/{cid}/practice/today", headers=H(a["s1"])).json()
        == []
    )  # drafts hidden
    q = made["questions"][0]
    client.patch(
        f"/api/v1/questions/{q['id']}",
        json={"status": "approved"},
        headers=H(a["teacher"]),
    )
    today = client.get(
        f"/api/v1/classes/{cid}/practice/today", headers=H(a["s1"])
    ).json()
    assert [t["id"] for t in today] == [q["id"]] and "answer_index" not in today[0]
    before = client.get(f"/api/v1/classes/{cid}/mastery", headers=H(a["s1"])).json()
    assert before[0]["state"] == "not started"
    res = client.post(
        f"/api/v1/questions/{q['id']}/answer",
        json={"chosen_index": q["answer_index"]},
        headers=H(a["s1"]),
    ).json()
    assert res["correct"] is True
    after = client.get(f"/api/v1/classes/{cid}/mastery", headers=H(a["s1"])).json()
    assert after[0]["state"] == "mastered" and after[0]["level"] == 1.0
    # answered correctly -> not due again today
    assert (
        client.get(f"/api/v1/classes/{cid}/practice/today", headers=H(a["s1"])).json()
        == []
    )
    client.post(
        f"/api/v1/classes/{cid}/tutor/ask",
        json={"question": "What is the margin of safety?"},
        headers=H(a["s1"]),
    )
    dash = client.get(
        f"/api/v1/classes/{cid}/dashboard", headers=H(a["teacher"])
    ).json()
    assert dash["students"] == 2 and dash["active_students_7d"] == 1
    assert dash["questions_asked_7d"] == 1 and dash["practice_answers_7d"] == 1
    assert dash["recent_questions"][0]["student"] == "Aline"


def test_wrong_answer_stays_due_and_shows_needs_work(client, world):
    a = world["a"]
    cid = a["class"]["id"]
    q = client.post(
        f"/api/v1/classes/{cid}/questions",
        json={
            "topic": "Roots",
            "prompt": "Roots of x^2-9?",
            "choices": ["3 and -3", "9"],
            "answer_index": 0,
        },
        headers=H(a["teacher"]),
    ).json()
    client.post(
        f"/api/v1/questions/{q['id']}/answer",
        json={"chosen_index": 1},
        headers=H(a["s1"]),
    )
    m = client.get(f"/api/v1/classes/{cid}/mastery", headers=H(a["s1"])).json()
    assert m[0]["state"] == "needs work"
    teacher_view = client.get(
        f"/api/v1/classes/{cid}/dashboard", headers=H(a["teacher"])
    ).json()
    assert teacher_view["weak_topics"][0]["topic"] == "Roots"


def test_student_waiting_for_consent_is_blocked_until_recorded(client, world, db):
    a = world["a"]
    cid = a["class"]["id"]
    upload(client, a["teacher"], cid)
    r = client.post(
        f"/api/v1/classes/{cid}/tutor/ask",
        json={"question": "What is vertex form?"},
        headers=H(a["s2"]),
    )
    assert r.status_code == 403
    roster = client.get(f"/api/v1/classes/{cid}/roster", headers=H(a["teacher"])).json()
    eric = next(s for s in roster if s["name"] == "Eric")
    assert eric["needs_consent"] and not eric["consent_recorded"]
    rec = client.post(
        "/api/v1/consents",
        json={
            "student_id": eric["id"],
            "parent_name": "Parent",
            "parent_contact": "+250 7xx",
            "method": "paper form",
        },
        headers=H(a["teacher"]),
    )
    assert rec.status_code == 200
    assert (
        client.post(
            f"/api/v1/classes/{cid}/tutor/ask",
            json={"question": "What is vertex form?"},
            headers=H(a["s2"]),
        ).status_code
        == 200
    )


def test_flagging_an_answer_reaches_the_teacher(client, world):
    a = world["a"]
    cid = a["class"]["id"]
    upload(client, a["teacher"], cid)
    ev = client.post(
        f"/api/v1/classes/{cid}/tutor/ask",
        json={"question": "What is the zero product rule?"},
        headers=H(a["s1"]),
    ).json()["event_id"]
    assert (
        client.post(
            f"/api/v1/tutor/events/{ev}/flag",
            json={"note": "wrong page"},
            headers=H(world["b"]["teacher"]),
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/v1/tutor/events/{ev}/flag",
            json={"note": "wrong page"},
            headers=H(a["s1"]),
        ).status_code
        == 200
    )
    dash = client.get(
        f"/api/v1/classes/{cid}/dashboard", headers=H(a["teacher"])
    ).json()
    assert dash["flagged"][0]["note"] == "wrong page"


def test_material_file_is_never_served_as_html(client, world):
    a = world["a"]
    r = client.post(
        f"/api/v1/classes/{a['class']['id']}/materials",
        files={
            "file": (
                "notes.txt",
                b"<script>alert(1)</script> Profit is revenue minus cost for the firm.",
                "text/html",
            )
        },
        headers=H(a["teacher"]),
    ).json()
    f = client.get(f"/api/v1/materials/{r['id']}/file", headers=H(a["s1"]))
    assert f.status_code == 200
    assert f.headers["content-type"].startswith("text/plain")
    assert f.headers["x-content-type-options"] == "nosniff"
    assert "attachment" in f.headers["content-disposition"]


def test_material_file_comes_back_byte_for_byte(client, world):
    a = world["a"]
    raw = (SAMPLE / "quadratics.pdf").read_bytes()
    mat = upload(client, a["teacher"], a["class"]["id"]).json()
    f = client.get(f"/api/v1/materials/{mat['id']}/file", headers=H(a["s1"]))
    assert f.status_code == 200 and f.content == raw
    assert f.headers["content-type"] == "application/pdf"
    assert f.headers["content-disposition"].startswith("inline")


def school_signup(client, email, school="Hillside Academy", kind="secondary"):
    return client.post(
        "/auths/signup-school",
        json={
            "email": email,
            "name": "Grace",
            "password": PW,
            "school_name": school,
            "school_kind": kind,
        },
    )


def test_school_signup_is_off_unless_enabled(client, monkeypatch):
    monkeypatch.delenv("ELIMORA_SELF_SERVE", raising=False)
    assert school_signup(client, "grace@example.com").status_code == 403
    assert client.get("/api/v1/elimora/config").json()["self_serve"] is False


def test_school_signup_makes_an_admin_who_teaches(client, monkeypatch):
    monkeypatch.setenv("ELIMORA_SELF_SERVE", "on")
    assert client.get("/api/v1/elimora/config").json()["self_serve"] is True
    r = school_signup(client, "grace@example.com")
    assert r.status_code == 200, r.text
    tok = r.json()["token"]
    me = client.get("/api/v1/me", headers=H(tok)).json()
    assert me["role"] == "school_admin" and me["school"]["name"] == "Hillside Academy"
    cls = client.post(
        "/api/v1/classes",
        json={"name": "S6 Physics", "subject": "Physics", "level": "S6"},
        headers=H(tok),
    ).json()
    mat = upload(client, tok, cls["id"])
    assert mat.status_code == 200 and mat.json()["status"] == "ready"
    ask = client.post(
        f"/api/v1/classes/{cls['id']}/tutor/ask",
        json={"question": "What does the discriminant tell us?"},
        headers=H(tok),
    )
    assert ask.status_code == 200 and ask.json()["turn"]["grounded"]
    inv = client.post(
        "/api/v1/invites",
        json={"role": "student", "class_id": cls["id"]},
        headers=H(tok),
    )
    assert inv.status_code == 200
    # same email cannot sign up twice, and a blank school name is refused
    assert school_signup(client, "grace@example.com").status_code == 400
    assert school_signup(client, "other@example.com", school="  ").status_code == 400


def test_school_signup_cannot_reach_other_schools(client, world, monkeypatch):
    monkeypatch.setenv("ELIMORA_SELF_SERVE", "on")
    tok = school_signup(client, "grace@example.com").json()["token"]
    a = world["a"]
    assert client.get(
        f"/api/v1/classes/{a['class']['id']}", headers=H(tok)
    ).status_code in (403, 404)
    assert all(
        c["id"] != a["class"]["id"]
        for c in client.get("/api/v1/classes", headers=H(tok)).json()
    )
