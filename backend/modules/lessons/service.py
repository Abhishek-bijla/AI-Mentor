"""Lesson state, evidence and follow-up reviews for every subject module.

Evidence is recorded in four separate kinds and never inferred from reading or confidence:
  exposure    the learner opened the lesson          reviewed     the full solution was shown
  assisted    solved after a hint, a retry or help   independent  a fresh problem solved unaided first time
  recall      a due review solved unaided at least a day after independent success"""
from __future__ import annotations

import json
import random
import re
from datetime import timedelta
from typing import Any

from app.db import USER_ID, Database, iso, parse_iso, utcnow

from .base import EN, HI, InputError, Subject, pick
from .knapsack import Knapsack
from .references import References
from .traces import Descent, Joins, Pipeline, Recursion, Traversal
from .transform2d import Transform2D

STATE_VERSION = 1
SUBJECTS: dict[str, Subject] = {s.id: s for s in (Knapsack(), References(), Transform2D(), Recursion(), Traversal(), Pipeline(), Joins(), Descent())}
INTERVALS = [1, 3, 7, 14, 30]  # days
MODES = ("learn", "practice", "exam")
DEPTHS = ("simple", "normal", "deep")


class LessonProblem(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


class Lessons:
    def __init__(self, db: Database, subjects: dict[str, Subject] | None = None):
        self.db = db
        self.subjects = SUBJECTS if subjects is None else subjects

    # ---------------- state ----------------
    def _subject(self, lesson_id: str) -> Subject:
        if lesson_id not in self.subjects:
            raise LessonProblem(404, "not_found", "That lesson doesn't exist.")
        return self.subjects[lesson_id]

    def _language(self) -> str:
        return HI if self.db.get_setting("language", "auto") in ("hinglish", "hindi") else EN

    def _new(self, s: Subject) -> dict[str, Any]:
        inputs = s.clean(s.defaults())
        return {"v": STATE_VERSION, "lesson_id": s.id, "concept": s.concept, "objective": s.objective,
                "language": self._language(), "mode": "learn", "depth": "normal", "inputs": inputs,
                "step": s.start_step(inputs), "predicted": {}, "problem": None, "seen": [], "count": 0, "draft": {},
                "question_draft": "", "evidence": [], "session_id": None, "pane": "lesson"}

    def _load(self, c, s: Subject) -> dict[str, Any] | None:
        r = c.execute("SELECT version, state_json FROM lesson_state WHERE user_id=? AND lesson_id=?", (USER_ID, s.id)).fetchone()
        if r is None:
            return None
        try:
            st = {**self._new(s), **json.loads(r["state_json"])}
            if r["version"] != STATE_VERSION:
                raise ValueError("unknown state version")
            st["inputs"] = s.clean(st["inputs"])
            if st["problem"]:
                st["problem"]["inputs"] = s.clean(st["problem"]["inputs"])
            st["step"] = min(max(int(st["step"]), 0), len(s.build(st["inputs"])) - 1)
            return st
        except (ValueError, TypeError, KeyError, InputError):
            # Keep the unreadable record for recovery and start the lesson cleanly.
            c.execute("INSERT INTO lesson_state_recovery (user_id,lesson_id,state_json,saved_at) VALUES (?,?,?,?)",
                      (USER_ID, s.id, r["state_json"], iso(utcnow())))
            return {**self._new(s), "recovered": True}

    @staticmethod
    def _save(c, st: dict[str, Any]) -> None:
        c.execute("INSERT INTO lesson_state (user_id,lesson_id,version,state_json,updated_at) VALUES (?,?,?,?,?) "
                  "ON CONFLICT(user_id,lesson_id) DO UPDATE SET version=excluded.version, state_json=excluded.state_json, "
                  "updated_at=excluded.updated_at",
                  (USER_ID, st["lesson_id"], STATE_VERSION, json.dumps(st, ensure_ascii=False), iso(utcnow())))

    # ---------------- evidence ----------------
    @staticmethod
    def _evidence(c, st, kind: str, key: str, first_error: str | None = None) -> bool:
        return c.execute("INSERT OR IGNORE INTO lesson_evidence (user_id,lesson_id,kind,problem_key,first_error,created_at) "
                         "VALUES (?,?,?,?,?,?)", (USER_ID, st["lesson_id"], kind, key, first_error, iso(utcnow()))).rowcount > 0

    @staticmethod
    def _schedule(c, lesson_id: str, index: int, reason: str) -> str:
        index = min(index, len(INTERVALS) - 1)
        due = iso(utcnow() + timedelta(days=INTERVALS[index]))
        c.execute("UPDATE lesson_reviews SET status='replaced', completed_at=? WHERE user_id=? AND lesson_id=? AND status='pending'",
                  (iso(utcnow()), USER_ID, lesson_id))
        c.execute("INSERT INTO lesson_reviews (user_id,lesson_id,due_at,interval_index,status,reason,created_at) "
                  "VALUES (?,?,?,?,'pending',?,?)", (USER_ID, lesson_id, due, index, reason, iso(utcnow())))
        return due

    @staticmethod
    def _pending(c, lesson_id: str):
        return c.execute("SELECT * FROM lesson_reviews WHERE user_id=? AND lesson_id=? AND status='pending' ORDER BY id DESC",
                         (USER_ID, lesson_id)).fetchone()

    def standing(self, lesson_id: str) -> dict[str, Any]:
        """What the recorded attempts support, in plain words."""
        s = self._subject(lesson_id)
        rows = self.db.q("SELECT kind, first_error, created_at FROM lesson_evidence WHERE user_id=? AND lesson_id=? ORDER BY id",
                         (USER_ID, lesson_id))
        n = {k: sum(r["kind"] == k for r in rows) for k in ("exposure", "reviewed", "assisted", "independent", "recall")}
        errors = [r["first_error"] for r in rows if r["first_error"]]
        level = ("recalled" if n["recall"] else "independent" if n["independent"] else "assisted" if n["assisted"] else
                 "reviewed" if n["reviewed"] else "started" if n["exposure"] else "new")
        label = {"recalled": "Recalled later without help", "independent": "Solved a new problem alone",
                 "assisted": "Solved with help", "reviewed": "Solution reviewed"}.get(level, "Needs more evidence")
        say = {"recalled": f"You solved {s.concept} again after a break, without help.",
               "independent": "You solved a fresh problem alone. A later review will show whether it stayed with you.",
               "assisted": f"You can reach the answer with help. Next: {s.objective[0].lower()}{s.objective[1:]}",
               "reviewed": "You have read a full solution. Try a fresh problem to see what you can do alone.",
               "started": "No solved problems yet.", "new": "Not started."}[level]
        return {"lesson_id": lesson_id, "title": s.title, "concept": s.concept, "field": s.field_name, "level": level,
                "label": label, "message": say, "counts": n, "first_error": errors[-1] if errors else None,
                "durable": n["recall"] > 0}

    # ---------------- views ----------------
    def _view(self, s: Subject, st: dict[str, Any]) -> dict[str, Any]:
        lang = st["language"]
        steps = s.build(st["inputs"], lang)
        i = st["step"]
        cur = json.loads(json.dumps(steps[i]))
        pred, plain = cur.get("predict"), cur.pop("hidden_title", None)
        hidden = False
        if pred:
            made = st["predicted"].get(cur["id"])
            hidden = st["mode"] == "practice" and made is None
            answer = pred.pop("answer")
            pred["made"] = {**made, "answer": answer} if made else None
        if hidden:
            # Practice mode: the server withholds the result instead of trusting the page to hide it.
            cur["text"], cur["title"] = None, plain or cur["title"]
            cur["alt"] = pick(lang, "The result is hidden until you predict it.", "Predict karne tak result chhupa hai.")
            cur["visual"] = {**(steps[i - 1]["visual"] if s.renderer != "dp-table" and i else cur["visual"]), "hidden": True}
            if s.renderer == "dp-table":
                r, c = cur["visual"]["cell"]
                v = cur["visual"]
                v["table"] = [[x if (a, b) < (r, c) else None for b, x in enumerate(row)] for a, row in enumerate(v["table"])]
                for k in ("best", "winner", "selected", "left", "correct"):
                    v[k] = None
        p = st["problem"]
        problem = None
        if p:
            hints = s.hints(p["inputs"], lang)[:p["hints"]]
            problem = {**{k: p[k] for k in ("kind", "status", "hints", "aided", "tries", "last")}, "hints_total": 4,
                       "hint_texts": hints, **s.question(p["inputs"], lang)}
            if p["status"] in ("solved", "revealed"):
                problem["solution"] = s.hints(p["inputs"], lang)[-1]
                problem["inputs"] = p["inputs"]
        with self.db._lock:
            rev = self._pending(self.db.conn, s.id)
        return {"id": s.id, "title": s.title, "concept": s.concept, "field": s.field_name, "objective": s.objective,
                "renderer": s.renderer, "controls": s.controls(st["inputs"]), "opening": s.opening(lang), "exam": s.exam(lang) if st["mode"] == "exam" else None,
                "steps": [{"id": x["id"], "title": x["title"]} for x in steps], "step": i, "current": cur, "problem": problem,
                "state": {k: st[k] for k in ("language", "mode", "depth", "inputs", "draft", "question_draft", "evidence",
                                             "session_id", "pane")},
                "recovered": bool(st.get("recovered")), "standing": self.standing(s.id),
                "review": {"due_at": rev["due_at"], "due": parse_iso(rev["due_at"]) <= utcnow(), "reason": rev["reason"]} if rev else None}

    def list(self) -> list[dict[str, Any]]:
        saved = {r["lesson_id"]: r["updated_at"] for r in self.db.q("SELECT lesson_id, updated_at FROM lesson_state WHERE user_id=?", (USER_ID,))}
        return [{"id": s.id, "title": s.title, "concept": s.concept, "field": s.field_name, "objective": s.objective,
                 "updated_at": saved.get(s.id), "standing": self.standing(s.id)} for s in self.subjects.values()]

    def open(self, lesson_id: str) -> dict[str, Any]:
        s = self._subject(lesson_id)
        with self.db.tx() as c:
            st = self._load(c, s)
            if st is None or st.get("recovered"):
                st = st or self._new(s)
                self._save(c, {k: v for k, v in st.items() if k != "recovered"})
            self._evidence(c, st, "exposure", "opened")
            c.execute("UPDATE lesson_state SET updated_at=? WHERE user_id=? AND lesson_id=?", (iso(utcnow()), USER_ID, s.id))
        return self._view(s, st)

    # ---------------- actions ----------------
    def act(self, lesson_id: str, action: dict[str, Any]) -> dict[str, Any]:
        s = self._subject(lesson_id)
        kind = action.get("type")
        fn = getattr(self, f"_do_{kind}", None) if isinstance(kind, str) and kind.isidentifier() else None
        if fn is None:
            raise LessonProblem(422, "validation_error", "Unknown lesson action.")
        with self.db.tx() as c:
            st = self._load(c, s) or self._new(s)
            st.pop("recovered", None)
            try:
                fn(c, s, st, action)
            except InputError as e:
                raise LessonProblem(422, "invalid_input", str(e)) from None
            self._save(c, st)
        return self._view(s, st)

    def _do_step(self, c, s, st, a):
        n = len(s.build(st["inputs"]))
        try:
            st["step"] = min(max(int(a["step"]), 0), n - 1)
        except (KeyError, TypeError, ValueError):
            raise InputError("That step doesn't exist.")

    def _do_inputs(self, c, s, st, a):
        old = s.build(st["inputs"])[st["step"]]["id"]
        st["inputs"] = s.clean(a.get("inputs") or {})
        ids = [x["id"] for x in s.build(st["inputs"])]
        st["step"] = ids.index(old) if old in ids and not a.get("to_start") else s.start_step(st["inputs"])
        st["predicted"] = {}  # predictions belong to the previous numbers
        p = st["problem"]
        if p and p["status"] == "open" and s.key(st["inputs"]) == s.key(p["inputs"]):
            p["aided"] = True  # the lab now shows the worked answer to the open problem

    def _do_reset(self, c, s, st, a):
        self._do_inputs(c, s, st, {"inputs": s.defaults(), "to_start": True})

    def _do_predict(self, c, s, st, a):
        step = s.build(st["inputs"], st["language"])[st["step"]]
        pred = step.get("predict")
        value = a.get("value")
        if not pred or value in (None, "") or len(str(value)) > 60:
            raise InputError(pick(st["language"], "Enter a prediction first.", "Pehle prediction likho."))
        if pred["kind"] == "number":
            try:
                ok = float(value) == float(pred["answer"])
            except ValueError:
                raise InputError(pick(st["language"], "Enter a number.", "Number likho."))
        else:
            ok = str(value).replace(" ", "") == str(pred["answer"]).replace(" ", "")
        st["predicted"][step["id"]] = {"value": value, "correct": ok}

    def _do_prefs(self, c, s, st, a):
        for k, allowed in (("language", (EN, HI)), ("mode", MODES), ("depth", DEPTHS), ("pane", ("lesson", "lab", "sources"))):
            if k in a:
                if a[k] not in allowed:
                    raise InputError("Unknown option.")
                st[k] = a[k]

    def _do_draft(self, c, s, st, a):
        d = a.get("draft")
        if isinstance(d, dict) and len(json.dumps(d)) <= 4000:
            st["draft"] = d
        if isinstance(a.get("question"), str):
            st["question_draft"] = a["question"][:4000]

    def _do_problem(self, c, s, st, a):
        """Start a fresh problem. A due review uses this same path, so recall is always tested on new numbers."""
        rev = self._pending(c, s.id)
        due = rev is not None and parse_iso(rev["due_at"]) <= utcnow()
        for _ in range(200):
            inputs = s.clean(s.fresh(random.Random(f"{s.id}:{st['count']}"), st["count"] == 0))
            st["count"] += 1
            if s.key(inputs) not in st["seen"] and s.key(inputs) != s.key(st["inputs"]):
                break
        st["seen"] = (st["seen"] + [s.key(inputs)])[-400:]
        st["problem"] = {"kind": "review" if due else "transfer", "inputs": inputs, "status": "open", "hints": 0, "aided": False,
                         "tries": 0, "last": None, "first_error": None}
        st["draft"] = {}

    @staticmethod
    def _open_problem(st):
        p = st["problem"]
        if not p or p["status"] != "open":
            raise LessonProblem(409, "no_open_problem", "Start a new problem first.")
        return p

    def _do_hint(self, c, s, st, a):
        p = self._open_problem(st)
        p["hints"], p["aided"] = min(p["hints"] + 1, 4), True
        if p["hints"] == 4:
            self._reveal(c, s, st, p)

    def _do_reveal(self, c, s, st, a):
        p = self._open_problem(st)
        p["hints"], p["aided"] = 4, True
        self._reveal(c, s, st, p)

    def _reveal(self, c, s, st, p):
        p["status"] = "revealed"
        self._evidence(c, st, "reviewed", s.key(p["inputs"]), p["first_error"])
        self._after(c, st, p, solved_alone=False)

    def _do_answer(self, c, s, st, a):
        p, lang = self._open_problem(st), st["language"]
        response = a.get("response")
        if not isinstance(response, dict):
            raise InputError("Enter an answer first.")
        g = s.grade(p["inputs"], response, lang)
        p["tries"] += 1
        p["response"] = response
        st["draft"] = {} if g.correct else response
        if g.known and not p["first_error"]:
            p["first_error"] = g.known.id
        p["last"] = {"correct": g.correct, "right": g.right, "change": g.change, "next": g.known.say if g.known else "",
                     "ask": g.ask, "choices": [{"id": x.id, "ask": x.ask} for x in g.suspects], "chosen": None}
        if not g.correct:
            p["aided"] = True  # feedback narrows the answer, so a retry is assisted
            return
        p["status"] = "solved"
        kind = "assisted" if p["aided"] else "recall" if p["kind"] == "review" and self._can_recall(c, s.id) else "independent"
        self._evidence(c, st, kind, s.key(p["inputs"]), p["first_error"])
        self._after(c, st, p, solved_alone=not p["aided"])

    @staticmethod
    def _can_recall(c, lesson_id):
        r = c.execute("SELECT MIN(created_at) t FROM lesson_evidence WHERE user_id=? AND lesson_id=? AND kind='independent'",
                      (USER_ID, lesson_id)).fetchone()
        return bool(r["t"]) and utcnow() - parse_iso(r["t"]) >= timedelta(days=1)

    def _after(self, c, st, p, solved_alone: bool):
        rev = self._pending(c, st["lesson_id"])
        if p["kind"] == "review" and rev:
            c.execute("UPDATE lesson_reviews SET status=?, completed_at=? WHERE id=?",
                      ("passed" if solved_alone else "retry", iso(utcnow()), rev["id"]))
            self._schedule(c, st["lesson_id"], rev["interval_index"] + 1 if solved_alone else 0,
                           "You recalled this alone, so the next check is further away." if solved_alone else
                           "You needed help last time, so this comes back soon.")
        elif rev is None:
            self._schedule(c, st["lesson_id"], 0, "You solved this alone. This checks that it stayed with you." if solved_alone
                           else "You solved or read this with help. This checks what you can do alone.")

    def record_solved(self, lesson_id: str, inputs: dict, aided: bool) -> None:
        """A problem solved in a timed exam counts like any other fresh problem."""
        s = self._subject(lesson_id)
        with self.db.tx() as c:
            st = {"lesson_id": s.id}
            if self._evidence(c, st, "assisted" if aided else "independent", s.key(inputs)):
                self._after(c, st, {"kind": "transfer"}, solved_alone=not aided)

    def _do_confirm(self, c, s, st, a):
        """The learner says whether a suspected wrong rule was really theirs. Only then is it recorded."""
        p = self._open_problem(st)
        last = p["last"] or {}
        choice = a.get("choice")
        ids = [x["id"] for x in last.get("choices", [])]
        if choice == "none" and ids:
            last["chosen"] = "none"
            last["next"] = pick(st["language"], "Thanks. Write down your steps, or take the first hint, and we can find the exact place.",
                                "Theek hai. Apne steps likho ya pehla hint lo, phir exact jagah mil jaayegi.")
            return
        if choice not in ids:
            raise InputError("That option isn't available.")
        g = s.grade(p["inputs"], p["response"], st["language"])
        last["chosen"] = choice
        last["next"] = next(x.say for x in g.suspects if x.id == choice)
        p["first_error"] = p["first_error"] or choice

    def _do_close_problem(self, c, s, st, a):
        if st["problem"] and st["problem"]["status"] == "open":
            raise LessonProblem(409, "problem_open", "Finish this problem or view its solution first.")
        st["problem"], st["draft"] = None, {}

    def _do_show_in_lab(self, c, s, st, a):
        p = st["problem"]
        if not p or p["status"] == "open":
            raise LessonProblem(409, "problem_open", "Finish this problem or view its solution first.")
        self._do_inputs(c, s, st, {"inputs": p["inputs"], "to_start": True})

    def _do_pin(self, c, s, st, a):
        ids = a.get("chunk_ids")
        if not isinstance(ids, list) or len(ids) > 8 or not all(isinstance(x, str) and len(x) < 80 for x in ids):
            raise InputError("Choose up to 8 passages.")
        st["evidence"] = [x for x in ids if c.execute("SELECT 1 FROM chunks WHERE id=?", (x,)).fetchone()]

    def _do_postpone(self, c, s, st, a):
        rev = self._pending(c, s.id)
        if not rev:
            raise LessonProblem(404, "not_found", "No review is scheduled.")
        base = max(utcnow(), parse_iso(rev["due_at"]))
        c.execute("UPDATE lesson_reviews SET due_at=? WHERE id=?", (iso(base + timedelta(days=1)), rev["id"]))

    def forget(self, lesson_id: str) -> None:
        s = self._subject(lesson_id)
        with self.db.tx() as c:
            for t in ("lesson_state", "lesson_evidence", "lesson_reviews", "lesson_state_recovery"):
                c.execute(f"DELETE FROM {t} WHERE user_id=? AND lesson_id=?", (USER_ID, s.id))

    # ---------------- tutor and home ----------------
    def tutor_context(self, lesson_id: str) -> tuple[str, dict[str, Any], list[str]]:
        """(text for the model, state, step ids it may point to). Asking for help during an open problem marks it assisted."""
        s = self._subject(lesson_id)
        with self.db.tx() as c:
            st = self._load(c, s) or self._new(s)
            st.pop("recovered", None)
            p = st["problem"]
            text = f"Lesson: {s.concept}. Goal: {s.objective}\n{s.context(st['inputs'], st['step'])}"
            if p and p["status"] == "open":
                p["aided"] = True
                q = s.question(p["inputs"], EN)
                text += (f"\nThe learner also has an OPEN practice problem: {q['prompt']}\n{q.get('code', '')}\nGive a hint for it, "
                         "not its final answer, unless they ask for the full solution.")
                self._save(c, st)
        return text, st, [x["id"] for x in s.build(st["inputs"])]

    def set_session(self, lesson_id: str, session_id: int) -> None:
        s = self._subject(lesson_id)
        with self.db.tx() as c:
            st = self._load(c, s) or self._new(s)
            st.pop("recovered", None)
            st["session_id"], st["question_draft"] = session_id, ""
            self._save(c, st)

    def match(self, question: str) -> str | None:
        """Best lesson for a question by its declared keywords, or None."""
        q = " ".join(question.lower().split())
        score = {s.id: sum(len(k.split()) for k in s.keywords if k in q) for s in self.subjects.values()}
        best = max(score, key=score.get, default=None)
        return best if best and score[best] else None

    def example(self, question: str) -> str:
        """A computed example for a question that belongs to a lesson, so the model needs no numbers of its own."""
        lesson_id = self.match(question)
        if not lesson_id:
            return ""
        s = self.subjects[lesson_id]
        d = s.defaults()
        text = re.sub(r"\s*The learner is (?:looking at|on the step)\b.*\Z", "", s.context(d, s.start_step(d)), flags=re.S)
        return ("This is a worked example about " + s.concept + ". The learner has not seen it and did not write it, so introduce it with \"for example\", "
                "never as \"your example\". If an example helps, use this one with exactly these numbers. Don't make up another table or calculation.\n" + text)

    def reviews(self) -> list[dict[str, Any]]:
        now = utcnow()
        return [{"lesson_id": r["lesson_id"], "title": self.subjects[r["lesson_id"]].title,
                 "concept": self.subjects[r["lesson_id"]].concept, "due_at": r["due_at"], "due": parse_iso(r["due_at"]) <= now,
                 "interval_days": INTERVALS[r["interval_index"]], "reason": r["reason"]}
                for r in self.db.q("SELECT * FROM lesson_reviews WHERE user_id=? AND status='pending' ORDER BY due_at", (USER_ID,))
                if r["lesson_id"] in self.subjects]

    def home(self) -> dict[str, Any]:
        cont = None
        r = self.db.q1("SELECT lesson_id, updated_at FROM lesson_state WHERE user_id=? ORDER BY updated_at DESC, rowid DESC LIMIT 1", (USER_ID,))
        if r and r["lesson_id"] in self.subjects:
            s = self.subjects[r["lesson_id"]]
            with self.db.tx() as c:
                st = self._load(c, s) or self._new(s)
            step = s.build(st["inputs"], st["language"])[st["step"]]
            p = st["problem"]
            where = "Practice problem in progress" if p and p["status"] == "open" else step["title"]
            cont = {"lesson_id": s.id, "title": s.title, "where": where, "updated_at": r["updated_at"]}
        due = [x for x in self.reviews() if x["due"]]
        books = [dict(b) for b in self.db.q("SELECT id, title, pages, warning, created_at FROM documents ORDER BY created_at DESC LIMIT 3")]
        return {"continue": cont, "review": due[0] if due else None, "reviews_due": len(due), "books": books, "lessons": self.list()}
