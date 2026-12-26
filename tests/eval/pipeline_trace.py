"""Trace one question from input to stored answer, against a scripted local Ollama stand-in.

    .venv\\Scripts\\python.exe tests\\eval\\pipeline_trace.py --out reports\\rebuild\\pipeline-after.json

It isolates the application's own boundaries (prompt assembly, retrieval, finish reason, stored text) from model
quality: the stand-in's replies are fixed, so a difference between two runs can only come from the app."""
from __future__ import annotations

import argparse
import json
import os
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
os.environ.update(MENTOROS_TOKEN="t" * 40, MENTOROS_EXTRA_HOSTS="testserver", MENTOROS_VOICE_WARMUP="0",
                  MENTOROS_AUTOBACKUP_SECONDS="0")

import uvicorn  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from starlette.applications import Starlette  # noqa: E402
from starlette.responses import JSONResponse, StreamingResponse  # noqa: E402
from starlette.routing import Route  # noqa: E402

from app.config import Config  # noqa: E402
from app.main import create_app  # noqa: E402
from modules.llm.ollama import OllamaLLM  # noqa: E402

BOOK = (ROOT / "tests/eval/fixtures/algorithms_notes.md").read_text(encoding="utf-8")
SEEN: list[dict] = []
SCRIPT = {"reply": "A short answer.", "done_reason": "stop"}


async def _chat(request):
    SEEN.append(await request.json())

    async def gen():
        yield json.dumps({"message": {"role": "assistant", "thinking": "hm"}, "done": False}) + "\n"
        if SCRIPT["reply"]:
            yield json.dumps({"message": {"role": "assistant", "content": SCRIPT["reply"]}, "done": False}) + "\n"
        yield json.dumps({"message": {"role": "assistant", "content": ""}, "done": True,
                          "done_reason": SCRIPT["done_reason"], "eval_count": 5, "eval_duration": 10**9}) + "\n"
    return StreamingResponse(gen(), media_type="application/x-ndjson")


async def _models(_request):
    return JSONResponse({"models": [{"name": "gpt-oss:20b", "model": "gpt-oss:20b"}]})


async def _show(_request):
    return JSONResponse({"model_info": {"general.architecture": "gptoss"}})


def start_stand_in() -> str:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(Starlette(routes=[
        Route("/api/chat", _chat, methods=["POST"]), Route("/api/tags", _models), Route("/api/ps", _models),
        Route("/api/show", _show, methods=["POST"])]), host="127.0.0.1", port=port, log_level="error"))
    threading.Thread(target=server.run, daemon=True).start()
    while not server.started:
        time.sleep(0.02)
    return f"http://127.0.0.1:{port}"


def ask(client, **body) -> dict:
    body.setdefault("role", "teacher")
    r = client.post("/api/chat/stream", json=body)
    out: dict = {"status": r.status_code, "text": ""}
    for frame in r.text.strip().split("\n\n"):
        lines = frame.split("\n")
        if len(lines) != 2 or not lines[0].startswith("event: "):
            continue
        name, data = lines[0][7:], json.loads(lines[1][6:])
        if name == "token":
            out["text"] += data["text"]
        else:
            out[name] = data
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    tmp = Path(tempfile.mkdtemp(prefix="mentoros-trace-"))
    cfg = Config(data_dir=tmp / "data", llm_mode="fixture", ui_dist=tmp / "nodist")
    app = create_app(cfg, llm=OllamaLLM(start_stand_in(), "gpt-oss:20b"))
    client = TestClient(app, base_url="http://testserver", headers={"X-MentorOS-Token": cfg.token})
    doc = client.post("/api/documents/import", files={"file": ("algorithms.md", BOOK.encode(), "text/markdown")}).json()
    found: dict[str, dict] = {}

    SCRIPT.update(reply="The previous row holds only the earlier items, so", done_reason="length")
    r = ask(client, message="Why do we look at the previous row in 0/1 knapsack?")
    found["answer_cut_off_by_length"] = {
        "events": {k: r.get(k) for k in ("done", "error")},
        "options_sent": SEEN[-1]["options"],
        "app_reports_cut_off": "length" in json.dumps([r.get("done"), r.get("error")])}

    SCRIPT.update(reply="", done_reason="length")
    r = ask(client, message="Explain recursion.")
    found["model_spent_budget_thinking"] = {"done": r.get("done"), "error": r.get("error"),
                                            "blank_answer_shown_as_success": bool(r.get("done")) and not r["text"]}

    SCRIPT.update(reply="Because row i-1 excludes item i [1].", done_reason="stop")
    first = ask(client, message="Why do we look at the previous row in 0/1 knapsack?", use_documents=True)
    sid = first["meta"]["session_id"]
    follow = ask(client, message="Why that row?", use_documents=True, session_id=sid)
    found["follow_up_keeps_topic"] = {
        "first_pages": [c["page"] for c in first["meta"]["citations"]],
        "follow_up_pages": [c["page"] for c in follow["meta"]["citations"]],
        "follow_up_top_snippet": (follow["meta"]["citations"] or [{"snippet": ""}])[0]["snippet"][:90]}

    SCRIPT.update(reply="The FFT chapter on page 412 says it is O(n log n) [7].")
    r = ask(client, message="What does the chapter on Fourier transforms say about signal length?",
            use_documents=True, source_mode="book")
    found["absent_chapter"] = {"model_was_called_with_unrelated_passages": bool(r["meta"]["citations"]),
                               "shown_text": r["text"][:200], "done": r.get("done")}

    long = "Explain this part of dynamic programming in full detail please. " * 20
    SCRIPT.update(reply=("A detailed explanation of the table. " * 60).strip())
    sid = ask(client, message=long)["meta"]["session_id"]
    for _ in range(6):
        ask(client, message=long, session_id=sid, use_documents=True)
    sent = SEEN[-1]
    chars = sum(len(m["content"]) for m in sent["messages"])
    found["context_budget"] = {"prompt_chars": chars, "approx_prompt_tokens": chars // 4,
                               "num_ctx": sent["options"]["num_ctx"], "num_predict": sent["options"].get("num_predict"),
                               "question_intact": long.strip()[:400] in sent["messages"][-1]["content"]}

    SCRIPT.update(reply="ok")
    for q in ("Stack, 2 marks", "Teach me stacks from zero", "Why did my code fail?"):
        ask(client, message=q)
        found[f"instructions::{q}"] = {"system_chars": len(SEEN[-1]["messages"][0]["content"]),
                                       "user_turn": SEEN[-1]["messages"][-1]["content"],
                                       "says_under_150_words": "under 150 words" in SEEN[-1]["messages"][0]["content"]}
    found["document"] = {k: doc[k] for k in ("title", "pages", "chunks")}
    app.state.db.close()
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(found, indent=1, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(found, indent=1, ensure_ascii=False).encode("ascii", "backslashreplace").decode())


if __name__ == "__main__":
    main()
