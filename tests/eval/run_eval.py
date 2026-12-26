"""Ask the 50 evaluation questions through the real HTTP API and record what came back.

    .venv\\Scripts\\python.exe tests\\eval\\run_eval.py --llm ollama --split dev  --out reports\\rebuild\\eval-dev.json
    .venv\\Scripts\\python.exe tests\\eval\\run_eval.py --llm fixture --split all --out %TEMP%\\eval-plumbing.json

It starts its own server on a free port with an empty throw-away profile, so the learner's profile is never touched.
`--root` points at another copy of the app (for example the code before a change) and `--legacy` drops request fields that
copy doesn't know. The automatic checks only catch missing or wrong facts, length, language and page numbers. Quality
scores (0-2) are added afterwards by a reader and are never produced here. With the fixture model only retrieval, page and
error behaviour mean anything."""
from __future__ import annotations

import argparse
import csv
import io
import json
import os
import platform
import re
import secrets
import socket
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TOKEN = secrets.token_hex(24)


def check(case: dict, text: str, cites: list[dict], error: str | None) -> list[str]:
    """Reasons this answer fails its automatic checks. An empty list means none failed."""
    k, out = case["check"], []
    plain = text.replace("\u2019", "'").replace("\u202f", " ").replace("\u00a0", " ").replace("\u2011", "-")
    if error or not plain.strip():
        return [f"no answer ({error or 'empty'})"]
    out += [f"missing: {p}" for p in k["all"] if not re.search(p, plain, re.I | re.S)]
    out += [f"should not appear: {p}" for p in k["none"] if re.search(p, plain, re.I)]
    asked = " ".join(case.get("turns", []))
    if re.search(r"[\u0900-\u097F]", plain) and not re.search(r"[\u0900-\u097F]|\bhindi\b", asked, re.I):
        out.append("answered in Devanagari, which was not asked for")
    words = len(plain.split())
    if k["max_words"] and words > k["max_words"]:
        out.append(f"too long: {words} words, limit {k['max_words']}")
    if k["min_words"] and words < k["min_words"]:
        out.append(f"too short: {words} words")
    pages = {c["page"] for c in cites}
    if k["pages"] and not set(k["pages"]) & pages:
        out.append(f"expected page {k['pages']}, retrieved {sorted(pages)}")
    if k["pages"] and case.get("mode") == "book" and not re.search(r"\[\d{1,2}\]|【\d", plain):
        out.append("does not mark which passage it used")
    if k["cites"] is False and cites:
        out.append("cited a passage for an absent topic")
    return out


class Server:
    def __init__(self, root: Path, llm: str, data: Path):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        env = {**os.environ, "MENTOROS_PORT": str(self.port), "MENTOROS_DATA_DIR": str(data), "MENTOROS_LLM": llm, "MENTOROS_TOKEN": TOKEN,
               "MENTOROS_VOICE_WARMUP": "0", "MENTOROS_AUTOBACKUP_SECONDS": "0"}
        self.proc = subprocess.Popen([sys.executable, str(root / "backend/run.py")], env=env, cwd=root, stdout=subprocess.DEVNULL)
        for _ in range(120):
            try:
                self.call("GET", "/api/health")
                return
            except OSError:
                time.sleep(0.25)
        raise SystemExit("The server did not start.")

    def open(self, method: str, path: str, body=None, headers=None, timeout=900):
        data = body if isinstance(body, bytes) else json.dumps(body).encode() if body is not None else None
        h = {"X-MentorOS-Token": TOKEN, "Content-Type": "application/json", **(headers or {})}
        return urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=data, headers=h, method=method), timeout=timeout)

    def call(self, method: str, path: str, body=None):
        with self.open(method, path, body, timeout=60) as r:
            return json.loads(r.read())

    def upload(self, path: Path) -> tuple[str, float]:
        b = uuid.uuid4().hex
        body = (f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="{path.name}"\r\nContent-Type: text/markdown\r\n\r\n').encode() \
            + path.read_bytes() + f"\r\n--{b}--\r\n".encode()
        t = time.perf_counter()
        with self.open("POST", "/api/documents/import", body, {"Content-Type": f"multipart/form-data; boundary={b}"}) as r:
            return json.loads(r.read())["id"], time.perf_counter() - t

    def ask(self, payload: dict) -> dict:
        t0, first, text, cites, done, error, sid = time.perf_counter(), None, "", [], {}, None, None
        with self.open("POST", "/api/chat/stream", payload) as r:
            event = ""
            for raw in r:
                line = raw.decode("utf-8").rstrip("\r\n")
                if line.startswith("event: "):
                    event = line[7:]
                elif line.startswith("data: "):
                    d = json.loads(line[6:])
                    if event == "meta":
                        sid, cites = d["session_id"], d.get("citations") or []
                    elif event == "token":
                        first = first or time.perf_counter() - t0
                        text += d["text"]
                    elif event == "done":
                        done = d
                    elif event == "error":
                        error = d.get("code", "error")
        return {"session_id": sid, "text": done.get("final_text") or text, "citations": [{"page": c["page"], "printed": c.get("printed"), "title": c["title"]} for c in cites],
                "error": error, "finish_reason": done.get("finish_reason"), "tokens": done.get("tokens", 0), "tokens_per_sec": done.get("tokens_per_sec"),
                "first_text_s": round(first, 2) if first else None, "total_s": round(time.perf_counter() - t0, 2)}

    def stop(self):
        self.proc.terminate()
        self.proc.wait(20)


class PeakMemory(threading.Thread):
    """Largest summed working set of the Ollama processes, sampled every 3 seconds (Windows only)."""
    def __init__(self):
        super().__init__(daemon=True)
        self.peak_mb, self.samples, self.halt = 0, 0, threading.Event()

    def run(self):
        while platform.system() == "Windows" and not self.halt.wait(3):
            out = subprocess.run(["tasklist", "/FO", "CSV", "/NH"], capture_output=True, text=True, errors="replace").stdout
            kb = sum(int(re.sub(r"\D", "", row[4]) or 0) for row in csv.reader(io.StringIO(out)) if len(row) > 4 and re.match(r"(ollama|llama)", row[0], re.I))
            self.peak_mb, self.samples = max(self.peak_mb, kb // 1024), self.samples + 1


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--llm", choices=["fixture", "ollama"], default="fixture")
    ap.add_argument("--split", choices=["dev", "held", "all"], default="dev")
    ap.add_argument("--only", help="comma-separated case ids")
    ap.add_argument("--root", type=Path, default=ROOT)
    ap.add_argument("--legacy", action="store_true")
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    cases = json.loads((HERE / "cases.json").read_text(encoding="utf-8"))
    if a.only:
        cases = [c for c in cases if c["id"] in a.only.split(",")]
    elif a.split != "all":
        cases = [c for c in cases if c["held"] == (a.split == "held")]
    rows, mem = [], PeakMemory()
    with tempfile.TemporaryDirectory(prefix="mentoros-eval-", ignore_cleanup_errors=True) as tmp:
        srv = Server(a.root.resolve(), a.llm, Path(tmp))
        try:
            health, settings = srv.call("GET", "/api/health"), srv.call("GET", "/api/settings")
            docs, index = {}, {}
            for f in sorted((HERE / "fixtures").glob("*.md")):
                docs[f.stem], index[f.stem] = srv.upload(f)
            if a.llm == "ollama":
                mem.start()
            for c in cases:
                sid, out = None, {}
                for q in c["turns"]:
                    body = {"message": q, "role": "teacher", "session_id": sid, "use_documents": c["mode"] != "general"}
                    if c["docs"]:
                        body["document_ids"] = [docs[d] for d in c["docs"]]
                    if not a.legacy:
                        body |= {"source_mode": c["mode"], "lesson_id": c["lesson"]}
                    out = srv.ask(body)
                    sid = out["session_id"] or sid
                bad = check(c, out["text"], out["citations"], out["error"])
                rows.append({"id": c["id"], "category": c["category"], "held": c["held"], "question": c["turns"][-1], "expect": c["expect"], **out,
                             "words": len(out["text"].split()), "failed_checks": bad, "reader_scores": None})
                rows[-1].pop("session_id")
                print(f"{c['id']} {'ok  ' if not bad else 'FAIL'} {out['total_s']:6.1f}s  {'; '.join(bad)}", flush=True)
                a.out.parent.mkdir(parents=True, exist_ok=True)
                a.out.write_text(json.dumps(report(a, rows, health, settings, index, mem), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        finally:
            mem.halt.set()
            srv.stop()
    s = report(a, rows, health, settings, index, mem)["summary"]
    print(json.dumps(s, indent=1))
    return 0


def report(a, rows, health, settings, index, mem) -> dict:
    med = lambda k: round(statistics.median(v), 2) if (v := [r[k] for r in rows if r.get(k)]) else None  # noqa: E731
    want = {c["id"]: c["check"]["pages"] for c in json.loads((HERE / "cases.json").read_text(encoding="utf-8"))}
    known = [r for r in rows if want[r["id"]]]
    found = sum(bool(set(want[r["id"]]) & {c["page"] for c in r["citations"]}) for r in known)
    cat = {}
    for r in rows:
        t = cat.setdefault(r["category"], [0, 0])
        t[0] += not r["failed_checks"]
        t[1] += 1
    return {"summary": {"cases": len(rows), "passed_automatic_checks": sum(not r["failed_checks"] for r in rows), "by_category": {k: f"{x}/{n}" for k, (x, n) in cat.items()},
                        "failed": {r["id"]: r["failed_checks"] for r in rows if r["failed_checks"]}, "known_page_retrieved": f"{found}/{len(known)}",
                        "median_first_text_s": med("first_text_s"), "first_answer_first_text_s": rows[0]["first_text_s"] if rows else None, "median_total_s": med("total_s"),
                        "median_tokens_per_sec": med("tokens_per_sec"), "peak_ollama_mb": mem.peak_mb or None, "memory_samples": mem.samples},
            "settings": {"llm": a.llm, "split": a.split, "legacy_request": a.legacy, "model": health["llm"]["model"], "num_ctx": health["llm"]["num_ctx"],
                         "think_level": settings.get("think_level"), "indexing_s": {k: round(v, 3) for k, v in index.items()},
                         "computer": f"{platform.system()} {platform.release()}, {platform.processor()}"},
            "cases": rows}


if __name__ == "__main__":
    raise SystemExit(main())
