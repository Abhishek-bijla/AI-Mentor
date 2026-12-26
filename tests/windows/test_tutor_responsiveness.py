import asyncio
import json

import httpx
import pytest

from modules.llm.base import Chunk, GenerationQueue
from modules.llm.fixture import FixtureLLM


class GatedFixtureLLM(FixtureLLM):
    def __init__(self, partial):
        super().__init__(delay=0)
        self.partial = partial
        self.waiting_for_model = asyncio.Event()
        self.allow_model_output = asyncio.Event()
        self.closed = asyncio.Event()

    async def stream_chat(self, messages, **kwargs):
        if not messages[-1]["content"].startswith("Block model output"):
            async for chunk in super().stream_chat(messages, **kwargs):
                yield chunk
            return
        try:
            if self.partial:
                yield Chunk("content", self.partial)
            self.waiting_for_model.set()
            await self.allow_model_output.wait()
            yield Chunk("content", "Late answer")
        finally:
            self.closed.set()


def sse_events(body):
    events = []
    for frame in body.decode().strip().split("\n\n"):
        event, data = frame.splitlines()
        events.append((event.removeprefix("event: "), json.loads(data.removeprefix("data: "))))
    return events


@pytest.mark.asyncio
@pytest.mark.parametrize("partial", ["", "Partial answer"], ids=["before-token", "after-token"])
async def test_chat_cancel_releases_generation_during_model_silence(make_client, partial):
    model = GatedFixtureLLM(partial)
    _, app = make_client(llm=model)
    headers = [(b"host", b"testserver"), (b"content-type", b"application/json"),
               (b"x-mentoros-token", app.state.cfg.token.encode())]
    incoming = asyncio.Queue()
    body = json.dumps({"message": "Block model output", "role": "teacher", "use_documents": False})
    incoming.put_nowait({"type": "http.request", "body": body.encode(), "more_body": False})
    sent_bodies = []

    async def capture(message):
        if message["type"] == "http.response.body":
            sent_bodies.append(message.get("body", b""))

    # Drive the streaming request through ASGI so frames are available before the response ends.
    scope = {
        "type": "http", "asgi": {"version": "3.0", "spec_version": "2.3"}, "http_version": "1.1",
        "method": "POST", "scheme": "http", "path": "/api/chat/stream", "query_string": b"",
        "headers": headers, "server": ("testserver", 80), "client": ("127.0.0.1", 5000),
    }
    stream = asyncio.create_task(app(scope, incoming.get, capture))
    try:
        async with asyncio.timeout(5), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver",
            headers={"X-MentorOS-Token": app.state.cfg.token},
        ) as client:
            await model.waiting_for_model.wait()
            name, meta = sse_events(b"".join(sent_bodies))[0]
            assert name == "meta"
            cancel = await client.post(f"/api/chat/cancel/{meta['request_id']}")
            assert cancel.json() == {"cancelled": True}

            await asyncio.shield(stream)
            assert model.closed.is_set()
            assert not model.allow_model_output.is_set()
            events = sse_events(b"".join(sent_bodies))
            assert [event["text"] for name, event in events if name == "token"] == (
                [partial] if partial else []
            )
            terminal, payload = events[-1]
            assert terminal == "error"
            assert payload["code"] == "cancelled"

            if partial:
                history = await client.get(f"/api/chat/sessions/{meta['session_id']}/messages")
                assert [message["content"] for message in history.json()
                        if message["role"] == "assistant"] == [f"{partial}\n\n*(stopped)*"]

            successor = await client.post(
                "/api/chat/stream", json={"message": "Follow-up", "role": "teacher", "use_documents": False},
            )
            assert sse_events(successor.content)[-1][0] == "done"
    finally:
        model.allow_model_output.set()
        stream.cancel()
        await asyncio.gather(stream, return_exceptions=True)


@pytest.mark.asyncio
async def test_disconnected_queued_request_does_not_reserve_next_slot():
    queue = GenerationQueue()
    async with asyncio.timeout(5):
        assert await queue.acquire(asyncio.Event())
        try:
            waiter = asyncio.create_task(queue.acquire(asyncio.Event()))
            while queue.waiting == 0:
                await asyncio.sleep(0)
            waiter.cancel()
            with pytest.raises(asyncio.CancelledError):
                await waiter
        finally:
            queue.release()
        assert await queue.acquire(asyncio.Event())
        queue.release()
        assert not queue.busy and queue.waiting == 0
