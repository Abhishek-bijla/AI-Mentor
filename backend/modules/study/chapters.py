"""Chapters of the learner's own books, and checks that show where they stand in each one.

The model writes the questions, so the answer keys are estimates: a check never earns XP and never unlocks anything.
Whether a chapter is weak or strong is worked out here from the stored answers, never by the model."""
from __future__ import annotations

import asyncio
import json
import random
import re
from bisect import bisect_left
from datetime import timedelta
from typing import Any, Awaitable, Callable

from app.db import USER_ID, Database, iso, parse_iso, utcnow
from modules.lessons.service import LessonProblem
from modules.rag.library import validate_quiz_question
from modules.tutor import prompts

QUESTIONS = 5
TRIES_PER_CALL = 3  # one request may use the model this often before it gives up
MIN_PASSAGE = 120
AGAIN_DAYS = {"weak": 2, "unsure": 2, "good": 3, "strong": 21}
UNKNOWN = -1  # the learner chose "I don't know"

# ---------------- finding chapters ----------------
_WORDS = {w: n for n, w in enumerate("one two three four five six seven eight nine ten eleven twelve".split(), start=1)}
_NAMED = re.compile(r"^(?:#{1,4}\s+)?(chapter|unit|module|lesson|part)\s+(\d{1,3}|[ivxlc]{1,7}|" + "|".join(_WORDS) + r")\b\s*(.{0,90})$", re.I)
_MARKDOWN = re.compile(r"^(#{1,3})\s+(\S.{0,99})$")
_SECTION = re.compile(r"^(\d{1,2})\.(\d{1,2})\.?\s+[A-Z]\S*")
_WHOLE = re.compile(r"^(\d{1,2})\.?\s+([A-Z][^\n]{2,80})$")
_TOP = 8  # a chapter opens near the top of its page, a mention of it usually doesn't
Mark = tuple[int, int, str, bool]  # page, number, title, near the top


def _number(raw: str) -> int:
    if raw.isdigit():
        return int(raw)
    values = {"i": 1, "v": 5, "x": 10, "l": 50, "c": 100}
    low = raw.lower()
    if low in _WORDS:
        return _WORDS[low]
    total = last = 0
    for ch in reversed(low):
        total += values[ch] if values[ch] >= last else -values[ch]
        last = max(last, values[ch])
    return total


def _lines(text: str) -> list[str]:
    out, code = [], False
    for ln in text.splitlines():
        ln = ln.strip()
        if ln.startswith("```"):
            code = not code
        elif ln and not code:
            out.append(ln)
    return out


def _rising(marks: list[Mark]) -> list[tuple[int, str]]:
    """The longest run of rising numbers, so a mention of a later chapter doesn't count as its start."""
    by_page: dict[int, set[int]] = {}
    for p, n, _, _ in marks:
        by_page.setdefault(p, set()).add(n)
    contents = {p for p, ns in by_page.items() if len(ns) >= 3 and 2 * sum(any(n in other for q, other in by_page.items() if q > p) for n in ns) >= len(ns)}
    first: dict[int, Mark] = {}
    for m in marks:
        if m[0] not in contents and (m[1] not in first or (m[3] and not first[m[1]][3])):
            first[m[1]] = m
    found = sorted(first.values(), key=lambda m: (m[0], m[1]))
    ends: list[int] = []
    tails: list[int] = []
    back: list[int] = []
    for i, m in enumerate(found):
        k = bisect_left(ends, m[1])
        back.append(tails[k - 1] if k else -1)
        ends[k:k + 1], tails[k:k + 1] = [m[1]], [i]
    out, i = [], tails[-1] if tails else -1
    while i >= 0:
        out.append((found[i][0], found[i][2]))
        i = back[i]
    return out[::-1]


def _named(pages: list[tuple[int, list[str]]]) -> list[tuple[int, str]]:
    kinds: dict[str, list[Mark]] = {}
    for page, lines in pages:
        for i, ln in enumerate(lines):
            m = _NAMED.match(ln)
            if not m or ln.endswith((".", ",", ";")):
                continue
            kind, rest = m.group(1).capitalize(), m.group(3).strip()
            if rest and rest[0].isalpha() and not rest[0].isupper():
                continue  # "Chapter 3 shows how": a sentence, not a heading
            rest = re.sub(r"[\s.·…]*\d*$", "", rest.lstrip(" :.-–—")) if re.search(r"[.·…]{3,}\s*\d*$", rest) else rest.lstrip(" :.-–—")
            if not rest and i + 1 < len(lines) and 2 < len(lines[i + 1]) <= 80 and lines[i + 1][0].isupper() and not lines[i + 1].endswith((".", ",", ";")):
                rest = lines[i + 1]  # the title is often on its own line
            number = _number(m.group(2))
            kinds.setdefault(kind, []).append((page, number, f"{kind} {number}" + (f": {rest}" if rest else ""), i < _TOP))
    for kind in ("Chapter", "Unit", "Module", "Lesson", "Part"):
        if len(found := _rising(kinds.get(kind, []))) >= 2:
            return found
    return []


def _marked(pages: list[tuple[int, list[str]]]) -> list[tuple[int, str]]:
    heads = [(page, len(m.group(1)), m.group(2).strip("# ")) for page, lines in pages for ln in lines if (m := _MARKDOWN.match(ln))]
    for level in (1, 2, 3):
        if len(found := [(p, t) for p, n, t in heads if n == level]) >= 2:
            return found
    return []


def _numbered(pages: list[tuple[int, list[str]]]) -> list[tuple[int, str]]:
    """"3 Trees" is a chapter only when "3.1 ..." exists too. Otherwise it may be any numbered list."""
    sections = {int(m.group(1)) for _, lines in pages for ln in lines if (m := _SECTION.match(ln))}
    marks = [(page, int(m.group(1)), f"{int(m.group(1))} {m.group(2).strip()}", i < _TOP) for page, lines in pages for i, ln in enumerate(lines)
             if (m := _WHOLE.match(ln)) and int(m.group(1)) in sections and not ln.endswith((".", ",", ";"))]
    found = _rising(marks)
    return found if len(found) >= 2 else []


def split(filename: str, texts: dict[int, str], total: int) -> tuple[str, list[tuple[str, int, int]]]:
    """("headings" or "pages", [(title, first page, last page)]). Every page with text belongs to at most one chapter."""
    pages = [(p, _lines(t)) for p, t in sorted(texts.items())]
    total = max(total, *texts, 1) if texts else max(total, 1)
    starts = _named(pages) or (_marked(pages) if filename.lower().endswith((".md", ".txt")) else []) or _numbered(pages)
    merged: dict[int, list[str]] = {}
    for p, title in starts:
        merged.setdefault(p, []).append(title)
    if 2 <= len(merged) <= 150:
        begin = sorted(merged)
        out = [(" · ".join(merged[p])[:120], p, (begin[i + 1] - 1 if i + 1 < len(begin) else total)) for i, p in enumerate(begin)]
        if begin[0] > 5:
            out.insert(0, ("Opening pages", 1, begin[0] - 1))
        return "headings", out
    size = 8 if total <= 80 else 15 if total <= 300 else 25
    n = max(1, round(total / size))
    edges = [round(i * total / n) for i in range(n + 1)]
    return "pages", [(f"Pages {a + 1} to {b}" if b > a + 1 else f"Page {b}", a + 1, b) for a, b in zip(edges, edges[1:])]


# ---------------- where the learner stands ----------------
def verdict(counted: int, correct: int) -> str:
    """One mistake never makes a chapter weak, and a short check never makes it good."""
    if counted - correct >= 2:
        return "weak"
    return "good" if counted >= 4 and correct / counted >= 0.8 else "unsure"


def score(state: dict) -> tuple[int, int]:
    counted = [q for q in state["questions"] if not q.get("disputed")]
    return len(counted), sum(q["choice"] == q["answer_index"] for q in counted)


def standing(checks: list[dict]) -> dict[str, Any]:
    """From finished checks, oldest first. Strong needs a passed check on or after the day the last one asked for, without help."""
    level, due = "new", None
    for c in checks:
        v, end = verdict(*score(c["state"])), parse_iso(c["finished_at"])
        later = due is not None and parse_iso(c["started_at"]) >= due
        if v == "good" and later and not c["helped"]:
            v = "strong"
        elif v == "good" and not later and level in ("good", "strong"):
            continue  # an early repeat proves nothing new and moves no date
        level, due = v, end + timedelta(days=AGAIN_DAYS[v])
    return {"level": level, "due_at": iso(due) if due else None, "due": bool(due and utcnow() >= due)}


# ---------------- questions ----------------
_FIXED_ORDER = re.compile(r"\b(?:all|none|both|neither) of (?:the above|these|them|the options)\b|\b(?:both )?[a-d] and [a-d]\b|\babove\b", re.I)
_CONTENTS = re.compile(r"(?:\.\s?){5,}")


_LEAD = re.compile(r"^(?:according to|based on|in) (?:the|this) (?:passage|text|author|book|excerpt)(?:'s \w+)?,\s*", re.I)


def stand_alone(question: str) -> str:
    """The learner doesn't see the passage, so "According to the passage, what ..." starts at "What"."""
    q = _LEAD.sub("", question)
    return q[:1].upper() + q[1:]


def _key(text: str) -> str:
    return " ".join(re.findall(r"\w+", text.lower()))


def same_question(a: dict, b: dict) -> bool:
    return _key(a["question"]) == _key(b["question"]) and _key(a["options"][a["answer_index"]]) == _key(b["options"][b["answer_index"]])


def ask_for(passage: str, asked: list[dict]) -> list[dict[str, str]]:
    before = "".join(f"\n- {q['question'][:160]} (answer: {q['options'][q['answer_index']][:120]})" for q in asked[-6:])
    return [{"role": "system", "content": prompts.BASE}, {"role": "user", "content": (
        "YOUR TASK THIS TURN: write ONE multiple-choice question that checks whether a student understood the passage below. The student answers "
        "without seeing the passage, so the question must make sense alone: name the topic and never write 'the passage', 'the text', 'the author' or 'the example'. "
        "Ask about an idea that matters, not about a page number, a name in a list or an exact wording. Give exactly 4 different options of similar length and the "
        "index (0-3) of the only correct one. The wrong options must be believable but clearly wrong. 'evidence' must be one sentence copied word for word from the "
        "passage that proves the answer, and the correct option should reuse its key words. Write in the language of the passage. Reply ONLY with JSON: "
        "{\"questions\": [{\"question\": str, \"options\": [str,str,str,str], \"answer_index\": int, \"evidence\": str}]}"
        + (f"\n\nALREADY ASKED (ask about something else):{before}" if before else "") + "\n\nPASSAGE:\n" + passage[:1800])}]


def _pool(fresh: list[str], used: list[str]) -> list[str]:
    """Passages in the order to try them: new ones spread over the chapter first, then ones asked about before,
    then all of them again. A short chapter asks about each passage up to four times."""
    step = max(1, len(fresh) // QUESTIONS)
    spread = fresh[::step][:QUESTIONS]
    order = spread + [c for c in fresh if c not in spread] + used
    return (order * 4)[:2 * QUESTIONS]


class Chapters:
    def __init__(self, db: Database):
        self.db = db
        self._writing: dict[int, asyncio.Lock] = {}

    # ---- chapters ----
    def _make(self, doc: Any) -> None:
        texts: dict[int, str] = {}
        for r in self.db.q("SELECT page, text FROM chunks WHERE document_id=? ORDER BY page, idx", (doc["id"],)):
            texts[r["page"]] = texts[r["page"]] + "\n" + r["text"] if r["page"] in texts else r["text"]
        if not texts:
            return
        source, found = split(doc["filename"], texts, doc["pages"])
        with self.db.tx() as c:
            c.executemany("INSERT OR IGNORE INTO book_chapters (document_id,position,title,first_page,last_page,source) VALUES (?,?,?,?,?,?)",
                          [(doc["id"], i, t, a, b, source) for i, (t, a, b) in enumerate(found)])

    def _finished(self, where: str, params: tuple) -> dict[int, list[dict]]:
        out: dict[int, list[dict]] = {}
        for r in self.db.q("SELECT k.* FROM chapter_checks k JOIN book_chapters b ON b.id=k.chapter_id WHERE k.user_id=? AND k.finished_at IS NOT NULL "
                           f"AND {where} ORDER BY k.finished_at, k.id", (USER_ID, *params)):
            out.setdefault(r["chapter_id"], []).append({**dict(r), "state": json.loads(r["state_json"])})
        return out

    def _views(self, where: str, params: tuple) -> list[dict[str, Any]]:
        done = self._finished(where, params)
        open_ids = {r["chapter_id"]: r["id"] for r in self.db.q("SELECT id, chapter_id FROM chapter_checks WHERE user_id=? AND finished_at IS NULL", (USER_ID,))}
        out = []
        for r in self.db.q("SELECT b.*, d.title AS book, (SELECT COUNT(*) FROM chunks c WHERE c.document_id=b.document_id AND c.page BETWEEN b.first_page AND b.last_page "
                           f"AND length(c.text)>{MIN_PASSAGE}) AS passages FROM book_chapters b JOIN documents d ON d.id=b.document_id WHERE {where} "
                           "ORDER BY d.created_at DESC, d.id, b.position", params):
            checks = done.get(r["id"], [])
            last = checks[-1] if checks else None
            counted, correct = score(last["state"]) if last else (0, 0)
            out.append({"id": r["id"], "document_id": r["document_id"], "book": r["book"], "title": r["title"], "first_page": r["first_page"],
                        "last_page": r["last_page"], "can_check": r["passages"] > 0, **standing(checks), "checks": len(checks), "counted": counted,
                        "correct": correct, "helped": bool(last and last["helped"]), "missed": self._missed(last["state"]) if last else [],
                        "open_check": open_ids.get(r["id"])})
        return out

    @staticmethod
    def _missed(state: dict) -> list[int]:
        return sorted({q["page"] for q in state["questions"] if q["choice"] != q["answer_index"] and not q.get("disputed")})

    def book(self, doc_id: str) -> dict[str, Any]:
        doc = self.db.q1("SELECT * FROM documents WHERE id=?", (doc_id,))
        if not doc:
            raise LessonProblem(404, "not_found", "Document not found")
        if not self.db.q1("SELECT 1 FROM book_chapters WHERE document_id=?", (doc_id,)):
            self._make(doc)
        source = self.db.q1("SELECT source FROM book_chapters WHERE document_id=? LIMIT 1", (doc_id,))
        return {"document_id": doc_id, "title": doc["title"], "found_by": source[0] if source else "pages", "chapters": self._views("b.document_id=?", (doc_id,))}

    def checked(self) -> list[dict[str, Any]]:
        """Chapters of every book that have at least one finished check."""
        return [c for c in self._views("b.id IN (SELECT chapter_id FROM chapter_checks WHERE finished_at IS NOT NULL)", ())]

    def history(self) -> list[tuple[dict[str, Any], list[dict]]]:
        """Every checked chapter with its finished checks, oldest first."""
        done = self._finished("1=1", ())
        return [(c, done[c["id"]]) for c in self.checked()]

    def one(self, chapter_id: int) -> dict[str, Any]:
        if not (found := self._views("b.id=?", (chapter_id,))):
            raise LessonProblem(404, "not_found", "Chapter not found")
        return found[0]

    def some(self, ids: list[int]) -> list[dict[str, Any]]:
        ids = list(dict.fromkeys(ids))
        return self._views(f"b.id IN ({','.join('?' * len(ids))})", tuple(ids))

    def rename(self, chapter_id: int, title: str) -> dict[str, Any]:
        title = " ".join(title.split())
        if not title:
            raise LessonProblem(422, "empty_title", "Give the chapter a name.")
        self.db.x("UPDATE book_chapters SET title=? WHERE id=?", (title, chapter_id))
        return self.one(chapter_id)

    # ---- checks ----
    def _check(self, check_id: int) -> tuple[Any, dict]:
        r = self.db.q1("SELECT * FROM chapter_checks WHERE id=? AND user_id=?", (check_id, USER_ID))
        if not r:
            raise LessonProblem(404, "not_found", "This check no longer exists.")
        return r, json.loads(r["state_json"])

    def _open(self, check_id: int) -> tuple[Any, dict]:
        r, st = self._check(check_id)
        if r["finished_at"]:
            raise LessonProblem(409, "check_over", "This check is already finished.")
        return r, st

    def _save(self, check_id: int, st: dict) -> None:
        self.db.x("UPDATE chapter_checks SET state_json=? WHERE id=?", (json.dumps(st, ensure_ascii=False), check_id))

    def start(self, chapter_id: int) -> dict[str, Any]:
        """A new check, or the one that is still open."""
        ch = self.one(chapter_id)
        if ch["open_check"]:
            return self.check(ch["open_check"])
        rows = [r for r in self.db.q("SELECT c.id, c.text, p.quality FROM chunks c LEFT JOIN document_pages p ON p.document_id=c.document_id AND p.page=c.page "
                                     "WHERE c.document_id=? AND c.page BETWEEN ? AND ? AND length(c.text)>? ORDER BY c.page, c.idx",
                                     (ch["document_id"], ch["first_page"], ch["last_page"], MIN_PASSAGE))]
        clean = [r["id"] for r in rows if r["quality"] != "poor" and len(_CONTENTS.findall(r["text"])) < 3] or [r["id"] for r in rows]
        if not clean:
            raise LessonProblem(422, "no_text", "These pages have too little readable text to ask about.")
        used = {q["chunk_id"] for q in self._asked(chapter_id)}
        st = {"planned": QUESTIONS, "pool": _pool([c for c in clean if c not in used], [c for c in clean if c in used]), "questions": []}
        later = bool(ch["due"])
        cid = self.db.x("INSERT INTO chapter_checks (user_id,chapter_id,started_at,later,helped,state_json) VALUES (?,?,?,?,0,?)",
                        (USER_ID, chapter_id, iso(utcnow()), int(later), json.dumps(st))).lastrowid
        return self.check(cid)

    def _asked(self, chapter_id: int) -> list[dict]:
        return [q for c in self._finished("b.id=?", (chapter_id,)).get(chapter_id, []) for q in c["state"]["questions"]]

    async def write(self, check_id: int, generate: Callable[[list[dict[str, str]]], Awaitable[Any]]) -> dict[str, Any]:
        """Add the next question. The model may be slow, so the stored check is read again before anything is saved."""
        async with self._writing.setdefault(check_id, asyncio.Lock()):
            for _ in range(TRIES_PER_CALL):
                r, st = self._open(check_id)
                if len(st["questions"]) >= st["planned"] or not st["pool"]:
                    break
                chunk_id = st["pool"][0]
                ch = self.db.q1("SELECT id, page, text FROM chunks WHERE id=?", (chunk_id,))
                asked = self._asked(r["chapter_id"]) + st["questions"]
                q = None
                if ch:
                    try:
                        data = await generate(ask_for(ch["text"], [a for a in asked if a["chunk_id"] == chunk_id] or st["questions"]))
                    except ValueError:  # an answer that isn't JSON; a missing or stopped model is not caught here
                        data = None
                    found = data.get("questions") if isinstance(data, dict) else None
                    q = validate_quiz_question(found[0], ch["text"]) if isinstance(found, list) and found and isinstance(found[0], dict) else None
                    if q:
                        q["question"] = stand_alone(q["question"])
                    if q and any(same_question(q, a) for a in asked):
                        q = None
                _, st = self._open(check_id)
                if st["pool"] and st["pool"][0] == chunk_id:
                    st["pool"].pop(0)
                if q:
                    if not any(_FIXED_ORDER.search(o) for o in q["options"]):  # models like to put the right answer first
                        right = q["options"][q["answer_index"]]
                        random.shuffle(q["options"])
                        q["answer_index"] = q["options"].index(right)
                    st["questions"].append({**q, "chunk_id": ch["id"], "page": ch["page"], "choice": None})
                self._save(check_id, st)
                if q:
                    break
            else:
                if self._open(check_id)[1]["pool"]:
                    raise LessonProblem(502, "no_question", "The model did not write a usable question this time. Try again.")
            _, st = self._open(check_id)
            if not st["pool"] and not st["questions"]:
                raise LessonProblem(502, "no_question", "No usable question could be written from these pages. Stop this check and try another chapter.")
        return self.check(check_id)

    def check(self, check_id: int) -> dict[str, Any]:
        r, st = self._check(check_id)
        done = r["finished_at"] is not None
        ch = self.one(r["chapter_id"])
        shown = []
        for q in st["questions"]:
            out = {"question": q["question"], "options": q["options"], "choice": q["choice"]}
            if done:  # the answers stay on the server until the end
                out |= {"answer_index": q["answer_index"], "correct": q["choice"] == q["answer_index"], "evidence": q["evidence"], "page": q["page"],
                        "disputed": bool(q.get("disputed"))}
            shown.append(out)
        counted, correct = score(st) if done else (0, 0)
        planned = st["planned"] if st["pool"] else min(st["planned"], len(st["questions"]))
        return {"id": r["id"], "chapter": ch, "later": bool(r["later"]), "started_at": r["started_at"], "finished_at": r["finished_at"], "helped": bool(r["helped"]),
                "planned": planned, "questions": shown, "counted": counted, "correct": correct, "missed": self._missed(st) if done else []}

    def answer(self, check_id: int, index: int, choice: int) -> dict[str, Any]:
        with self.db.tx():
            _, st = self._open(check_id)
            if not 0 <= index < len(st["questions"]) or not (choice == UNKNOWN or 0 <= choice < len(st["questions"][index]["options"])):
                raise LessonProblem(422, "no_such_answer", "That question or answer doesn't exist.")
            st["questions"][index]["choice"] = choice
            self._save(check_id, st)
        return self.check(check_id)

    def finish(self, check_id: int) -> dict[str, Any]:
        with self.db.tx():
            r, st = self._check(check_id)
            if not r["finished_at"]:
                left = st["planned"] - len(st["questions"]) if st["pool"] else 0
                if left > 0 or not st["questions"] or any(q["choice"] is None for q in st["questions"]):
                    raise LessonProblem(409, "not_answered", "Answer every question first. Choose “I don't know” if you are not sure.")
                now = iso(utcnow())
                asked = self.db.q1("SELECT 1 FROM messages WHERE role='user' AND created_at BETWEEN ? AND ?", (r["started_at"], now))
                self.db.x("UPDATE chapter_checks SET finished_at=?, helped=? WHERE id=?", (now, int(bool(r["helped"] or asked)), check_id))
        self._writing.pop(check_id, None)
        return self.check(check_id)

    def dispute(self, check_id: int, index: int, wrong: bool) -> dict[str, Any]:
        """The learner says a question or its answer key is wrong. It stops counting, for or against them."""
        with self.db.tx():
            r, st = self._check(check_id)
            if not r["finished_at"]:
                raise LessonProblem(409, "not_finished", "Finish the check first.")
            if not 0 <= index < len(st["questions"]):
                raise LessonProblem(422, "no_such_answer", "That question doesn't exist.")
            st["questions"][index]["disputed"] = wrong
            self._save(check_id, st)
        return self.check(check_id)

    def stop(self, check_id: int) -> None:
        self._open(check_id)
        self.db.x("DELETE FROM chapter_checks WHERE id=? AND finished_at IS NULL", (check_id,))

    def book_opened(self, doc_id: str | None = None) -> None:
        """The learner read or searched the book. If a check on it is open, its answers no longer show unaided work."""
        self.db.x("UPDATE chapter_checks SET helped=1 WHERE finished_at IS NULL AND helped=0 AND chapter_id IN "
                  "(SELECT id FROM book_chapters WHERE ? IS NULL OR document_id=?)", (doc_id, doc_id))
