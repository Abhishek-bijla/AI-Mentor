"""Push one copy of the app past its limits on a throw-away profile and check that it protects itself.

    .venv\\Scripts\\python.exe tests\\perf\\stress.py --out reports\\hardening\\stress.json

Checks: many connections at once, a runaway script, a flood of questions, the same request sent many times at once, and the power going off
while notes are being written. Takes about 40 s."""
from __future__ import annotations

import argparse
import ctypes
import http.client
import json
import os
import sqlite3
import sys
import tempfile
import threading
import time
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from bench import HERE, Server, load, pct, seed  # noqa: E402


def memory_mb(pid: int) -> float:
    class Counters(ctypes.Structure):
        _fields_ = [("cb", ctypes.c_ulong), ("faults", ctypes.c_ulong), *[(n, ctypes.c_size_t) for n in ("peak", "now", "a", "b", "c", "d", "page", "peak_page")]]
    k, m = ctypes.WinDLL("kernel32"), Counters()
    k.OpenProcess.restype = ctypes.c_void_p
    h = ctypes.c_void_p(k.OpenProcess(0x1010, False, pid))
    ctypes.WinDLL("psapi").GetProcessMemoryInfo(h, ctypes.byref(m), ctypes.sizeof(m))
    k.CloseHandle(h)
    return round(m.now / 1e6, 1)


def together(n: int, work) -> None:
    ts = [threading.Thread(target=work, args=(i,)) for i in range(n)]
    [t.start() for t in ts]
    [t.join() for t in ts]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    out: dict = {}
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
        data = Path(d) / "data"
        sv = Server(HERE, data)
        sv.stop()
        seed(data)
        sv = Server(HERE, data)
        real = next((c for c in children(sv.p.pid)), sv.p.pid)  # a venv's python.exe starts the real one
        load(sv, 8, 2)
        out["memory_before_mb"] = memory_mb(real)
        out["many_connections"] = [load(sv, n, 5) for n in (64, 128)]
        again = [load(sv, 32, 4)]
        out["memory_after_mb"] = memory_mb(real)
        out["after_the_rush"] = again

        # The same create request, 50 times at once.
        ids = Counter()
        body = json.dumps({"front": "same", "back": "x"}).encode()

        def same(_i: int) -> None:
            st, b, _h = sv.get("/api/cards", method="POST", body=body, **{"Idempotency-Key": "stress-key-1"})
            ids[(st, json.loads(b).get("id"))] += 1
        together(50, same)
        out["same_request_50_times"] = {"answers": sum(ids.values()), "different_results": len(ids)}

        # 20 questions at once: one is answered, three wait, the rest are told to wait. The other screens stay quick.
        codes, home = Counter(), []

        def ask(_i: int) -> None:
            st, b, _h = sv.get("/api/chat/stream", method="POST", body=json.dumps({"message": "__SLOW__ explain"}).encode())
            codes["told it is busy" if st == 429 or b'"busy"' in b else "answered" if b"event: done" in b else f"other {st}"] += 1
        ts = [threading.Thread(target=ask, args=(i,)) for i in range(20)]
        [t.start() for t in ts]
        while any(t.is_alive() for t in ts):
            t0 = time.perf_counter()
            assert sv.get("/api/home")[0] == 200
            home.append((time.perf_counter() - t0) * 1000)
            time.sleep(0.02)
        out["20_questions_at_once"] = {**codes, "home_p95_ms_meanwhile": pct(home, .95)}

        # The power goes off (the process is killed) while notes are being written. Every note the app said was saved must be there.
        saved: list[int] = []

        def write(i: int) -> None:
            n = 0
            while True:
                try:
                    st, b, _h = sv.get("/api/notes", method="POST", body=json.dumps({"title": f"w{i}-{n}", "body": "x" * 500}).encode())
                except (OSError, http.client.HTTPException):
                    return
                if st == 200:
                    saved.append(json.loads(b)["id"])
                n += 1
        ts = [threading.Thread(target=write, args=(i,)) for i in range(8)]
        [t.start() for t in ts]
        time.sleep(2)
        os.kill(real, 9)
        [t.join() for t in ts]
        sv.p.wait(10)
        sv = Server(HERE, data)
        c = sqlite3.connect(data / "mentoros.db")
        there = {r[0] for r in c.execute("SELECT id FROM notes")}
        out["killed_while_writing"] = {"saved": len(saved), "missing_after_restart": len(set(saved) - there), "integrity": c.execute("PRAGMA integrity_check").fetchone()[0], "restart_s": sv.start_s}
        c.close()
        sv.stop()

        # A runaway script against the normal limits.
        sv = Server(HERE, data, limits=True)
        codes, health = Counter(), []
        end = time.perf_counter() + 5

        def hammer(_i: int) -> None:
            conn = http.client.HTTPConnection("127.0.0.1", sv.port, timeout=30)
            while time.perf_counter() < end:
                codes[sv.get("/api/home", conn)[0]] += 1

        def check() -> None:
            while time.perf_counter() < end:
                t0 = time.perf_counter()
                assert sv.get("/api/health")[0] == 200
                health.append((time.perf_counter() - t0) * 1000)
                time.sleep(0.05)
        t = threading.Thread(target=check)
        t.start()
        together(32, hammer)
        t.join()
        out["runaway_script_32_clients"] = {**{str(k): v for k, v in codes.items()}, "health_p95_ms_meanwhile": pct(health, .95)}
        sv.stop()
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(out, indent=1), encoding="utf-8")
    print(json.dumps(out, indent=1))


def children(pid: int) -> list[int]:
    import subprocess
    r = subprocess.run(["powershell", "-NoProfile", "-Command", f"(Get-CimInstance Win32_Process -Filter 'ParentProcessId={pid}').ProcessId"], capture_output=True, text=True)
    return [int(x) for x in r.stdout.split()]


if __name__ == "__main__":
    main()
