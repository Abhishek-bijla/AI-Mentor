"""Exercise OllamaLLM over real HTTP against a mock that speaks Ollama's /api/chat NDJSON protocol."""
import asyncio
import json
import socket
import threading
import time

import pytest
import uvicorn
from starlette.applications import Starlette
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

from modules.llm.base import GenerationQueue, LLMError
from modules.llm.ollama import OllamaLLM

RECEIVED: list[dict] = []


async def chat(request):
    body = await request.json()
    RECEIVED.append(body)
    last = body["messages"][-1]["content"]
    if last == "oom":
        return JSONResponse({"error": "model requires more system memory (13.1 GiB) than is available (6.0 GiB)"},
                            status_code=500)

    async def gen():
        yield json.dumps({"message": {"role": "assistant", "content": "", "thinking": "hmm"}, "done": False}) + "\n"
        n = 50 if last == "slow" else 3
        for i in range(n):
            await asyncio.sleep(0.05 if last == "slow" else 0)
            yield json.dumps({"message": {"role": "assistant", "content": f"w{i} "}, "done": False}) + "\n"
        yield json.dumps({"message": {"role": "assistant", "content": ""}, "done": True, "eval_count": n,
                          "eval_duration": 500_000_000, "load_duration": 2_000_000}) + "\n"

    return StreamingResponse(gen(), media_type="application/x-ndjson")


async def tags(request):
    return JSONResponse({"models": [{"name": "gpt-oss:20b", "model": "gpt-oss:20b"}]})


async def show(request):
    return JSONResponse({"model_info": {"general.architecture": "gptoss"}})


async def ps(request):
    return JSONResponse({"models": [{"name": "gpt-oss:20b", "model": "gpt-oss:20b"}]})


@pytest.fixture(scope="module")
def mock_ollama():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    app = Starlette(routes=[Route("/api/chat", chat, methods=["POST"]), Route("/api/tags", tags),
                            Route("/api/ps", ps), Route("/api/show", show, methods=["POST"])])
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error"))
    t = threading.Thread(target=server.run, daemon=True)
    t.start()
    for _ in range(100):
        if server.started:
            break
        time.sleep(0.05)
    yield f"http://127.0.0.1:{port}"
    server.should_exit = True
    t.join(timeout=5)


def collect(llm, text):
    async def go():
        out = []
        async for ch in llm.stream_chat([{"role": "user", "content": text}], think="low", num_ctx=4096):
            out.append(ch)
        return out
    return asyncio.run(go())


def test_stream_thinking_content_stats(mock_ollama):
    llm = OllamaLLM(mock_ollama, "gpt-oss:20b")
    chunks = collect(llm, "hi")
    kinds = [c.kind for c in chunks]
    assert kinds[0] == "thinking" and kinds.count("content") == 3 and kinds[-1] == "done"
    assert "".join(c.text for c in chunks if c.kind == "content") == "w0 w1 w2 "
    assert chunks[-1].stats["tokens_per_sec"] == 6.0
    body = RECEIVED[-1]
    assert body["think"] == "low" and body["options"]["num_ctx"] == 4096 and body["stream"] is True


def test_status(mock_ollama):
    st = asyncio.run(OllamaLLM(mock_ollama, "gpt-oss:20b").status())
    assert st["reachable"] and st["model_installed"] and st["loaded"]
    st2 = asyncio.run(OllamaLLM(mock_ollama, "llama9:1b").status())
    assert st2["reachable"] and not st2["model_installed"] and "ollama pull llama9:1b" in st2["detail"]


def test_oom_maps_to_useful_error(mock_ollama):
    with pytest.raises(LLMError) as e:
        collect(OllamaLLM(mock_ollama, "gpt-oss:20b"), "oom")
    assert e.value.code == "model_oom" and "context size" in e.value.message


def test_unreachable():
    with pytest.raises(LLMError) as e:
        collect(OllamaLLM("http://127.0.0.1:9", "gpt-oss:20b"), "hi")
    assert e.value.code == "model_unavailable"
    st = asyncio.run(OllamaLLM("http://127.0.0.1:9", "gpt-oss:20b").status())
    assert not st["reachable"] and "Ollama" in st["detail"]


def test_queue_serialises_and_cancels(mock_ollama):
    llm = OllamaLLM(mock_ollama, "gpt-oss:20b")
    q = GenerationQueue()
    order = []

    async def job(name, text, cancel_after=None):
        ev = q.register(name)
        if not await q.acquire(ev):
            order.append(f"{name}:cancelled-in-queue")
            return
        try:
            order.append(f"{name}:start")
            n = 0
            async for ch in llm.stream_chat([{"role": "user", "content": text}]):
                if ch.kind == "content":
                    n += 1
                    if cancel_after and n >= cancel_after:
                        q.cancel(name)
                if ev.is_set():
                    break
            order.append(f"{name}:end:{n}")
        finally:
            q.release()

    async def main():
        a = asyncio.create_task(job("a", "slow", cancel_after=5))
        await asyncio.sleep(0.01)
        b = asyncio.create_task(job("b", "hi"))
        c = asyncio.create_task(job("c", "hi"))
        await asyncio.sleep(0.02)
        q.cancel("c")  # cancelled while waiting
        await asyncio.gather(a, b, c)

    asyncio.run(main())
    assert order[0] == "a:start"
    assert order.index("a:end:5") < order.index("b:start")  # one generation at a time; a stopped early
    assert "c:cancelled-in-queue" in order and "c:start" not in order and order[-1] == "b:end:3"


@pytest.mark.parametrize("url", ["http://example.invalid:11434", "http://localhost.example.invalid:11434"])
def test_rejects_non_loopback_url(tmp_path, url):
    from app.config import Config
    with pytest.raises(ValueError, match="must point at loopback"):
        Config(data_dir=tmp_path, ollama_url=url)
