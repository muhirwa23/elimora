"""Check a live Elimora demo (for example the Vercel one) end to end, as a student
and a teacher, using the demo accounts that /api/v1/demo-info lists.

Usage: python scripts/elimora/check_live_demo.py https://your-demo.vercel.app
"""

import json
import sys
import time
import urllib.error
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8080").rstrip("/")
fails = []


def call(method, path, token=None, body=None):
    headers = {"User-Agent": "elimora-demo-check"}
    data = None
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            ctype = r.headers.get("content-type", "")
            out = json.loads(raw) if "json" in ctype else raw
    except urllib.error.HTTPError as e:
        raise SystemExit(f"FAIL {method} {path} -> {e.code}: {e.read()[:300]!r}")
    return out, (time.perf_counter() - t0) * 1000


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + (f"  ({detail})" if detail else ""))
    if not ok:
        fails.append(name)


page, ms = call("GET", "/elimora/")
check("web client loads", b"Elimora" in page, f"{ms:.0f} ms")
for asset in ["app.js", "board.js", "styles.css"]:
    _, ms = call("GET", f"/elimora/{asset}")
    check(f"{asset} loads", True, f"{ms:.0f} ms")
info, _ = call("GET", "/api/v1/demo-info")
pw = info["password"]
tok = {a["role"]: call("POST", "/auths/signin", body={"email": a["email"], "password": pw})[0]["token"] for a in info["accounts"]}
check("demo teacher and student sign in", set(tok) == {"teacher", "student"})

classes, _ = call("GET", "/api/v1/classes", tok["student"])
by = {c["subject"]: c for c in classes}
check("student is in Maths and Entrepreneurship", {"Mathematics", "Entrepreneurship"} <= set(by))
maths, biz = by["Mathematics"]["id"], by["Entrepreneurship"]["id"]

r, ms = call("POST", f"/api/v1/classes/{maths}/tutor/ask", tok["student"], {"question": "What does the discriminant tell us?"})
t = r["turn"]
cites = ", ".join(f"{c['material_title']} p.{c['page']}" for c in t["citations"])
check("cited answer from the notes", t["grounded"] and bool(t["citations"]), f"{cites}; {ms:.0f} ms")
r, _ = call("POST", f"/api/v1/classes/{maths}/tutor/ask", tok["student"], {"question": "Who won the 2022 World Cup?"})
check("off-topic question is refused", not r["turn"]["grounded"] and not r["turn"]["citations"])

keys, _ = call("GET", f"/api/v1/classes/{maths}/answer-keys", tok["student"])
r, ms = call("POST", f"/api/v1/classes/{maths}/tutor/examples/{keys[0]['id']}", tok["student"])
tool = (r["turn"].get("suggested_tool") or {}).get("tool")
check("board teaches the worked example", len(r["turn"]["steps"]) >= 3, f"{len(r['turn']['steps'])} steps, tool={tool}")

today, _ = call("GET", f"/api/v1/classes/{biz}/practice/today", tok["student"])
right = 0
for q in today:
    res, _ = call("POST", f"/api/v1/questions/{q['id']}/answer", tok["student"], {"chosen_index": 0})
    right += bool(res["correct"])
check("student takes the quiz", len(today) > 0, f"{right} of {len(today)} right choosing the first answer")
mastery, _ = call("GET", f"/api/v1/classes/{biz}/mastery", tok["student"])
check("mastery map", len(mastery) > 0, "; ".join(f"{m['topic']}={m['state']}" for m in mastery[:3]))
dash, _ = call("GET", f"/api/v1/classes/{biz}/dashboard", tok["teacher"])
check("teacher dashboard", dash["students"] >= 1, f"practice answers this week: {dash['practice_answers_7d']}")

print("\nALL PASSED" if not fails else f"\n{len(fails)} FAILED: {fails}")
sys.exit(1 if fails else 0)
