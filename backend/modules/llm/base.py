from __future__ import annotations

import asyncio
import itertools
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Protocol


class LLMError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class Chunk:
    kind: str  # "thinking" | "content" | "done"
    text: str = ""
    stats: dict[str, Any] = field(default_factory=dict)


class LLM(Protocol):
    mode: str
    model: str

    def stream_chat(self, messages: list[dict[str, str]], *, think: str = "low", num_ctx: int = 4096,
                    format: dict | None = None, num_predict: int | None = None,
                          keep_alive: str = "30m") -> AsyncIterator[Chunk]: ...

    async def status(self) -> dict[str, Any]: ...


def map_ollama_error(text: str) -> LLMError:
    t = text.lower()
    if "memory" in t or "out of memory" in t or "oom" in t or "cuda error" in t:
        return LLMError("model_oom", "The model ran out of memory. Close other apps, lower the context size in Settings "
                                     f"(e.g. 2048), and try again. Details: {text[:200]}")
    if "not found" in t and "model" in t:
        return LLMError("model_not_installed", f"Model not installed. Run: ollama pull <model>. Details: {text[:200]}")
    return LLMError("model_error", f"The local model returned an error: {text[:300]}")


class GenerationQueue:
    """One generation at a time (plan: one loaded model, one concurrent generation), and a short queue behind it."""
    MAX_WAITING = 3

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._waiting = 0
        self._ids = itertools.count(1)
        self._cancel: dict[str, asyncio.Event] = {}
        self.busy = False

    @property
    def waiting(self) -> int:
        return self._waiting

    def register(self, request_id: str) -> asyncio.Event:
        ev = asyncio.Event()
        self._cancel[request_id] = ev
        return ev

    def cancel(self, request_id: str) -> bool:
        ev = self._cancel.get(request_id)
        if ev is None:
            return False
        ev.set()
        return True

    def cancel_all(self) -> int:
        for ev in self._cancel.values():
            ev.set()
        return len(self._cancel)

    def release_id(self, request_id: str) -> None:
        self._cancel.pop(request_id, None)

    def position(self) -> int:
        return self._waiting + (1 if self.busy else 0)

    async def acquire(self, cancel_ev: asyncio.Event) -> bool:
        """Wait for the slot. Returns False if cancelled while queued."""
        if cancel_ev.is_set():
            return False
        if self._waiting >= self.MAX_WAITING:
            raise LLMError("busy", "The tutor is still working on earlier questions. Wait for one to finish, then ask again.")
        self._waiting += 1
        acquire = asyncio.create_task(self._lock.acquire())
        stop = asyncio.create_task(cancel_ev.wait())
        claimed = False
        try:
            await asyncio.wait((acquire, stop), return_when=asyncio.FIRST_COMPLETED)
            if acquire.done() and not cancel_ev.is_set():
                self.busy = claimed = True
            return claimed
        finally:
            stop.cancel()
            if not claimed:
                if acquire.done() and not acquire.cancelled():
                    # The lock became available before cancellation was delivered.
                    self._lock.release()
                else:
                    acquire.cancel()
            self._waiting -= 1

    def release(self) -> None:
        self.busy = False
        if self._lock.locked():
            self._lock.release()
