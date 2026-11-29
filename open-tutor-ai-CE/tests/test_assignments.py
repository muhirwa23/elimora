"""Tests for FairExam proctored assignments, telemetry, and forensic scoring."""


def _signup_user(client, email: str, name: str):
    r = client.post(
        "/auths/signup",
        json={"email": email, "name": name, "password": "Password123!"},
    )
    assert r.status_code == 200
    return r.json()["token"]


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_assignments_require_auth(client):
    r = client.get("/api/v1/assignments/list")
    assert r.status_code in (401, 403)


def test_list_assignments_seeds_default_rwanda_tracks(client):
    token = _signup_user(client, "teacher@elimora.rw", "Aline Mukamana")
    r = client.get("/api/v1/assignments/list", headers=_auth(token))
    assert r.status_code == 200
    items = r.json()
    assert len(items) >= 3
    titles = [a["title"] for a in items]
    assert any("REB" in t or "RTB" in t or "University" in t for t in titles)


def test_create_start_and_honest_viva_submission_earns_verified_clean(client):
    teacher_token = _signup_user(client, "inst@elimora.rw", "Jean Habimana")
    student_token = _signup_user(client, "student@elimora.rw", "Eric Ndayisaba")

    # 1. Teacher creates a proctored assignment
    create_res = client.post(
        "/api/v1/assignments/create",
        headers=_auth(teacher_token),
        json={
            "title": "Kigali Branch SQL Audit",
            "description": "Write a query to inspect mobile money settlements.",
            "course": "Data Analytics · Rwanda",
            "subject": "SQL",
            "track": "workforce",
            "points": 100,
            "duration_minutes": 20,
            "require_fullscreen": True,
            "block_clipboard": True,
            "max_tab_switches": 3,
            "viva_duration_seconds": 60,
        },
    )
    assert create_res.status_code == 200
    assignment_id = create_res.json()["id"]

    # 2. Student starts proctored exam session
    start_res = client.post(
        f"/api/v1/assignments/{assignment_id}/start",
        headers=_auth(student_token),
    )
    assert start_res.status_code == 200
    sub_id = start_res.json()["id"]
    assert start_res.json()["status"] == "in_progress"
    assert start_res.json()["trust_score"] == 100

    # 3. Student submits authentic written answer with natural keystroke forensics
    answer = (
        "SELECT transaction_id, branch_name, amount_rwf FROM settlements "
        "WHERE amount_rwf >= 500000 ORDER BY amount_rwf DESC LIMIT 5; "
        "This isolates high-value Kigali branch transfers for end-of-day audit."
    )
    submit_res = client.post(
        f"/api/v1/assignments/submissions/{sub_id}/submit",
        headers=_auth(student_token),
        json={
            "answer_text": answer,
            "total_keystrokes": int(len(answer) * 1.25),
            "backspace_count": 18,
            "synthetic_input_detected": False,
            "time_spent_seconds": 420,
        },
    )
    assert submit_res.status_code == 200
    sub_data = submit_res.json()
    assert sub_data["status"] == "viva_pending"
    assert "Viva Verification" in sub_data["viva_question"]

    # 4. Student completes 60s Viva defense in their own words
    viva_res = client.post(
        f"/api/v1/assignments/submissions/{sub_id}/viva",
        headers=_auth(student_token),
        json={
            "viva_answer": (
                "I used ORDER BY amount_rwf DESC with LIMIT 5 so the highest RWF settlements "
                "appear first, and if the threshold doubled we would filter >= 1000000."
            )
        },
    )
    assert viva_res.status_code == 200
    final_data = viva_res.json()
    assert final_data["status"] == "submitted"
    assert final_data["trust_score"] >= 90
    assert final_data["integrity_badge"] == "verified_clean"


def test_cheating_telemetry_flags_and_locks_submission(client):
    teacher_token = _signup_user(client, "t2@elimora.rw", "Grace Uwimana")
    cheater_token = _signup_user(client, "c2@elimora.rw", "Patrick K")
    other_student = _signup_user(client, "o2@elimora.rw", "Other Student")

    create_res = client.post(
        "/api/v1/assignments/create",
        headers=_auth(teacher_token),
        json={
            "title": "Strict Proctored Assessment",
            "max_tab_switches": 2,
        },
    )
    assignment_id = create_res.json()["id"]

    start_res = client.post(
        f"/api/v1/assignments/{assignment_id}/start",
        headers=_auth(cheater_token),
    )
    sub_id = start_res.json()["id"]

    # Other student cannot log events on someone else's exam
    forbidden = client.post(
        f"/api/v1/assignments/submissions/{sub_id}/event",
        headers=_auth(other_student),
        json={"event_type": "tab_switch", "away_ms": 5000},
    )
    assert forbidden.status_code == 403

    # Log 3 tab switches (exceeds max_tab_switches=2) + paste attempt
    client.post(
        f"/api/v1/assignments/submissions/{sub_id}/event",
        headers=_auth(cheater_token),
        json={"event_type": "paste_attempt", "detail": "Blocked Ctrl+V"},
    )
    for _ in range(3):
        ev_res = client.post(
            f"/api/v1/assignments/submissions/{sub_id}/event",
            headers=_auth(cheater_token),
            json={"event_type": "tab_switch", "away_ms": 12000},
        )

    assert ev_res.status_code == 200
    locked = ev_res.json()
    assert locked["status"] == "locked_violation"
    assert locked["tab_switches"] == 3
    assert locked["paste_attempts"] == 1
    assert locked["trust_score"] <= 35
    assert locked["integrity_badge"] == "protocol_violated"

    # Teacher can inspect all submissions and grade
    all_res = client.get(
        "/api/v1/assignments/submissions/all",
        headers=_auth(teacher_token),
    )
    assert all_res.status_code == 200
    assert any(s["id"] == sub_id for s in all_res.json())

    grade_res = client.patch(
        f"/api/v1/assignments/submissions/{sub_id}/grade",
        headers=_auth(teacher_token),
        json={
            "score": 0,
            "teacher_feedback": "Locked due to excessive tab switching.",
        },
    )
    assert grade_res.status_code == 200
    assert grade_res.json()["score"] == 0
