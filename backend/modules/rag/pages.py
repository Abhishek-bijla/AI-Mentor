"""Page provenance: printed page numbers, headings, edition and text quality. Physical page numbers are never guessed."""
from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from typing import Any

_ROMAN = {"i": 1, "v": 5, "x": 10, "l": 50, "c": 100}
_NUM_LINE = re.compile(r"^(?:page\s+)?(\d{1,4}|[ivxlc]{1,8})$", re.I)
_HEAD = re.compile(r"^(?:#{1,4}\s+(?P<md>.{2,100})|(?P<ch>(?:chapter|unit|module|section|appendix)\s+[\dA-Z][^\n]{0,90})"
                   r"|(?P<num>\d{1,2}(?:\.\d{1,2}){0,2}\.?\s+[A-Z][^\n]{2,80}))$", re.I)
_EDITION = re.compile(r"\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d{1,2}(?:st|nd|rd|th))\s+(?:\w+\s+)?edition\b", re.I)


@dataclass
class PageInfo:
    printed: str | None
    heading: str | None
    quality: str        # ok | poor | empty


def roman(s: str) -> int | None:
    total = last = 0
    for ch in reversed(s.lower()):
        v = _ROMAN.get(ch)
        if v is None:
            return None
        total += v if v >= last else -v
        last = max(last, v)
    return total if total else None


def quality(text: str) -> str:
    t = " ".join(text.split())
    if len(t) < 20:
        return "empty"
    odd = sum(1 for ch in t if ch == "\ufffd" or not (ch.isalnum() or ch.isspace() or ch in ".,;:!?'\"()[]{}+-*/=<>|&%#@_^~$\\`’‘“”–—•→≤≥×·°।"))
    words = t.split()
    single = sum(1 for w in words if len(w) == 1 and w.isalpha() and w.lower() not in "ai")
    mixed = sum(1 for w in words if re.search(r"[a-z]\d+[a-z]|[A-Za-z][|!$][A-Za-z]", w))
    bad = odd / len(t) > 0.12 or (len(words) > 15 and (single / len(words) > 0.45 or mixed / len(words) > 0.2))
    return "poor" if bad else "ok"


def printed_numbers(pages: list[str]) -> list[str | None]:
    """A lone number at the top or bottom of a page counts only when it advances in step with its neighbours."""
    found: list[list[tuple[str, int, bool]]] = []
    for text in pages:
        lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
        opts = []
        for ln in {*(lines[:1]), *(lines[-1:])}:
            m = _NUM_LINE.match(ln)
            if m:
                raw = m.group(1)
                n = int(raw) if raw.isdigit() else roman(raw)
                if n:
                    opts.append((raw, n, not raw.isdigit()))
        found.append(opts)
    runs = Counter((is_roman, n - i) for i, opts in enumerate(found) for _, n, is_roman in opts)
    out: list[str | None] = []
    for i, opts in enumerate(found):
        best = max(opts, key=lambda o: runs[(o[2], o[1] - i)], default=None)
        ok = best and runs[(best[2], best[1] - i)] >= (2 if best[2] else 3)
        out.append(best[0] if ok else None)
    return out


def pdf_labels(reader: Any) -> list[str] | None:
    try:
        if "/PageLabels" not in reader.trailer["/Root"]:
            return None
        return [str(x) for x in reader.page_labels]
    except Exception:  # labels are optional metadata; a broken table must not stop an import
        return None


def describe(pages: list[str], labels: list[str] | None = None) -> list[PageInfo]:
    printed: list[str | None] = list(labels) if labels and len(labels) == len(pages) else printed_numbers(pages)
    out, current = [], None
    for text, num in zip(pages, printed):
        for ln in text.splitlines():
            ln = ln.strip()
            m = _HEAD.match(ln)
            if m and not ln.endswith((".", ",", ";")):
                current = next(g for g in m.groups() if g).strip()[:100]
                break
        out.append(PageInfo(num, current, quality(text)))
    return out


def edition(pages: list[str]) -> str | None:
    for text in pages[:10]:
        if (m := _EDITION.search(text)):
            return " ".join(m.group(0).split()).capitalize()
    return None


def same_book(a: str, b: str) -> bool:
    def words(t: str) -> set[str]:
        return {w for w in re.findall(r"[a-z]{3,}", t.lower()) if w not in {"edition", "the", "and", "for", "second", "first",
                                                                             "third", "fourth", "fifth", "final", "new", "old", "copy"}}
    x, y = words(a), words(b)
    return bool(x and y) and len(x & y) / len(x | y) >= 0.6

