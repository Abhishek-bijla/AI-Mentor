import asyncio

import httpx
import pytest

from app.config import Config
from modules.llm.base import LLMError
from modules.llm.ollama import OllamaLLM


def test_private_responses_are_not_cacheable(client):
    with client.stream("POST", "/api/chat/stream", json={"message": "fixture tutor question"}) as response:
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
    denied = client.get("/api/data/export", headers={"X-MentorOS-Token": "invalid"})
    assert denied.status_code == 401
    assert denied.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("dist_name,profile_name", [("profile", "profile"), (".", "profile"), ("profile/dist", "profile")])
def test_profile_never_overlaps_static_ui(tmp_path, dist_name, profile_name):
    with pytest.raises(ValueError, match="UI and private data directories must be separate"):
        Config(data_dir=tmp_path / profile_name, ui_dist=tmp_path / dist_name, llm_mode="fixture")


@pytest.mark.parametrize("model_metadata", [{"remote_model": "remote"}, {"remote_host": "https://example.invalid"}, []])
def test_unverified_model_never_receives_messages(monkeypatch, model_metadata):
    real_client = httpx.AsyncClient
    received = []

    def handle(request):
        received.append((request.url.path, request.content))
        if request.url.path == "/api/show":
            return httpx.Response(200, json=model_metadata)
        return httpx.Response(500, json={"error": "unexpected prompt delivery"})

    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real_client(transport=httpx.MockTransport(handle), **kw))

    async def generate():
        llm = OllamaLLM("http://127.0.0.1:11434", "local-alias")
        return [chunk async for chunk in llm.stream_chat([{"role": "user", "content": "synthetic private text"}])]

    with pytest.raises(LLMError, match="local model"):
        asyncio.run(generate())
    assert [path for path, _ in received] == ["/api/show"]
    assert b"synthetic private text" not in received[0][1]


@pytest.mark.parametrize("name", ["gpt-oss:20b-cloud", "gpt-oss:cloud", "ollama.com/library/gpt-oss:20b"])
def test_remote_model_names_are_rejected(tmp_path, name):
    with pytest.raises(ValueError, match="local model"):
        Config(data_dir=tmp_path / "data", model=name)
