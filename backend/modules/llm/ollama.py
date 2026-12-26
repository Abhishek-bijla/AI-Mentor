"""Bridge to a local Ollama server (loopback only). Streams /api/chat NDJSON."""
from __future__ import annotations

import asyncio
import json
import random
import time
from typing import Any, AsyncIterator

import httpx

from .base import Chunk, LLMError, map_ollama_error


class Breaker:
    """After 3 failed connections in a row, answer "not running" at once for a while instead of trying again each time.
    The health check keeps looking, so the pause ends as soon as Ollama is back."""
    LIMIT, PAUSE = 3, 15.0

    def __init__(self) -> None:
        self.failures, self.until = 0, 0.0

    @property
    def open(self) -> bool:
        return time.monotonic() < self.until

    def ok(self) -> None:
        self.failures, self.until = 0, 0.0

    def fail(self) -> None:
        self.failures += 1
        if self.failures >= self.LIMIT:
            self.until = time.monotonic() + self.PAUSE


NOT_RUNNING = "Cannot reach Ollama on 127.0.0.1:11434. Start Ollama and retry."


class OllamaLLM:
    mode = "ollama"

    def __init__(self, base_url: str, model: str, *, first_token_timeout: float = 300, total_timeout: float = 900):
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.first_token_timeout = first_token_timeout
        self.total_timeout = total_timeout
        self.breaker = Breaker()

    def _supports_think_level(self) -> bool:
        return "gpt-oss" in self.model

    async def status(self) -> dict[str, Any]:
        out = {"reachable": False, "model_installed": False, "loaded": False, "detail": None}
        try:
            async with httpx.AsyncClient(timeout=3.0, trust_env=False) as c:
                tags_response, ps_response = await asyncio.gather(
                    c.get(f"{self.base_url}/api/tags"),
                    c.get(f"{self.base_url}/api/ps"),
                    return_exceptions=True,
                )
                if isinstance(tags_response, BaseException):
                    raise tags_response
                tags = tags_response.raise_for_status().json()
                out["reachable"] = True
                self.breaker.ok()
                names = {m.get("name") for m in tags.get("models", [])} | {m.get("model") for m in tags.get("models", [])}
                out["model_installed"] = self.model in names or f"{self.model}:latest" in names
                try:
                    if isinstance(ps_response, BaseException):
                        raise ps_response
                    ps = ps_response.raise_for_status().json()
                    out["loaded"] = any(m.get("name") == self.model or m.get("model") == self.model
                                        for m in ps.get("models", []))
                except Exception:
                    pass
        except Exception:
            out["detail"] = ("Ollama is not running on 127.0.0.1:11434. Start the Ollama app (or run 'ollama serve') "
                             "and make sure the model is pulled.")
            return out
        if not out["model_installed"]:
            out["detail"] = f"Model '{self.model}' is not installed. Run: ollama pull {self.model}"
        return out

    async def _require_local_model(self, client: httpx.AsyncClient) -> None:
        # Ollama can forward an installed alias to a remote model. Check before sending learner text.
        for attempt in range(3):  # nothing has been sent yet, so a short wait and another try is safe
            try:
                response = await client.post(f"{self.base_url}/api/show", json={"model": self.model}, timeout=5.0)
                break
            except (httpx.ConnectError, httpx.ConnectTimeout, httpx.RemoteProtocolError):
                if attempt == 2:
                    raise
                await asyncio.sleep(0.2 * 2 ** attempt * random.uniform(0.5, 1.5))
        if response.status_code == 404:
            raise LLMError("model_not_installed", "Install the specified local model in Ollama, then retry.")
        if response.status_code == 200:
            try:
                info = response.json()
            except ValueError:
                info = None
            if (isinstance(info, dict) and info.get("model_info")
                    and not info.get("remote_model") and not info.get("remote_host")):
                return
        raise LLMError("model_unavailable", "Ollama could not verify a local model. Choose an installed local model.")

    async def stream_chat(self, messages: list[dict[str, str]], *, think: str = "low", num_ctx: int = 4096,
                          format: dict | None = None, num_predict: int | None = None,
                          keep_alive: str = "30m", temperature: float | None = None) -> AsyncIterator[Chunk]:
        body: dict[str, Any] = {
            "model": self.model, "messages": messages, "stream": True,
            "options": {"num_ctx": int(num_ctx)}, "keep_alive": keep_alive,
        }
        if num_predict:
            body["options"]["num_predict"] = int(num_predict)
        if temperature is not None:  # the model's own default of 1 makes more slips in small calculations
            body["options"]["temperature"] = temperature
        if self._supports_think_level():
            body["think"] = think
        if format is not None:
            body["format"] = format
        if self.breaker.open:
            raise LLMError("model_unavailable", NOT_RUNNING)
        timeout = httpx.Timeout(connect=5.0, read=self.first_token_timeout, write=30.0, pool=5.0)
        started = time.monotonic()
        first_token_at: float | None = None
        tokens = 0
        try:
            async with httpx.AsyncClient(timeout=timeout, trust_env=False) as c:
                await self._require_local_model(c)
                self.breaker.ok()
                async with c.stream("POST", f"{self.base_url}/api/chat", json=body) as resp:
                    if resp.status_code != 200:
                        raw = (await resp.aread()).decode("utf-8", "replace")
                        try:
                            raw = json.loads(raw).get("error", raw)
                        except Exception:
                            pass
                        raise map_ollama_error(raw)
                    async for line in resp.aiter_lines():
                        if time.monotonic() - started > self.total_timeout:
                            raise LLMError("model_timeout", "Generation took too long and was stopped.")
                        if not line.strip():
                            continue
                        try:
                            obj = json.loads(line)
                        except json.JSONDecodeError:
                            continue
                        if "error" in obj:
                            raise map_ollama_error(str(obj["error"]))
                        msg = obj.get("message") or {}
                        if msg.get("thinking"):
                            yield Chunk("thinking", msg["thinking"])
                        if msg.get("content"):
                            if first_token_at is None:
                                first_token_at = time.monotonic()
                            tokens += 1
                            yield Chunk("content", msg["content"])
                        if obj.get("done"):
                            total = time.monotonic() - started
                            ev_count = obj.get("eval_count") or tokens
                            ev_dur = (obj.get("eval_duration") or 0) / 1e9
                            yield Chunk("done", stats={
                                "tokens": ev_count,
                                "first_token_ms": int(((first_token_at or time.monotonic()) - started) * 1000),
                                "total_ms": int(total * 1000),
                                "tokens_per_sec": round(ev_count / ev_dur, 2) if ev_dur else
                                round(ev_count / max(total, 1e-6), 2),
                                "load_ms": int((obj.get("load_duration") or 0) / 1e6),
                                "prompt_tokens": int(obj.get("prompt_eval_count") or 0),
                                "finish_reason": obj.get("done_reason") or "stop",
                            })
                            return
                    raise LLMError("model_error", "The model stopped before it finished replying. Try again.")
        except (httpx.ConnectError, httpx.ConnectTimeout):
            self.breaker.fail()
            raise LLMError("model_unavailable", NOT_RUNNING)
        except httpx.ReadTimeout:
            raise LLMError("model_timeout", "The model did not respond in time (it may still be loading). Retry shortly.")
        except httpx.RequestError:
            raise LLMError("model_error", "The connection to the local model was interrupted. Try again.")
