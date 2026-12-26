"""The start and staging scripts, run for real on a throw-away profile: clean stop, real data untouched, copy removed."""
import hashlib
import json
import os
import socket
import sqlite3
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
pytestmark = pytest.mark.skipif(sys.platform != "win32", reason="Windows scripts")


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def call(port, path, token="", method="GET"):
    r = urllib.request.Request(f"http://127.0.0.1:{port}{path}", method=method, headers={"X-MentorOS-Token": token})
    return json.load(urllib.request.urlopen(r, timeout=5))


def wait_ready(port, p):
    for _ in range(80):
        try:
            return call(port, "/api/ready")
        except OSError:
            assert p.poll() is None, p.stdout.read()
            time.sleep(0.25)
    raise AssertionError("not ready")


def test_staging_runs_on_a_copy_and_stops_cleanly(tmp_path):
    from app.db import Database
    source = tmp_path / "real"
    source.mkdir()
    d = Database(source / "mentoros.db")
    d.x("INSERT INTO notes (user_id,title,body,created_at,updated_at) VALUES (1,'mine','x','a','a')")
    d.close()
    digest = hashlib.sha256((source / "mentoros.db").read_bytes()).hexdigest()
    port = free_port()
    env = {**os.environ, "TEMP": str(tmp_path), "TMP": str(tmp_path)}
    env.pop("MENTOROS_DATA_DIR", None)
    p = subprocess.Popen(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ROOT / "scripts" / "staging.ps1"), "-Port", str(port), "-Source", str(source), "-NoBrowser", "-Keep"],
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
    try:
        assert wait_ready(port, p)["ready"]
        copy = next(tmp_path.glob("mentoros-staging-*"))
        token = (copy / ".token").read_text().strip()
        assert [n["title"] for n in call(port, "/api/notes", token)] == ["mine"]
        call(port, "/api/shutdown", token, "POST")
        p.wait(25)
    finally:
        if p.poll() is None:
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True)
    assert [json.loads(x)["event"] for x in (copy / "logs" / "events.jsonl").read_text("utf-8").splitlines()][-1] == "stop"
    assert not Path(str(copy / "mentoros.db") + "-wal").exists()
    assert sqlite3.connect(copy / "mentoros.db").execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    assert hashlib.sha256((source / "mentoros.db").read_bytes()).hexdigest() == digest
