"""Results the app can work out itself, so the model explains a known answer instead of guessing one.

Only two kinds, and only when the message states them completely: a short program to trace, and 0/1 knapsack numbers.
Anything unclear gives no fact, and the model answers as before."""
from __future__ import annotations

import ast
import re

from ..lessons import knapsack
from ..minipy.interpreter import run

MAX_CODE = 2000
_FENCE = re.compile(r"```(?:python|py)?[ \t]*\n(.*?)```", re.S | re.I)
_END = r"(?!\d|\.\d|\s*,\s*\d)"  # the number or list is complete, and not the start of a decimal
_NUM = r"(\d{1,6})" + _END
_LIST = r"\s*(?:are|is|of|=|:)?\s*[\[(]?\s*(\d{1,6}(?:\s*(?:,|and|&|,\s*and)\s*\d{1,6})*)" + _END
_REPEATS = re.compile(r"\b(unbounded|unlimited|fraction\w*|many times|any number of times|repeat(?:ed|edly)?|reus\w+)\b", re.I)


def code_in(message: str) -> str:
    """The program in a message: a fenced block, or the longest run of lines at the end that is valid Python and prints."""
    if (m := _FENCE.search(message)):
        return m.group(1).strip()[:MAX_CODE + 1]
    lines = message.strip().splitlines()
    for start in range(len(lines)):
        for end in range(len(lines), start + 1, -1):  # at least two lines, so prose such as "ok" is not taken for code
            text = "\n".join(lines[start:end])
            try:
                tree = ast.parse(text)
            except (SyntaxError, ValueError, RecursionError, MemoryError):
                continue
            if any(isinstance(n, ast.Call) and getattr(n.func, "id", "") == "print" for n in ast.walk(tree)):
                return text.strip()
    return ""


def trace(message: str) -> str:
    code = code_in(message)
    if not code or "print" not in code or len(code) > MAX_CODE:
        return ""
    out = run(code, max_steps=20_000)
    if not out.ok or out.truncated or not out.output.strip() or len(out.output) > 400:
        return ""  # includes programs outside the safe Python subset
    return f"Running the learner's program prints exactly:\n{out.output.rstrip()}"


def _field(patterns: tuple[str, ...], texts: list[str]) -> list[int]:
    """Numbers from the newest text that states this field."""
    for t in texts:
        for p in patterns:
            if (m := re.search(p, t, re.I)):
                return [int(x) for x in re.findall(r"\d+", m.group(1))]
    return []


def knapsack_result(message: str, earlier: list[str] | None = None) -> str:
    texts = [message, *(earlier or [])]
    whole = " ".join(texts)
    if not re.search(r"\bknapsack\b|\bcapacity\b", whole, re.I) or _REPEATS.search(whole):
        return ""
    # Without the name of the problem, the message must say that items can't be repeated.
    if not re.search(r"0\s*/\s*1|\bonce\b|\bone time\b", whole, re.I):
        return ""
    w = _field((r"\bweights?" + _LIST, r"\bweigh(?:s|ing)\s+" + _NUM), texts)
    v = _field((r"\bvalues?" + _LIST,), texts)
    cap = _field((r"\bcapacity\s*(?:is|of|=|:|to)?\s*" + _NUM,), texts)
    if not w or len(w) != len(v) or len(w) > 12 or len(cap) != 1 or cap[0] > 1000 or 0 in w:
        return ""
    items = [{"w": a, "v": b} for a, b in zip(w, v)]
    best = knapsack.tables(items, cap[0])[-1][-1]
    take, left = knapsack.chosen(items, len(items), cap[0])
    return (f"0/1 knapsack, capacity {cap[0]}, items " + ", ".join(f"(weight {i['w']}, value {i['v']})" for i in items) + ". There is one copy of each item. "
            f"The best value is {best}" + (", taking " + " and ".join(f"(weight {items[i]['w']}, value {items[i]['v']})" for i in take) + f", total weight {cap[0] - left}." if take else ": no item fits."))


def known(message: str, earlier: list[str] | None = None) -> str:
    """Facts for the prompt, or an empty string. `earlier` holds the learner's previous messages, newest first."""
    return trace(message) or knapsack_result(message, earlier)
