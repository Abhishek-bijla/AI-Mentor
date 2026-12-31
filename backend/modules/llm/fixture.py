"""Deterministic FIXTURE model for tests and UI development. Never presented as real AI:
/api/health reports mode="fixture" and the UI shows a banner."""
from __future__ import annotations

import asyncio
import json
from typing import Any, AsyncIterator

from .base import Chunk, LLMError


class FixtureLLM:
    mode = "fixture"

    def __init__(self, model: str = "fixture-model", delay: float = 0.002):
        self.model = model
        self.delay = delay
        self.calls: list[dict[str, Any]] = []

    async def status(self) -> dict[str, Any]:
        return {"reachable": True, "model_installed": True, "loaded": True,
                "detail": "Fixture mode: deterministic test responses, not GPT-OSS."}

    def _answer(self, messages: list[dict[str, str]], format: dict | None) -> str:
        last = messages[-1]["content"] if messages else ""
        system = messages[0]["content"] if messages and messages[0]["role"] == "system" else ""
        if "__OOM__" in last:
            raise LLMError("model_oom", "The model ran out of memory (fixture simulation).")
        if format is not None:
            props = format.get("properties", {})
            if "questions" in props:
                return json.dumps(self._quiz(last))
            if "cards" in props:
                return json.dumps({"cards": [{"front": "What does a stack remove first?", "back": "The item added last."},
                                             {"front": "What does a queue remove first?", "back": "The item added first."},
                                             {"front": "What does a queue remove first?", "back": "A repeat that must be dropped."}]})
            if "code" in props and "expected_output" not in props:
                return json.dumps({"title": "Fixture practice", "prompt": "What does this print?",
                                   "code": "total = 0\nfor i in range(4):\n    total += i\nprint(total)"})
            return json.dumps({k: f"[fixture] {k} for this attempt." for k in props})
        role = "teacher"
        for r in ("teacher", "analyst", "examiner", "planner", "memory", "coach", "friend"):
            if f"ROLE: {r}" in system:
                role = r
        cited = " [1]" if "SOURCES:" in system else ""
        return (f"[fixture {role}] You asked: {last[:120]}. Here is a short, simple explanation "
                f"with one step at a time{cited}.")

    @staticmethod
    def _quiz(prompt: str) -> dict:
        # Extract the passage between PASSAGE markers so evidence is verbatim.
        passage = prompt.split("PASSAGE:", 1)[-1].strip()
        parts = [p.strip() for p in passage.replace("\n", " ").split(".")]
        before = prompt.split("ALREADY ASKED", 1)[1].split("PASSAGE:", 1)[0] if "ALREADY ASKED" in prompt else ""
        sentence = next((p for p in parts if len(p) >= 20 and p[:120] not in before), passage[:120])[:120]
        return {"questions": [{
            "question": "Which statement appears in the passage?",
            "options": [sentence, "None of the passage is about this.", "The passage says the opposite.",
                        "It is not mentioned."],
            "answer_index": 0,
            "evidence": sentence,
        }]}

    async def stream_chat(self, messages: list[dict[str, str]], *, think: str = "low", num_ctx: int = 4096,
                          format: dict | None = None, num_predict: int | None = None,
                          keep_alive: str = "30m", temperature: float | None = None) -> AsyncIterator[Chunk]:
        self.calls.append({"messages": messages, "think": think, "num_ctx": num_ctx, "format": format,
                           "num_predict": num_predict})
        text = self._answer(messages, format)
        slow = "__SLOW__" in (messages[-1]["content"] if messages else "")
        yield Chunk("thinking", "fixture-thinking")
        words = text.split(" ") if format is None else [text]
        for i, w in enumerate(words):
            await asyncio.sleep(0.2 if slow else self.delay)
            yield Chunk("content", w if i == 0 else " " + w)
        yield Chunk("done", stats={"tokens": len(words), "first_token_ms": 1, "total_ms": 5,
                                   "tokens_per_sec": 999.0, "load_ms": 0})
