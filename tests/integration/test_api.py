import json
from datetime import timedelta

from app import db as dbmod
from tests.conftest import TOKEN

SUM_TO = "def sum_to(n):\n    total = 0\n    for i in range(1, n + 1):\n        total += i\n    return total\n"


def solve_basics(client):
    """Pass py.basics' first three lesson exercises fresh & unaided → proficient."""
    r1 = client.post("/api/learning/attempts", json={"exercise_id": "py.basics.e1", "answer": "12", "duration_ms": 5000})
    r2 = client.post("/api/learning/attempts", json={"exercise_id": "py.basics.e2", "answer": "1", "duration_ms": 4000})
    r3 = client.post("/api/learning/attempts", json={"exercise_id": "py.basics.e4", "answer": "34\n7", "duration_ms": 9000})
    return r1.json(), r2.json(), r3.json()


def test_health_and_security(client):
    h = client.get("/api/health", headers={"X-MentorOS-Token": ""}).json()
    assert h["api_version"] == "1" and h["llm"]["mode"] == "fixture" and h["db_ok"]
    assert client.get("/api/skills", headers={"X-MentorOS-Token": "wrong"}).status_code == 401
    assert client.get("/api/skills", headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.get("/api/skills", headers={"Host": "evil.example"}).status_code == 403
    r = client.get("/api/nope")
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"


def test_skill_tree_locks(client):
    skills = {s["id"]: s for s in client.get("/api/skills").json()}
    assert skills["py.basics"]["state"] == "unlocked"
    assert skills["py.loops"]["state"] == "locked"
    r = client.get("/api/skills/py.loops/lesson")
    assert r.status_code == 403 and r.json()["error"]["code"] == "skill_locked"


def test_lesson_hides_answers(client):
    les = client.get("/api/skills/py.basics/lesson").json()
    blob = json.dumps(les)
    assert "expected_output" not in blob and "solution" not in blob and "answer_index" not in blob
    assert all(not e["id"].endswith(("r1", "r2")) for e in les["exercises"])


def test_attempt_xp_idempotent_and_unlock(client):
    a, b, c = solve_basics(client)
    assert a["correct"] and a["xp_awarded"][0]["amount"] == 25
    assert c["skill"]["state"] == "proficient"
    assert c["skill"]["mastery"]["fresh_unaided_passes"] == 3
    again = client.post("/api/learning/attempts", json={"exercise_id": "py.basics.e1", "answer": "12", "duration_ms": 1})
    assert again.json()["correct"] and again.json()["xp_awarded"] == []  # no farming
    skills = {s["id"]: s for s in client.get("/api/skills").json()}
    assert skills["py.conditionals"]["state"] == "unlocked"
    assert skills["py.strings"]["state"] == "unlocked"
    assert skills["py.loops"]["state"] == "locked"
    p = client.get("/api/progress").json()
    assert p["xp_total"] == 25 + 25 + 75 and p["level"] == 2


def test_hints_halve_xp_and_block_mastery(client):
    h = client.post("/api/learning/exercises/py.basics.e3/hint").json()
    assert h["hint_index"] == 1 and not h["exhausted"]
    r = client.post("/api/learning/attempts", json={
        "exercise_id": "py.basics.e3", "duration_ms": 1000,
        "answer": "def to_minutes(seconds):\n    return str(seconds // 60) + 'm ' + str(seconds % 60) + 's'"}).json()
    assert r["correct"] and r["aid_level"] == 1
    assert r["xp_awarded"][0]["amount"] == 75 // 2
    assert r["skill"]["mastery"]["fresh_unaided_passes"] == 0


def test_self_correction_bonus_and_no_mastery(client):
    bad = client.post("/api/learning/attempts", json={"exercise_id": "py.basics.e1", "answer": "7", "duration_ms": 10}).json()
    assert not bad["correct"] and bad["diagnosis"]["category"] == "logic"
    good = client.post("/api/learning/attempts", json={"exercise_id": "py.basics.e1", "answer": "12", "duration_ms": 10}).json()
    keys = {e["event_key"] for e in good["xp_awarded"]}
    assert keys == {"solve:py.basics.e1", "selfcorrect:py.basics.e1"}
    assert good["skill"]["mastery"]["fresh_unaided_passes"] == 0  # not a fresh first attempt


def test_repeated_error_and_memory(client):
    for ans in ["def to_minutes(s)\n  x", "def to_minutes(s)\n  y", "def to_minutes(s)\n  z"]:
        r = client.post("/api/learning/attempts", json={"exercise_id": "py.basics.e3", "answer": ans, "duration_ms": 1}).json()
    assert r["diagnosis"]["category"] == "repeated"
    mem = client.get("/api/memory").json()
    assert any(m["kind"] == "misconception" for m in mem)
    br = {e["category"]: e["count"] for e in client.get("/api/progress").json()["error_breakdown"]}
    assert sum(br.values()) == 3


def test_review_flow_with_time_travel(client):
    solve_basics(client)
    assert client.get("/api/reviews/due").json() == []
    up = client.get("/api/reviews/upcoming").json()
    assert len(up) == 1 and up[0]["interval_days"] == 1
    rid = up[0]["id"]
    early = client.post("/api/reviews/complete", json={"review_id": rid, "answer": "x", "duration_ms": 1})
    assert early.status_code == 409 and early.json()["error"]["code"] == "not_due"
    dbmod.set_clock(dbmod.utcnow() + timedelta(days=1, minutes=1))
    due = client.get("/api/reviews/due").json()
    assert len(due) == 1
    item = due[0]
    assert item["exercise"]["id"] == "py.basics.r1"
    res = client.post("/api/reviews/complete", json={"review_id": rid, "answer": "2 9", "duration_ms": 3000}).json()
    assert res["correct"] and res["xp_awarded"][0]["amount"] == 100
    assert res["next_interval_days"] == 3
    assert res["skill"]["state"] == "mastered"
    again = client.post("/api/reviews/complete", json={"review_id": rid, "answer": "2 9", "duration_ms": 1})
    assert again.status_code == 409


def test_review_exercise_not_attemptable_directly(client):
    r = client.post("/api/learning/attempts", json={"exercise_id": "py.basics.r1", "answer": "2 9", "duration_ms": 1})
    assert r.status_code == 409


def test_feedback_model_and_fallback(make_client):
    client, app = make_client()
    a = client.post("/api/learning/attempts", json={"exercise_id": "py.basics.e1", "answer": "7", "duration_ms": 1}).json()
    fb = client.post(f"/api/learning/attempts/{a['attempt_id']}/feedback").json()
    assert fb["source"] == "model" and fb["summary"]

    class Broken:
        mode, model = "fixture", "broken"

        async def status(self):
            return {"reachable": True, "model_installed": True, "loaded": True}

        async def stream_chat(self, *a, **k):
            yield type("C", (), {"kind": "content", "text": "not json at all"})()

    app.state.learning.llm = Broken()
    fb2 = client.post(f"/api/learning/attempts/{a['attempt_id']}/feedback").json()
    assert fb2["source"] == "fallback" and "Not yet" in fb2["summary"]


def test_practice_generated_is_verified_and_no_xp(client):
    ex = client.post("/api/learning/practice/py.basics").json()
    assert ex["source"] == "generated" and ex["xp_value"] == 0 and ex["kind"] == "predict_output"
    # fixture practice code is "total=0; for i in range(4): total+=i; print(total)" → 6
    r = client.post("/api/learning/attempts", json={"exercise_id": ex["id"], "answer": "6", "duration_ms": 1}).json()
    assert r["correct"] and r["xp_awarded"] == []


def test_chat_stream_and_persistence(client):
    with client.stream("POST", "/api/chat/stream", json={"message": "What is a loop?", "role": "teacher",
                                                         "use_documents": False}) as r:
        body = "".join(r.iter_text())
    events = [blk.split("\n")[0][7:] for blk in body.strip().split("\n\n")]
    assert events[0] == "meta" and "token" in events and events[-1] == "done"
    sid = json.loads(body.split("\n\n")[0].split("data: ", 1)[1])["session_id"]
    msgs = client.get(f"/api/chat/sessions/{sid}/messages").json()
    assert [m["role"] for m in msgs] == ["user", "assistant"]
    assert "[fixture teacher]" in msgs[1]["content"]


def test_chat_oom_error_event(client):
    with client.stream("POST", "/api/chat/stream", json={"message": "__OOM__", "role": "teacher",
                                                         "use_documents": False}) as r:
        body = "".join(r.iter_text())
    assert "event: error" in body and "model_oom" in body


def test_documents_rag_quiz_delete(client):
    text = ("Photosynthesis is the process plants use to turn light into chemical energy. " * 3 + "\n\n" +
            "Chlorophyll is the green pigment that absorbs light in the chloroplast. " * 4)
    d = client.post("/api/documents/import", files={"file": ("biology notes.txt", text.encode(), "text/plain")}).json()
    assert d["chunks"] >= 1 and d["title"] == "biology notes"
    dup = client.post("/api/documents/import", files={"file": ("copy.txt", text.encode(), "text/plain")}).json()
    assert dup["id"] == d["id"]
    hits = client.get("/api/documents/search", params={"q": "what does chlorophyll absorb"}).json()
    assert hits and hits[0]["page"] == 1 and "chlorophyll" in hits[0]["snippet"].lower()
    with client.stream("POST", "/api/chat/stream", json={"message": "Explain chlorophyll", "role": "teacher",
                                                         "use_documents": True}) as r:
        body = "".join(r.iter_text())
    meta = json.loads(body.split("\n\n")[0].split("data: ", 1)[1])
    assert meta["citations"] and meta["citations"][0]["document_id"] == d["id"]
    qz = client.post(f"/api/documents/{d['id']}/quiz", json={"n": 1}).json()
    assert qz[0]["label"].startswith("AI-generated") and qz[0]["evidence"].lower() in text.lower()
    ans = client.post("/api/learning/attempts", json={"exercise_id": qz[0]["exercise_id"], "answer": "0",
                                                      "duration_ms": 1}).json()
    assert ans["correct"] and ans["xp_awarded"] == []
    assert client.delete(f"/api/documents/{d['id']}").json() == {"deleted": True}
    assert client.get("/api/documents/search", params={"q": "chlorophyll"}).json() == []
    bad = client.post("/api/documents/import", files={"file": ("x.exe", b"MZ", "application/octet-stream")})
    assert bad.status_code == 415


def test_pdf_import(client):
    from pypdf import PdfWriter
    import io
    w = PdfWriter()
    w.add_blank_page(width=200, height=200)
    buf = io.BytesIO()
    w.write(buf)
    d = client.post("/api/documents/import", files={"file": ("scan.pdf", buf.getvalue(), "application/pdf")}).json()
    assert d["pages"] == 1 and d["chunks"] == 0 and "OCR" in d["warning"]


def test_tools_run(client):
    r = client.post("/api/tools/run", json={"tool": "minipy", "code": "x = 2\nprint(x * 3)", "trace": True}).json()
    assert r["ok"] and r["output"] == "6\n" and len(r["trace"]) == 2
    n = client.post("/api/tools/run", json={"tool": "python_native", "code": "print(1)"})
    assert n.status_code == 403 and n.json()["error"]["code"] == "runner_disabled"


def test_settings_memory(client):
    s = client.put("/api/settings", json={"explanation_style": "socratic", "num_ctx": 8192}).json()
    assert s["explanation_style"] == "socratic" and s["num_ctx"] == 8192
    assert client.put("/api/settings", json={"num_ctx": 100}).status_code == 422
    m = client.post("/api/memory", json={"kind": "preference", "content": "Likes cricket analogies"}).json()
    assert client.delete(f"/api/memory/{m['id']}").json() == {"deleted": True}


def test_restart_persistence(make_client, tmp_path):
    c1, app1 = make_client(data_dir=tmp_path / "persist")
    solve_basics(c1)
    xp1 = c1.get("/api/progress").json()["xp_total"]
    app1.state.db.close()
    c2, _ = make_client(data_dir=tmp_path / "persist")
    p = c2.get("/api/progress").json()
    assert p["xp_total"] == xp1 > 0
    assert {s["id"]: s for s in p["skills"]}["py.basics"]["state"] == "proficient"


def test_backup_restore_export_delete(client):
    solve_basics(client)
    b = client.post("/api/data/backup").json()
    assert b["bytes"] > 0
    assert client.request("DELETE", "/api/data", json={"confirm": "nope"}).status_code == 422
    assert client.request("DELETE", "/api/data", json={"confirm": "DELETE"}).json() == {"deleted": True}
    assert client.get("/api/progress").json()["xp_total"] == 0
    assert client.post("/api/data/restore", json={"name": b["name"]}).json() == {"restored": True}
    assert client.get("/api/progress").json()["xp_total"] == 125
    assert client.post("/api/data/restore", json={"name": "../../etc/passwd"}).status_code == 404
    exp = client.get("/api/data/export")
    assert exp.status_code == 200 and "xp_ledger" in exp.json()


def test_ui_serving_injects_token(make_client, tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html><head><title>x</title></head><body></body></html>")
    from app.config import Config
    from app.main import create_app
    from fastapi.testclient import TestClient
    cfg = Config(data_dir=tmp_path / "d2", llm_mode="fixture", ui_dist=dist)
    app = create_app(cfg)
    c = TestClient(app)
    html = c.get("/").text
    assert f'content="{TOKEN}"' in html and "Content-Security-Policy" in c.get("/").headers
    assert c.get("/../../etc/passwd").status_code in (200, 404)
    assert "root:" not in c.get("/../../etc/passwd").text
    app.state.db.close()


def test_automatic_hourly_backup(make_client, tmp_path):
    import os
    import time as _t
    c, app = make_client(data_dir=tmp_path / "ab")
    solve_basics(c)
    first = app.state.auto_backup()
    assert first is not None and first.name.startswith("auto-")
    assert app.state.auto_backup() is None  # not again within the hour
    old = _t.time() - 7200
    os.utime(first, (old, old))
    _t.sleep(1.1)
    second = app.state.auto_backup()
    assert second is not None and second != first
    names = [b["name"] for b in c.get("/api/data/backups").json()]
    assert second.name in names and first.name in names
    c.request("DELETE", "/api/data", json={"confirm": "DELETE"})
    assert c.post("/api/data/restore", json={"name": second.name}).json() == {"restored": True}
    assert c.get("/api/progress").json()["xp_total"] == 125


def test_test_clock_only_when_enabled(make_client, tmp_path, monkeypatch):
    c, _ = make_client(data_dir=tmp_path / "noclock")
    assert c.post("/api/test/clock", json={"advance_days": 1}).status_code in (404, 405)
    monkeypatch.setenv("MENTOROS_TEST_CLOCK", "1")
    c2, _ = make_client(data_dir=tmp_path / "clock")
    solve_basics(c2)
    assert c2.get("/api/reviews/due").json() == []
    r = c2.post("/api/test/clock", json={"advance_days": 1.01}).json()
    assert r["frozen"] and len(c2.get("/api/reviews/due").json()) == 1
    c2.post("/api/test/clock", json={"reset": True})
