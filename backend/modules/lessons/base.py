"""What every interactive subject module provides. The shared lesson service and the tutor only use this interface, so
adding a topic never adds a branch to either of them."""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

EN, HI = "en", "hi"  # hi = Hinglish in Roman letters


class InputError(ValueError):
    """Shown to the learner as written."""


@dataclass
class Suspect:
    """A specific wrong rule that would produce the learner's answer."""
    id: str
    ask: str      # neutral question that confirms or rules it out
    say: str      # what to change, once confirmed


@dataclass
class Grade:
    correct: bool
    right: str = ""                   # what the learner got right
    change: str = ""                  # what needs to change (only when the evidence supports it)
    known: Suspect | None = None      # supported by the learner's own working
    suspects: list[Suspect] = field(default_factory=list)  # fit the number, but reasoning is unknown
    ask: str = ""                     # one focused question when nothing specific fits


def pick(lang: str, en: str, hi: str) -> str:
    return hi if lang == HI else en


def whole(value: Any, name: str, lo: int, hi: int) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != int(value):
        raise InputError(f"{name} must be a whole number.")
    if not lo <= value <= hi:
        raise InputError(f"{name} must be between {lo} and {hi}.")
    return int(value)


def number_or_none(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if abs(out) < 1e9 else None


def fmt(x: float) -> str:
    return str(int(x)) if x == int(x) else f"{x:.4f}".rstrip("0").rstrip(".")


class Subject:
    """Base class. `build` is the single calculation behind the answer, the highlighted elements and the text."""
    id = ""
    title = ""
    concept = ""
    objective = ""
    field_name = ""                      # e.g. "Algorithms"
    keywords: tuple[str, ...] = ()       # used to offer the lesson for a matching question
    renderer = ""

    def defaults(self) -> dict[str, Any]: raise NotImplementedError
    def clean(self, raw: dict[str, Any]) -> dict[str, Any]: raise NotImplementedError
    def build(self, inputs: dict, lang: str = EN) -> list[dict[str, Any]]: raise NotImplementedError
    def controls(self, inputs: dict) -> list[dict[str, Any]]: return []  # for the shared "panels" renderer
    def start_step(self, inputs: dict) -> int: return 0
    def opening(self, lang: str) -> str: raise NotImplementedError
    def exam(self, lang: str) -> str: raise NotImplementedError
    def question(self, inputs: dict, lang: str) -> dict[str, Any]: raise NotImplementedError
    def grade(self, inputs: dict, response: dict, lang: str) -> Grade: raise NotImplementedError
    def hints(self, inputs: dict, lang: str) -> list[str]: raise NotImplementedError
    def fresh(self, rng, first: bool) -> dict[str, Any]: raise NotImplementedError
    def context(self, inputs: dict, step: int) -> str: raise NotImplementedError

    def key(self, inputs: dict) -> str:
        return json.dumps(inputs, sort_keys=True, separators=(",", ":"))
