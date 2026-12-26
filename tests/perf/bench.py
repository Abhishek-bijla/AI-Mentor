"""Measure the API of one copy of the app: latency, queries per request, transfer size and behaviour under load.

    .venv\\Scripts\\python.exe tests\\perf\\bench.py --out reports\\hardening\\after.json
    .venv\\Scripts\\python.exe tests\\perf\\bench.py --root <older copy> --out reports\\hardening\\before.json

Uses its own server, a throw-away profile with a heavy but plausible year of data, and the fixture model. Takes about 40 s."""
from __future__ import annotations

import argparse
import http.client
import json
import os
import re
import secrets
import socket
import sqlite3
import statistics
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parents[2]
TOKEN = secrets.token_hex(24)
NOW = "2026-06-01T10:00:00Z"
SESSIONS, LONG, NOTES, CARDS, LEDGER, DOCS = 400, 800, 300, 500, 3000, 12


def seed(data: Path) -> None:
    docs = [f"doc{i:013d}" for i in range(DOCS)]
    c = sqlite3.connect(data / "mentoros.db")
    with c:
        for n, d in enumerate(docs):
            c.execute("INSERT INTO documents VALUES (?,?,?,?,?,?,?,?,?)", (d, f"Book {n}", f"b{n}.txt", 300, 600, 9, "x", None, NOW))
            for k in range(600):
                cid, text = f"{d}:{k // 2 + 1}:{k % 2}", f"Section {k} on topic{k % 40}. A heap keeps its smallest key at the root and queue{k % 7} order matters. " * 5
                c.execute("INSERT INTO chunks VALUES (?,?,?,?,?)", (cid, d, k // 2 + 1, k % 2, text))
                c.execute("INSERT INTO chunks_fts (text, chunk_id) VALUES (?,?)", (text, cid))
        cites = json.dumps([{"chunk_id": f"{docs[i]}:1:0", "document_id": docs[i], "title": f"Book {i}", "page": 1, "snippet": "s" * 200, "score": 1} for i in range(4)])
        for s in range(1, SESSIONS + 1):
            c.execute("INSERT INTO sessions VALUES (?,?,?,?,?)", (s, 1, f"Question {s}", NOW, NOW))
            for m in range(LONG if s == 1 else 20):
                a = m % 2
                c.execute("INSERT INTO messages (session_id,role,tutor_role,content,citations_json,created_at) VALUES (?,?,?,?,?,?)",
                          (s, "assistant" if a else "user", None, "An explanation of a heap. " * 20, cites if a else "[]", NOW))
        c.executemany("INSERT INTO notes (user_id,title,body,created_at,updated_at) VALUES (1,?,?,?,?)", [(f"Note {i}", "Some text. " * 150, NOW, NOW) for i in range(NOTES)])
        c.executemany("INSERT INTO flashcards (user_id,front,back,due_at,interval_index,reviews,created_at) VALUES (1,?,?,?,0,0,?)", [(f"Q{i}", "A" * 60, NOW, NOW) for i in range(CARDS)])
        c.executemany("INSERT INTO xp_ledger (user_id,event_key,amount,reason,created_at) VALUES (1,?,25,'solve',?)", [(f"k{i}", NOW) for i in range(LEDGER)])
    c.close()


class Server:
    def __init__(self, root: Path, data: Path, limits: bool = False):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        env = {**os.environ, "MENTOROS_PORT": str(self.port), "MENTOROS_DATA_DIR": str(data), "MENTOROS_LLM": "fixture", "MENTOROS_TOKEN": TOKEN,
               "MENTOROS_VOICE_WARMUP": "0", "MENTOROS_AUTOBACKUP_SECONDS": "0", "MENTOROS_RATE_LIMIT": "on" if limits else "off"}
        self.t0 = time.perf_counter()
        self.p = subprocess.Popen([sys.executable, str(root / "backend" / "run.py")], env=env, cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        while True:
            try:
                if self.get("/api/health")[0] == 200:
                    break
            except OSError:
                if self.p.poll() is not None:
                    raise SystemExit("the server did not start") from None
                time.sleep(0.05)
        self.start_s = round(time.perf_counter() - self.t0, 2)

    def get(self, path: str, conn: http.client.HTTPConnection | None = None, method: str = "GET", body: bytes | None = None, **headers: str):
        c = conn or http.client.HTTPConnection("127.0.0.1", self.port, timeout=60)
        c.request(method, path, body=body, headers={"X-MentorOS-Token": TOKEN, "Content-Type": "application/json", **headers})
        r = c.getresponse()
        data = r.read()
        if conn is None:
            c.close()
        return r.status, data, {k.lower(): v for k, v in r.getheaders()}

    def stop(self) -> None:
        self.p.terminate()
        self.p.wait(15)


def pct(xs: list[float], q: float) -> float:
    xs = sorted(xs)
    return round(xs[min(len(xs) - 1, int(len(xs) * q))], 2)


ROUTES = {"home": "/api/home", "lessons": "/api/lessons", "open lesson": "/api/lessons/dp.knapsack01", "chat list": "/api/chat/sessions", "long chat (800 messages)": "/api/chat/sessions/1/messages",
          "short chat (20 messages)": "/api/chat/sessions/200/messages", "book search": "/api/documents/search?q=heap%20smallest%20key%20topic7", "book page": "/api/documents/doc0000000000003/page/120",
          "notes": "/api/notes", "cards": "/api/cards", "XP history": "/api/xp/ledger", "progress": "/api/progress", "Python track": "/api/skills",
          "long chat, as the screen opens it": "/api/chat/sessions/1/messages?limit=60", "notes, as the screen opens them": "/api/notes?brief=1&limit=50"}


def query_counts(root: Path, data: Path) -> dict[str, int]:
    code = ("import sys,json,os; sys.path.insert(0,sys.argv[1]); from app.main import create_app; from app.config import Config; from starlette.testclient import TestClient\n"
            "import pathlib; cfg=Config(data_dir=pathlib.Path(sys.argv[2]),extra_hosts=('testserver',)); app=create_app(cfg); n=[0]; cn=app.state.db.conn; cn.set_trace_callback(lambda s: n.__setitem__(0,n[0]+1))\n"
            "for extra in getattr(app.state.db,'readers',[]): extra.set_trace_callback(lambda s: n.__setitem__(0,n[0]+1))\n"
            "c=TestClient(app); out={}\n"
            "for k,p in json.loads(sys.argv[3]).items():\n n[0]=0; r=c.get(p,headers={'X-MentorOS-Token':cfg.token}); assert r.status_code==200,(k,r.status_code); out[k]=n[0]\n"
            "print(json.dumps(out))")
    r = subprocess.run([sys.executable, "-c", code, str(root / "backend"), str(data), json.dumps(ROUTES)], capture_output=True, text=True,
                       env={**os.environ, "MENTOROS_LLM": "fixture", "MENTOROS_AUTOBACKUP_SECONDS": "0", "MENTOROS_VOICE_WARMUP": "0"})
    if r.returncode:
        raise SystemExit(r.stderr[-1500:])
    return json.loads(r.stdout.strip().splitlines()[-1])


def load(sv: Server, clients: int, seconds: float) -> dict:
    """Mixed reads from several keep-alive connections at once."""
    times, bad, stop, lock, paths = [], [], time.perf_counter() + seconds, threading.Lock(), [ROUTES[k] for k in ("home", "chat list", "short chat (20 messages)", "book search", "notes", "progress")]

    def work(i: int) -> None:
        c, n = http.client.HTTPConnection("127.0.0.1", sv.port, timeout=30), i
        mine, errs = [], []
        while time.perf_counter() < stop:
            t = time.perf_counter()
            try:
                st = sv.get(paths[n % len(paths)], c)[0]
            except (OSError, http.client.HTTPException) as e:
                st, c = type(e).__name__, http.client.HTTPConnection("127.0.0.1", sv.port, timeout=30)
            (mine if st == 200 else errs).append((time.perf_counter() - t) * 1000 if st == 200 else st)
            n += 1
        with lock:
            times.extend(mine)
            bad.extend(errs)
    ts = [threading.Thread(target=work, args=(i,)) for i in range(clients)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    return {"clients": clients, "requests_per_s": round(len(times) / seconds), "p50_ms": pct(times, .5), "p95_ms": pct(times, .95), "p99_ms": pct(times, .99), "errors": len(bad), "error_kinds": sorted({str(b) for b in bad})}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", type=Path, default=HERE)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--n", type=int, default=60)
    a = ap.parse_args()
    root, out = a.root.resolve(), {"hardware": "HP EliteBook 845 G11, Ryzen 7 8840HS, 31 GB", "samples_per_route": a.n, "model": "fixture"}
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
        data = Path(d) / "data"
        sv = Server(root, data)
        sv.stop()
        seed(data)
        out["queries_per_request"] = query_counts(root, data)
        starts = []
        for _ in range(3):
            sv = Server(root, data)
            starts.append(sv.start_s)
            if len(starts) < 3:
                sv.stop()
        out["start_s"] = statistics.median(starts)
        conn, lat = http.client.HTTPConnection("127.0.0.1", sv.port, timeout=60), {}
        for name, path in ROUTES.items():
            sv.get(path, conn)
            xs, size = [], 0
            for _ in range(a.n):
                t = time.perf_counter()
                st, body, _h = sv.get(path, conn)
                xs.append((time.perf_counter() - t) * 1000)
                assert st == 200, (name, st)
                size = len(body)
            lat[name] = {"p50_ms": pct(xs, .5), "p95_ms": pct(xs, .95), "bytes": size}
        out["latency"] = lat
        html = sv.get("/")[1].decode()
        first = re.findall(r'(?:src|href)="\./(assets/[^"]+\.(?:js|css))"', html)
        assets = {}
        for f in first:
            st, body, h = sv.get("/" + f, **{"Accept-Encoding": "gzip, deflate, br"})
            again = sv.get("/" + f, **{"Accept-Encoding": "gzip, deflate, br", "If-None-Match": h.get("etag", "")})
            assets[f] = {"sent": len(body), "encoding": h.get("content-encoding"), "cache_control": h.get("cache-control"), "revalidate_status": again[0], "revalidate_bytes": len(again[1])}
        out["first_load_assets"] = assets
        out["first_load_bytes"] = sum(x["sent"] for x in assets.values())
        out["load"] = [load(sv, n, 4) for n in (1, 8, 32)]
        # does a backup hold everyone else up?
        done, worst = threading.Event(), []

        def probe() -> None:
            while not done.is_set():
                t = time.perf_counter()
                sv.get("/api/home")
                worst.append((time.perf_counter() - t) * 1000)
        t = threading.Thread(target=probe)
        t.start()
        t0 = time.perf_counter()
        st = sv.get("/api/data/backup", method="POST", body=b"{}")[0]
        out["backup"] = {"status": st, "ms": round((time.perf_counter() - t0) * 1000)}
        done.set()
        t.join()
        out["backup"]["slowest_other_request_ms"] = round(max(worst))
        sv.stop()
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(out, indent=1), encoding="utf-8")
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
