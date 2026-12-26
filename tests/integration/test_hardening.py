"""Limits, repeat-safe requests, backups that are checked, error records without learner text, clean stop, static files."""
import asyncio
import json
import os
import sqlite3
import threading
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import db as dbmod
from app import ops
from app.config import Config
from app.main import create_app, validate_backup
from modules.llm.base import GenerationQueue, LLMError
from modules.llm.fixture import FixtureLLM
from modules.llm.ollama import OllamaLLM


def events(app):
    p = app.state.cfg.data_dir / "logs" / "events.jsonl"
    return [json.loads(x) for x in p.read_text("utf-8").splitlines()] if p.exists() else []


# ---- limits
def test_a_runaway_script_is_slowed_down_but_health_still_answers(client):
    codes = [client.post("/api/data/backup").status_code for _ in range(25)]
    assert codes[0] == 200 and codes[-1] == 429
    r = client.post("/api/data/backup")
    assert r.json()["error"]["code"] == "slow_down" and int(r.headers["retry-after"]) >= 1
    assert client.get("/api/health").status_code == 200 and client.get("/api/home").status_code == 200


def test_guessing_the_token_is_limited_without_locking_out_the_learner(client):
    codes = [client.get("/api/home", headers={"X-MentorOS-Token": f"guess{i}"}).status_code for i in range(60)]
    assert codes[0] == 401 and codes[-1] == 429
    assert client.get("/api/home").status_code == 200
    assert client.get("/api/home", headers={"X-MentorOS-Token": "é".encode()}).status_code in (401, 429)


def test_a_full_answer_queue_says_busy():
    async def run():
        q = GenerationQueue()
        assert await q.acquire(asyncio.Event())
        waiting = [asyncio.create_task(q.acquire(asyncio.Event())) for _ in range(q.MAX_WAITING)]
        await asyncio.sleep(0)
        with pytest.raises(LLMError) as e:
            await q.acquire(asyncio.Event())
        for t in waiting:
            t.cancel()
        return e.value.code
    assert asyncio.run(run()) == "busy"


# ---- the same request twice
def test_repeating_a_request_with_its_key_does_the_work_once(client):
    h = {"Idempotency-Key": "note-key-0001"}
    a = client.post("/api/notes", json={"title": "Once"}, headers=h)
    b = client.post("/api/notes", json={"title": "Once"}, headers=h)
    assert a.json() == b.json() and b.headers["idempotent-replayed"] == "true" and len(client.get("/api/notes").json()) == 1
    assert client.post("/api/notes", json={"title": "Other"}, headers=h).status_code == 422
    assert client.post("/api/notes", json={"title": "x"}, headers={"Idempotency-Key": "no spaces!"}).status_code == 400
    assert client.post("/api/notes", json={"title": "Once"}).status_code == 200 and len(client.get("/api/notes").json()) == 2


def test_two_copies_sent_at_the_same_moment_do_the_work_once(client):
    with client:  # one event loop for all of them, as in the real server
        _six_at_once(client)


def _six_at_once(client):
    out, go = [], threading.Barrier(6)

    def send():
        go.wait()
        out.append(client.post("/api/cards", json={"front": "f", "back": "b"}, headers={"Idempotency-Key": "same-moment"}).json()["id"])
    ts = [threading.Thread(target=send) for _ in range(6)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert len(set(out)) == 1 and len(client.get("/api/cards").json()) == 1


# ---- backups
def test_a_backup_that_cannot_be_read_back_is_reported_and_not_kept(make_client, monkeypatch):
    c, app = make_client()
    monkeypatch.setattr("app.main.validate_backup", lambda p: "damaged")
    assert c.post("/api/data/backup").json()["error"]["code"] == "backup_failed"
    with pytest.raises(OSError):
        app.state.auto_backup()
    assert c.get("/api/data/backups").json() == []


def test_a_failed_restore_puts_the_old_data_back(make_client, monkeypatch):
    c, app = make_client()
    c.post("/api/notes", json={"title": "In the backup"})
    name = c.post("/api/data/backup").json()["name"]
    c.post("/api/notes", json={"title": "Written later"})
    before = c.get("/api/notes").json()
    calls = []
    monkeypatch.setattr("app.main.seed", lambda db: calls.append(1) or (_ for _ in ()).throw(sqlite3.OperationalError("boom")))
    r = c.post("/api/data/restore", json={"name": name})
    assert r.status_code == 500 and r.json()["error"]["code"] == "restore_failed" and calls
    assert c.get("/api/notes").json() == before


def test_restore_keeps_a_copy_of_what_it_replaced(client):
    name = client.post("/api/data/backup").json()["name"]
    client.post("/api/notes", json={"title": "Only here"})
    assert client.post("/api/data/restore", json={"name": name}).status_code == 200
    assert client.get("/api/notes").json() == []
    kept = next(b["name"] for b in client.get("/api/data/backups").json() if "before-restore" in b["name"])
    client.post("/api/data/restore", json={"name": kept})
    assert [n["title"] for n in client.get("/api/notes").json()] == ["Only here"]


def test_a_failed_upgrade_leaves_the_profile_as_it_was(tmp_path, monkeypatch):
    p = tmp_path / "p.db"
    good = dbmod.MIGRATIONS[:]
    monkeypatch.setattr(dbmod, "MIGRATIONS", good[:4])
    d = dbmod.Database(p)
    d.x("INSERT INTO notes (user_id,title,body,created_at,updated_at) VALUES (1,'keep','x','a','a')")
    d.close()
    monkeypatch.setattr(dbmod, "MIGRATIONS", [*good[:4], "CREATE TABLE half (id INTEGER); CREATE TABLE users (id INTEGER);"])
    with pytest.raises(sqlite3.OperationalError):
        dbmod.Database(p)
    c = sqlite3.connect(p)
    assert c.execute("SELECT version FROM schema_version").fetchone()[0] == 4 and c.execute("SELECT title FROM notes").fetchall() == [("keep",)]
    assert not c.execute("SELECT 1 FROM sqlite_master WHERE name='half'").fetchone()
    c.close()
    copy = next((tmp_path / "backups").glob("*.db"))
    monkeypatch.setattr(dbmod, "MIGRATIONS", good)
    assert validate_backup(copy) is None


# ---- records without learner text
def test_errors_are_counted_without_learner_text(make_client, monkeypatch):
    c, app = make_client()

    def boom(*a):
        raise RuntimeError("my private question")
    monkeypatch.setattr(app.state.library, "search", boom)
    for _ in range(2):
        r = c.get("/api/documents/search", params={"q": "my private question"})
        assert r.status_code == 500 and "private" not in r.text
    d = c.get("/api/diagnostics").json()
    assert d["errors"][0]["count"] == 2 and d["errors"][0]["kind"] == "RuntimeError"
    row = next(x for x in d["routes"] if x["route"] == "GET /api/documents/search")
    assert row["server_errors"] == 2 and row["p95_ms"] >= row["p50_ms"]
    c.post("/api/chat/stream", json={"message": "my private question"}).read()
    c.get("/api/chat/sessions/987654")
    log = (app.state.cfg.data_dir / "logs" / "events.jsonl").read_text("utf-8")
    assert "private" not in log and "private" not in json.dumps(d) and "987654" not in log
    answer = next(e for e in events(app) if e["event"] == "answer")
    assert 0 <= answer["prepared_ms"] <= answer["queue_left_ms"] <= answer["first_text_ms"] <= answer["finished_ms"]


def test_interface_errors_accept_only_names_and_places(client):
    ok = {"kind": "TypeError", "screen": "notes", "place": "index-abc.js:1:200"}
    assert client.post("/api/diagnostics/client-error", json=ok).status_code == 200
    assert client.post("/api/diagnostics/client-error", json={**ok, "place": "I typed this sentence"}).status_code == 422
    assert client.get("/api/diagnostics").json()["errors"][0]["place"] == "notes index-abc.js:1:200"
    client.delete("/api/diagnostics/errors")
    assert client.get("/api/diagnostics").json()["errors"] == []


# ---- ready, flags, undo
def test_ready_reports_a_database_that_cannot_save(make_client):
    c, app = make_client()
    r = c.get("/api/ready", headers={"X-MentorOS-Token": ""})
    assert r.status_code == 200 and r.json() == {"ready": True, "checks": {"database": True, "disk": True}}
    app.state.db.conn.close()
    assert c.get("/api/ready").status_code == 503 and c.get("/api/live").status_code == 200


def test_features_can_be_switched_off_and_overridden(client, monkeypatch):
    assert all(f["on"] for f in client.get("/api/flags").json())
    off = client.put("/api/flags/lab_3d", json={"on": False}).json()
    assert {f["name"]: f["on"] for f in off}["lab_3d"] is False
    monkeypatch.setenv("MENTOROS_FLAGS", "lab_3d=on,tutor_call=off")
    now = {f["name"]: f["on"] for f in client.get("/api/flags").json()}
    assert now["lab_3d"] and not now["tutor_call"] and client.put("/api/flags/nope", json={"on": True}).status_code == 404


def test_undo_brings_back_a_note_and_a_card_until_they_are_purged(make_client):
    c, app = make_client()
    n = c.post("/api/notes", json={"title": "Back", "body": "text"}).json()
    k = c.post("/api/cards", json={"front": "f", "back": "b"}).json()
    c.delete(f"/api/notes/{n['id']}")
    c.delete(f"/api/cards/{k['id']}")
    assert c.get("/api/notes").json() == [] and c.get("/api/cards").json() == [] and c.get(f"/api/notes/{n['id']}").status_code == 404
    assert c.post(f"/api/notes/{n['id']}/restore").json()["body"] == "text" and c.post(f"/api/cards/{k['id']}/restore").status_code == 200
    c.delete(f"/api/notes/{n['id']}")
    later = dbmod.utcnow() + timedelta(days=2)
    dbmod.set_clock(later)
    from modules.study.service import Study
    Study(app.state.db, None).purge()
    assert c.post(f"/api/notes/{n['id']}/restore").status_code == 404
    assert app.state.db.q1("SELECT COUNT(*) FROM notes")[0] == 0


# ---- pages
def test_pages_of_messages_join_up_to_the_whole_chat(make_client):
    c, app = make_client()
    db = app.state.db
    db.x("INSERT INTO sessions VALUES (1,1,'t','a','a')")
    for i in range(25):
        db.x("INSERT INTO messages (session_id,role,content,created_at) VALUES (1,'user',?,'a')", (str(i),))
    whole = c.get("/api/chat/sessions/1/messages").json()
    got, before = [], None
    while page := c.get("/api/chat/sessions/1/messages", params={"limit": 10, **({"before": before} if before else {})}).json():
        got, before = page + got, page[0]["id"]
    assert got == whole and [m["content"] for m in whole] == [str(i) for i in range(25)]
    assert c.get("/api/chat/sessions/1/messages?limit=0").status_code == 422
    for i in range(7):
        c.post("/api/notes", json={"title": f"n{i} 100%", "body": "long " * 100})
    a, b = (c.get(f"/api/notes?brief=1&limit=4&offset={o}").json() for o in (0, 4))
    assert len(a) == 4 and len(b) == 3 and "body" not in a[0] and not {x["id"] for x in a} & {x["id"] for x in b}
    assert len(c.get("/api/notes?brief=1&q=100%25").json()) == 7 and c.get("/api/notes?brief=1&q=5%25").json() == []


# ---- uploads
@pytest.mark.parametrize("name,data,code", [
    ("a.pdf", b"MZ\x90\x00 program", "wrong_type"), ("a.txt", b"PK\x03\x04zip", "wrong_type"), ("a.md", b"text\x00binary", "wrong_type"),
    ("a.txt", "hello".encode("utf-16"), "wrong_encoding"), ("a.exe", b"x", "unsupported_type")])
def test_renamed_files_are_refused(client, name, data, code):
    r = client.post("/api/documents/import", files={"file": (name, data)})
    assert r.status_code == 415 and r.json()["error"]["code"] == code and client.get("/api/documents").json() == []


def test_a_full_disk_is_reported_before_the_import_starts(client, monkeypatch):
    monkeypatch.setattr("modules.rag.library.shutil.disk_usage", lambda p: type("U", (), {"free": 10_000_000})())
    assert client.post("/api/documents/import", files={"file": ("a.txt", b"hello there")}).status_code == 507


def test_a_recording_must_look_like_sound(client):
    assert client.post("/api/voice/transcribe", files={"audio": ("a.webm", b"<html>")}).status_code in (422, 503)


# ---- model that is not running
def test_the_breaker_stops_repeat_attempts_and_closes_when_ollama_is_back():
    llm = OllamaLLM("http://127.0.0.1:9", "gpt-oss:20b")

    async def ask():
        try:
            async for _ in llm.stream_chat([{"role": "user", "content": "x"}]):
                pass
        except LLMError as e:
            return e.code
    for _ in range(3):
        llm.breaker.fail()
    assert llm.breaker.open
    t = asyncio.run(asyncio.wait_for(ask(), 0.5))  # answers at once, without trying to connect
    assert t == "model_unavailable"
    llm.breaker.ok()
    assert not llm.breaker.open


# ---- a clean stop
def test_stopping_saves_the_answer_so_far_and_closes_the_database(tmp_path, monkeypatch):
    monkeypatch.setenv("MENTOROS_VOICE_WARMUP", "0")
    app = create_app(Config(data_dir=tmp_path / "d", llm_mode="fixture", ui_dist=tmp_path / "n"), llm=FixtureLLM())
    with TestClient(app, base_url="http://testserver") as c:
        assert c.get("/api/live", headers={"host": f"127.0.0.1:{app.state.cfg.port}"}).status_code == 200
    with pytest.raises(sqlite3.ProgrammingError):
        app.state.db.q("SELECT 1")
    wal = Path(str(app.state.cfg.db_path) + "-wal")
    assert not wal.exists() or os.path.getsize(wal) == 0
    assert [e["event"] for e in events(app)][-1] == "stop"


# ---- interface files and headers
def test_files_with_a_hash_are_cached_and_sent_compressed(tmp_path, monkeypatch):
    monkeypatch.setenv("MENTOROS_EXTRA_HOSTS", "testserver")
    ui = tmp_path / "ui"
    (ui / "assets").mkdir(parents=True)
    (ui / "index.html").write_text("<head></head>")
    js = ui / "assets" / "a-123.js"
    js.write_text("let a = 1;" * 50)
    js.with_name("a-123.js.br").write_bytes(b"small")
    app = create_app(Config(data_dir=tmp_path / "d", llm_mode="fixture", ui_dist=ui), llm=FixtureLLM())
    c = TestClient(app, base_url="http://testserver")
    with c.stream("GET", "/assets/a-123.js", headers={"accept-encoding": "br;q=1.0, gzip"}) as r:
        assert b"".join(r.iter_raw()) == b"small" and r.headers["content-encoding"] == "br" and "immutable" in r.headers["cache-control"]
        tag = r.headers["etag"]
    again = c.get("/assets/a-123.js", headers={"accept-encoding": "br", "if-none-match": tag})
    assert again.status_code == 304 and again.content == b""
    plain = c.get("/assets/a-123.js", headers={"accept-encoding": "br;q=0"})
    assert "content-encoding" not in plain.headers and plain.text.startswith("let a") and plain.headers["etag"] != tag
    home = c.get("/")
    assert home.headers["cache-control"] == "no-store" and home.headers["x-frame-options"] == "DENY" and home.headers["cross-origin-opener-policy"] == "same-origin"
    assert c.get("/assets/..%2f..%2fd/.token").text.startswith("<head>")  # outside the folder: the start page, never the file
    app.state.db.close()


def test_limit_kinds():
    k = ops.RateLimiter().kind
    assert k("POST", "/api/documents/import") == "heavy" and k("GET", "/api/data/export") == "heavy" and k("GET", "/api/data/backups") == "read"
    assert k("POST", "/api/viz/viz_1/params") == "write" and k("POST", "/api/viz/viz_1/render") == "heavy" and k("GET", "/api/home") == "read"


def test_traces_stay_in_a_local_file_without_learner_text(make_client, monkeypatch):
    monkeypatch.setenv("FASTAPI_OTEL_AUTO_CONFIGURE", "true")  # would add a remote exporter if the app allowed it
    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://198.51.100.1:4318")
    c, app = make_client()
    with c:
        c.get("/api/documents/search", params={"q": "private words"})
        c.post("/api/chat/stream", json={"message": "private words"}).read()
    text = (app.state.cfg.data_dir / "logs" / "traces.jsonl").read_text("utf-8")
    spans = [json.loads(x) for x in text.splitlines()]
    assert "private" not in text and "GET /api/documents/search" in [s["name"] for s in spans]
    parts = [s for s in spans if s["name"].startswith("answer:")]
    chat = next(s for s in spans if s["name"] == "POST /api/chat/stream")
    assert len(parts) == 4 and {p["parent"] for p in parts} == {chat["span"]} and {p["trace"] for p in parts} == {chat["trace"]}
    assert app._telemetry["auto_configure"] is False
