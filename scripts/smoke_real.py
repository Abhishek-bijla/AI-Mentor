"""End-to-end smoke test against a RUNNING MentorOS backend (real model or fixture).

Usage:  python scripts/smoke_real.py [--base http://127.0.0.1:8765] [--expect-mode ollama] [--phase all|persist-check]
Reads the local token from data/.token. Writes a JSON report to reports/smoke-<phase>.json and exits non-zero on failure.
Covers the plan's core gate: select skill → lesson → submit → feedback → validated XP → (restart) persistence,
plus streaming chat, book import + teach-from-book citation, cancellation and the queue."""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
RESULTS: list[dict] = []


def check(name: str, ok: bool, detail: str = "", ms: float | None = None) -> bool:
    RESULTS.append({"check": name, "ok": bool(ok), "detail": detail[:400], **({"ms": round(ms)} if ms is not None else {})})
    line = f"[{'PASS' if ok else 'FAIL'}] {name}"
    if ms is not None:
        line += f" ({round(ms)} ms)"
    if detail:
        line += f" - {detail[:200]}"
    # Keep the full model text in JSON even when a Windows console cannot display it.
    encoding = sys.stdout.encoding or "utf-8"
    print(line.encode(encoding, errors="backslashreplace").decode(encoding), flush=True)
    return ok


def sse(client: httpx.Client, payload: dict, cancel_after: int | None = None, timeout: float = 900) -> dict:
    out = {"events": [], "text": "", "meta": None, "done": None, "error": None, "first_token_s": None}
    t0 = time.monotonic()
    tokens = 0
    with client.stream("POST", "/api/chat/stream", json=payload, timeout=timeout) as r:
        if r.status_code != 200:
            out["error"] = {"code": f"http_{r.status_code}", "message": r.read().decode()[:300]}
            return out
        event = None
        for line in r.iter_lines():
            if line.startswith("event: "):
                event = line[7:]
            elif line.startswith("data: ") and event:
                data = json.loads(line[6:])
                out["events"].append(event)
                if event == "meta":
                    out["meta"] = data
                elif event == "token":
                    if out["first_token_s"] is None:
                        out["first_token_s"] = time.monotonic() - t0
                    out["text"] += data["text"]
                    tokens += 1
                    if cancel_after and tokens >= cancel_after:
                        client.post(f"/api/chat/cancel/{out['meta']['request_id']}")
                        cancel_after = None
                elif event == "done":
                    out["done"] = data
                elif event == "error":
                    out["error"] = data
    out["total_s"] = time.monotonic() - t0
    return out


BOOK = ("Photosynthesis\n\nPlants make their own food using sunlight, water and carbon dioxide. This process is called "
        "photosynthesis. It happens mainly in the leaves, inside tiny parts called chloroplasts. Chlorophyll is the green "
        "pigment in chloroplasts that absorbs sunlight. The plant releases oxygen as a by-product.\n\n") * 3


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8765")
    ap.add_argument("--expect-mode", default="ollama", choices=["ollama", "fixture"])
    ap.add_argument("--phase", default="all", choices=["all", "persist-check"])
    ap.add_argument("--data-dir", default=str(ROOT / "data"))
    ap.add_argument("--report-dir", type=Path, default=ROOT / "reports")
    a = ap.parse_args()
    token = (Path(a.data_dir) / ".token").read_text().strip()
    c = httpx.Client(base_url=a.base, headers={"X-MentorOS-Token": token}, timeout=900, trust_env=False)
    state_file = Path(a.data_dir) / "smoke_state.json"

    h = c.get("/api/health").json()
    check("health: backend up, DB ok", h["db_ok"], json.dumps(h["llm"]))
    check(f"health: LLM mode is {a.expect_mode}", h["llm"]["mode"] == a.expect_mode, h["llm"]["mode"])
    check("health: model reachable and installed", h["llm"]["reachable"] and h["llm"]["model_installed"],
          h["llm"].get("detail") or h["llm"]["model"])

    if a.phase == "persist-check":
        st = json.loads(state_file.read_text())
        p = c.get("/api/progress").json()
        check("restart: XP persisted", p["xp_total"] >= st["xp_total"] > 0, f"{p['xp_total']} >= {st['xp_total']}")
        msgs = c.get(f"/api/chat/sessions/{st['session_id']}/messages").json()
        check("restart: chat history persisted", len(msgs) >= 2, f"{len(msgs)} messages")
        check("restart: document persisted", any(d["id"] == st["doc_id"] for d in c.get("/api/documents").json()))
        saved_settings = c.get("/api/settings").json()
        backup = c.post("/api/data/backup").raise_for_status().json()
        backups = c.get("/api/data/backups").raise_for_status().json()
        check("backup: SQLite snapshot listed", backup["bytes"] > 0 and any(
            entry["name"] == backup["name"] for entry in backups), f"{backup['bytes']} bytes")
        changed = c.put("/api/settings", json={"tts_enabled": not saved_settings["tts_enabled"]}).raise_for_status().json()
        check("backup: changed setting after snapshot", changed["tts_enabled"] != saved_settings["tts_enabled"])
        missing = c.post("/api/data/restore", json={"name": "mentoros-missing.db"})
        unchanged = c.get("/api/settings").raise_for_status().json()
        check("restore: missing snapshot leaves state intact",
              missing.status_code == 404 and unchanged["tts_enabled"] == changed["tts_enabled"])
        restored = c.post("/api/data/restore", json={"name": backup["name"]}).raise_for_status().json()
        after = c.get("/api/settings").raise_for_status().json()
        restored_progress = c.get("/api/progress").raise_for_status().json()
        hits = c.get("/api/documents/search", params={"q": "chlorophyll"}).raise_for_status().json()
        check("restore: setting, XP and searchable document restored",
              restored["restored"] and after["tts_enabled"] == saved_settings["tts_enabled"]
              and restored_progress["xp_total"] == p["xp_total"]
              and any(hit["document_id"] == st["doc_id"] and hit["page"] == 1 for hit in hits))
        return finish(a.phase, a.report_dir)

    # 1. Learning loop (deterministic) --------------------------------------------------------
    skills = c.get("/api/skills").json()
    check("skills: tree loaded", len(skills) >= 9 and any(s["state"] == "unlocked" for s in skills), f"{len(skills)} skills")
    lesson = c.get("/api/skills/py.basics/lesson").json()
    check("lesson: received", bool(lesson.get("analogy")) and len(lesson["exercises"]) >= 3)
    xp0 = c.get("/api/progress").json()["xp_total"]
    wrong = c.post("/api/learning/attempts", json={"exercise_id": "py.basics.e3", "duration_ms": 30000,
                                                    "answer": "def to_minutes(seconds):\n    print(seconds // 60)\n"}).json()
    check("attempt: wrong answer diagnosed", not wrong["correct"] and wrong["diagnosis"]["category"] in
          ("concept", "repeated"), wrong["diagnosis"]["detail"])
    right = c.post("/api/learning/attempts", json={"exercise_id": "py.basics.e3", "duration_ms": 40000, "answer":
                   "def to_minutes(seconds):\n    return str(seconds // 60) + 'm ' + str(seconds % 60) + 's'\n"}).json()
    check("attempt: correct answer verified", right["correct"] and right["score"] == 1.0)
    xp1 = c.get("/api/progress").json()["xp_total"]
    check("xp: validated XP awarded once", xp1 > xp0 or not right["xp_awarded"], f"{xp0} -> {xp1}")
    again = c.post("/api/learning/attempts", json={"exercise_id": "py.basics.e3", "duration_ms": 1, "answer":
                   "def to_minutes(seconds):\n    return str(seconds // 60) + 'm ' + str(seconds % 60) + 's'\n"}).json()
    check("xp: retry does not farm XP", again["xp_awarded"] == [])

    # 2. Model feedback (real LLM) ------------------------------------------------------------
    t = time.monotonic()
    fb = c.post(f"/api/learning/attempts/{wrong['attempt_id']}/feedback", timeout=900).json()
    check("feedback: schema-validated model feedback", fb.get("source") == "model",
          (fb.get("summary") or json.dumps(fb))[:200], (time.monotonic() - t) * 1000)

    # 3. Streaming chat --------------------------------------------------------------------
    r = sse(c, {"message": "In 3 short sentences, what is a Python variable?", "role": "friend", "use_documents": False})
    ok = r["done"] is not None and len(r["text"].strip()) > 20
    check("chat: streamed answer", ok, r["text"][:150] if ok else json.dumps(r["error"]),
          (r.get("total_s") or 0) * 1000)
    if r["done"]:
        check("chat: speed recorded", True, f"first token {r['first_token_s']:.1f}s, {r['done']['tokens_per_sec']} tok/s")
    session_id = r["meta"]["session_id"] if r["meta"] else None

    # 4. Cancellation ------------------------------------------------------------------------
    cancel_prompt = "Write a long, detailed explanation of loops with many examples."
    if a.expect_mode == "fixture":
        cancel_prompt += " __SLOW__"
    rc = sse(c, {"message": cancel_prompt, "role": "teacher",
                 "use_documents": False}, cancel_after=3)
    check("chat: cancellation stops generation", (rc["error"] or {}).get("code") == "cancelled", json.dumps(rc["error"]))

    # 5. Book import, retrieval, teach-from-book ----------------------------------------------
    d = c.post("/api/documents/import", files={"file": ("smoke biology.txt", BOOK.encode(), "text/plain")}).json()
    check("library: import", d.get("chunks", 0) >= 1, json.dumps(d)[:200])
    hits = c.get("/api/documents/search", params={"q": "what absorbs sunlight"}).json()
    check("library: retrieval finds the passage", bool(hits) and "chlorophyll" in hits[0]["snippet"].lower())
    rt = sse(c, {"message": "Teach me page 1", "role": "friend", "use_documents": True,
                 "teach": {"document_id": d["id"], "page": 1}})
    cites = (rt["meta"] or {}).get("citations", [])
    check("teach: page citation + answer", rt["done"] is not None and cites and cites[0]["page"] == 1 and
          len(rt["text"]) > 40, rt["text"][:150] or json.dumps(rt["error"]), (rt.get("total_s") or 0) * 1000)
    q = c.post(f"/api/documents/{d['id']}/quiz", json={"n": 1}, timeout=900)
    check("quiz: grounded question generated", q.status_code == 200 and q.json() and q.json()[0]["evidence"],
          q.text[:200])

    state_file.write_text(json.dumps({"xp_total": c.get("/api/progress").json()["xp_total"],
                                      "session_id": session_id, "doc_id": d["id"]}))
    return finish(a.phase, a.report_dir)


def finish(phase: str, reports: Path) -> int:
    reports.mkdir(parents=True, exist_ok=True)
    passed = sum(r["ok"] for r in RESULTS)
    (reports / f"smoke-{phase}.json").write_text(json.dumps({"time": time.strftime("%Y-%m-%d %H:%M:%S"),
                                                             "passed": passed, "total": len(RESULTS),
                                                             "results": RESULTS}, indent=1))
    print(f"\n{passed}/{len(RESULTS)} checks passed")
    return 0 if passed == len(RESULTS) else 1


if __name__ == "__main__":
    sys.exit(main())
