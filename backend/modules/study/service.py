"""Notes, flashcards, timed exams and a study plan. Everything here is plain calculation and storage; no model is used."""
from __future__ import annotations

import json
import random
from datetime import date, timedelta
from typing import Any

from app.db import USER_ID, Database, iso, parse_iso, utcnow
from modules.lessons.base import EN, InputError
from modules.lessons.service import INTERVALS, LessonProblem, Lessons
from modules.study.chapters import Chapters

GRACE = timedelta(seconds=5)  # an answer sent just before the bell still counts
TIME = {"weak": 1.5}  # a weak chapter gets half as much time again as its pages alone would


def today() -> date:
    return utcnow().astimezone().date()


class Study:
    def __init__(self, db: Database, lessons: Lessons):
        self.db, self.lessons = db, lessons

    # ---------------- notes ----------------
    def notes(self) -> list[dict[str, Any]]:
        return [dict(r) for r in self.db.q("SELECT id,title,body,lesson_id,created_at,updated_at FROM notes WHERE user_id=? AND deleted_at IS NULL "
                                           "ORDER BY updated_at DESC, id DESC", (USER_ID,))]

    def note_titles(self, limit: int, offset: int, q: str = "") -> list[dict[str, Any]]:
        """A page of notes without their text, for the list. `q` looks in titles and text."""
        like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        return [dict(r) for r in self.db.q("SELECT id,title,lesson_id,created_at,updated_at FROM notes WHERE user_id=? AND deleted_at IS NULL "
                                           "AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\') ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?",
                                           (USER_ID, like, like, limit, offset))]

    def note(self, nid: int) -> dict[str, Any]:
        return self._note(nid)

    def _note(self, nid: int) -> dict[str, Any]:
        r = self.db.q1("SELECT id,title,body,lesson_id,created_at,updated_at FROM notes WHERE user_id=? AND id=? AND deleted_at IS NULL", (USER_ID, nid))
        if not r:
            raise LessonProblem(404, "not_found", "That note doesn't exist.")
        return dict(r)

    def add_note(self, title: str, body: str, lesson_id: str | None) -> dict[str, Any]:
        now = iso(utcnow())
        cur = self.db.x("INSERT INTO notes (user_id,title,body,lesson_id,created_at,updated_at) VALUES (?,?,?,?,?,?)",
                        (USER_ID, title.strip() or "Untitled note", body, lesson_id if lesson_id in self.lessons.subjects else None, now, now))
        return self._note(cur.lastrowid)

    def save_note(self, nid: int, title: str, body: str, base: str) -> dict[str, Any]:
        """`base` is the version the edit started from, so two windows can't silently overwrite each other."""
        with self.db.tx():
            if self._note(nid)["updated_at"] != base:
                raise LessonProblem(409, "changed", "This note was changed somewhere else. Copy your text, then reload the note.")
            stamp = iso(max(utcnow(), parse_iso(base) + timedelta(seconds=1)))  # always newer, also for two saves in one second
            self.db.x("UPDATE notes SET title=?, body=?, updated_at=? WHERE id=?", (title.strip() or "Untitled note", body, stamp, nid))
        return self._note(nid)

    def delete_note(self, nid: int) -> None:
        self._remove("notes", nid, "That note doesn't exist.")

    # Deleted notes and cards can be brought back for a day. After that the next start erases them.
    def _remove(self, table: str, row: int, missing: str) -> None:
        sql = {"notes": "UPDATE notes SET deleted_at=? WHERE user_id=? AND id=? AND deleted_at IS NULL",
               "flashcards": "UPDATE flashcards SET deleted_at=? WHERE user_id=? AND id=? AND deleted_at IS NULL"}[table]
        if not self.db.x(sql, (iso(utcnow()), USER_ID, row)).rowcount:
            raise LessonProblem(404, "not_found", missing)

    def undelete(self, table: str, row: int) -> None:
        sql = {"notes": "UPDATE notes SET deleted_at=NULL WHERE user_id=? AND id=? AND deleted_at IS NOT NULL",
               "flashcards": "UPDATE flashcards SET deleted_at=NULL WHERE user_id=? AND id=? AND deleted_at IS NOT NULL"}[table]
        if not self.db.x(sql, (USER_ID, row)).rowcount:
            raise LessonProblem(404, "not_found", "It can't be restored any more.")

    def purge(self) -> None:
        old = iso(utcnow() - timedelta(days=1))
        self.db.x("DELETE FROM notes WHERE deleted_at < ?", (old,))
        self.db.x("DELETE FROM flashcards WHERE deleted_at < ?", (old,))

    # ---------------- flashcards ----------------
    def cards(self) -> list[dict[str, Any]]:
        now = utcnow()
        return [{**dict(r), "due": parse_iso(r["due_at"]) <= now} for r in self.db.q(
            "SELECT id,front,back,due_at,interval_index,reviews FROM flashcards WHERE user_id=? AND deleted_at IS NULL ORDER BY due_at, id", (USER_ID,))]

    def add_card(self, front: str, back: str) -> dict[str, Any]:
        front, back = front.strip(), back.strip()
        if not front or not back:
            raise LessonProblem(422, "invalid_input", "A card needs a question and an answer.")
        now = iso(utcnow())
        cid = self.db.x("INSERT INTO flashcards (user_id,front,back,due_at,interval_index,reviews,created_at) VALUES (?,?,?,?,0,0,?)",
                        (USER_ID, front, back, now, now)).lastrowid
        return next(c for c in self.cards() if c["id"] == cid)

    def cards_from_note(self, nid: int) -> int:
        """Lines written as `question :: answer` become cards. A question that already has a card is skipped."""
        have = {c["front"] for c in self.cards()}
        made = 0
        for line in self._note(nid)["body"].splitlines():
            q, sep, a = line.strip().lstrip("-*• ").partition("::")
            if sep and q.strip() and a.strip() and q.strip() not in have:
                self.add_card(q, a)
                have.add(q.strip())
                made += 1
        return made

    def review_card(self, cid: int, good: bool) -> dict[str, Any]:
        with self.db.tx() as c:
            r = c.execute("SELECT * FROM flashcards WHERE user_id=? AND id=? AND deleted_at IS NULL", (USER_ID, cid)).fetchone()
            if not r:
                raise LessonProblem(404, "not_found", "That card doesn't exist.")
            if parse_iso(r["due_at"]) > utcnow():
                raise LessonProblem(409, "not_due", "This card isn't due yet.")  # also makes a double click harmless
            days = INTERVALS[min(r["interval_index"], len(INTERVALS) - 1)] if good else 0
            due = utcnow() + (timedelta(days=days) if good else timedelta(minutes=10))
            c.execute("UPDATE flashcards SET due_at=?, interval_index=?, reviews=reviews+1 WHERE id=?",
                      (iso(due), min(r["interval_index"] + 1, len(INTERVALS) - 1) if good else 0, cid))
        return next(c for c in self.cards() if c["id"] == cid)

    def delete_card(self, cid: int) -> None:
        self._remove("flashcards", cid, "That card doesn't exist.")

    # ---------------- timed exams ----------------
    def start_exam(self, lesson_ids: list[str], questions: int, minutes: int) -> dict[str, Any]:
        ids = [i for i in dict.fromkeys(lesson_ids) if i in self.lessons.subjects]
        if not ids:
            raise LessonProblem(422, "invalid_input", "Choose at least one topic.")
        if self.current_exam():
            raise LessonProblem(409, "exam_open", "An exam is already running. Finish it first.")
        rng, items, seen = random.Random(), [], set()
        for k in range(questions):
            s = self.lessons.subjects[ids[k % len(ids)]]
            for _ in range(200):
                inputs = s.clean(s.fresh(rng, False))
                if (s.id, s.key(inputs)) not in seen:
                    break
            seen.add((s.id, s.key(inputs)))
            items.append({"lesson_id": s.id, "inputs": inputs, "response": {}, "result": None})
        now = utcnow()
        eid = self.db.x("INSERT INTO exams (user_id,started_at,ends_at,finished_at,state_json) VALUES (?,?,?,NULL,?)",
                        (USER_ID, iso(now), iso(now + timedelta(minutes=minutes)), json.dumps({"minutes": minutes, "items": items}))).lastrowid
        return self.exam(eid)

    def _row(self, eid: int):
        r = self.db.q1("SELECT * FROM exams WHERE user_id=? AND id=?", (USER_ID, eid))
        if not r:
            raise LessonProblem(404, "not_found", "That exam doesn't exist.")
        if not r["finished_at"] and utcnow() > parse_iso(r["ends_at"]) + GRACE:
            self._finish(r, parse_iso(r["ends_at"]))
            r = self.db.q1("SELECT * FROM exams WHERE id=?", (eid,))
        return r

    def exam(self, eid: int) -> dict[str, Any]:
        r = self._row(eid)
        st, done, out = json.loads(r["state_json"]), bool(r["finished_at"]), []
        for it in st["items"]:
            s = self.lessons.subjects[it["lesson_id"]]
            q = {"lesson_id": s.id, "topic": s.concept, "response": it["response"], **s.question(it["inputs"], EN)}
            if done:  # solutions leave the server only after the exam ends
                q |= {"result": it["result"], "solution": s.hints(it["inputs"], EN)[-1]}
            out.append(q)
        return {"id": r["id"], "started_at": r["started_at"], "ends_at": r["ends_at"], "finished_at": r["finished_at"], "minutes": st["minutes"],
                "seconds_left": 0 if done else max(0, int((parse_iso(r["ends_at"]) - utcnow()).total_seconds())), "questions": out,
                "correct": sum(bool(i["result"] and i["result"]["correct"]) for i in st["items"]) if done else None, "helped": st.get("helped", False)}

    def current_exam(self) -> dict[str, Any] | None:
        r = self.db.q1("SELECT id FROM exams WHERE user_id=? AND finished_at IS NULL ORDER BY id DESC LIMIT 1", (USER_ID,))
        e = self.exam(r["id"]) if r else None
        return e if e and not e["finished_at"] else None

    def exams(self) -> list[dict[str, Any]]:
        self.current_exam()  # closes one whose time ran out while the app was shut
        out = []
        for r in self.db.q("SELECT * FROM exams WHERE user_id=? AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 30", (USER_ID,)):
            items = json.loads(r["state_json"])["items"]
            out.append({"id": r["id"], "finished_at": r["finished_at"], "total": len(items), "correct": sum(bool(i["result"] and i["result"]["correct"]) for i in items)})
        return out

    def answer_exam(self, eid: int, index: int, response: dict[str, Any]) -> None:
        r = self._row(eid)
        if r["finished_at"]:
            raise LessonProblem(409, "exam_over", "The time is up, so this answer was not saved.")
        st = json.loads(r["state_json"])
        if not 0 <= index < len(st["items"]) or len(json.dumps(response)) > 2000:
            raise LessonProblem(422, "validation_error", "That answer can't be saved.")
        st["items"][index]["response"] = response
        self.db.x("UPDATE exams SET state_json=? WHERE id=? AND finished_at IS NULL", (json.dumps(st), eid))

    def finish_exam(self, eid: int) -> dict[str, Any]:
        r = self._row(eid)
        if not r["finished_at"]:
            self._finish(r, utcnow())
        return self.exam(eid)

    def _finish(self, r, when) -> None:
        st = json.loads(r["state_json"])
        # Asking the tutor anything while the clock ran means the answers can't show unaided work.
        st["helped"] = bool(self.db.q1("SELECT 1 FROM messages WHERE role='user' AND created_at BETWEEN ? AND ?", (r["started_at"], iso(when))))
        for it in st["items"]:
            s = self.lessons.subjects[it["lesson_id"]]
            try:
                g = s.grade(it["inputs"], it["response"], EN)
                it["result"] = {"correct": g.correct, "answered": True, "note": g.right if g.correct else g.change or g.ask}
            except InputError:
                it["result"] = {"correct": False, "answered": False, "note": "Not answered."}
        changed = self.db.x("UPDATE exams SET state_json=?, finished_at=? WHERE id=? AND finished_at IS NULL", (json.dumps(st), iso(when), r["id"])).rowcount
        if changed:
            for it in st["items"]:
                if it["result"]["correct"]:
                    self.lessons.record_solved(it["lesson_id"], it["inputs"], aided=st["helped"])

    # ---------------- study plan ----------------
    def make_plan(self, title: str, exam_date: str, topics: list[str], chapter_ids: list[int] | None = None) -> dict[str, Any]:
        topics = list(dict.fromkeys(t.strip() for t in topics if t.strip()))
        chapters = [Chapters(self.db).one(c) for c in dict.fromkeys(chapter_ids or [])]
        try:
            end = date.fromisoformat(exam_date)
        except ValueError:
            raise LessonProblem(422, "invalid_input", "Choose an exam date.") from None
        days = (end - today()).days
        if not topics and not chapters or len(topics) + len(chapters) > 60 or any(len(t) > 200 for t in topics):
            raise LessonProblem(422, "invalid_input", "Choose between 1 and 60 chapters and topics.")
        if not 1 <= days <= 365:
            raise LessonProblem(422, "invalid_input", "The exam date must be between tomorrow and a year from now.")
        keep = max(1, days // 5) if days >= 3 else 0   # last fifth of the time is for revision only
        study, items = days - keep, []
        books = {c["document_id"] for c in chapters}
        pages = [c["last_page"] - c["first_page"] + 1 for c in chapters]
        usual = sum(pages) / len(pages) if pages else 1.0  # a typed topic has no pages, so it gets an average share
        # (what the entry says, share of the study time, study it first?)
        work = [({"topic": c["title"] + (f" ({c['book']})" if len(books) > 1 else ""), "lesson_id": None, "chapter_id": c["id"]},
                 n * TIME.get(c["level"], 1.0), c["level"] != "strong") for c, n in zip(chapters, pages)]
        work += [({"topic": t, "lesson_id": self.lessons.match(t)}, usual, True) for t in topics]
        whole, before = sum(w for _, w, first in work if first), 0.0
        for entry, share, first in work:
            d = min(study - 1, int(before * study / whole + 1e-9)) if first else 0
            if first:
                before += share
                items.append({"day": d, **entry, "kind": "study", "done": False})
            if days >= 3 or not first:  # a strong chapter only comes back once, halfway through
                items.append({"day": min(d + 3, days - 1) if first else days // 2, **entry, "kind": "review", "done": False})
        if keep:
            items.append({"day": days - 1, "topic": "Timed exam on everything", "kind": "exam", "lesson_id": None, "done": False})
        order = {"study": 0, "review": 1, "exam": 2}
        items.sort(key=lambda x: (x["day"], order[x["kind"]]))
        plan = {"title": title.strip() or "Study plan", "exam_date": end.isoformat(),
                "items": [{**{k: v for k, v in it.items() if k != "day"}, "id": n, "date": (today() + timedelta(days=it["day"])).isoformat()} for n, it in enumerate(items)]}
        self.db.x("INSERT INTO study_plan (user_id,plan_json,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET plan_json=excluded.plan_json, "
                  "updated_at=excluded.updated_at", (USER_ID, json.dumps(plan, ensure_ascii=False), iso(utcnow())))
        return self.plan()

    def plan(self) -> dict[str, Any] | None:
        r = self.db.q1("SELECT plan_json FROM study_plan WHERE user_id=?", (USER_ID,))
        if not r:
            return None
        p = json.loads(r["plan_json"])
        wanted = [i["chapter_id"] for i in p["items"] if i.get("chapter_id")]
        now = {c["id"]: c for c in Chapters(self.db).some(wanted)} if wanted else {}
        for i in p["items"]:  # where the learner stands today, not when the plan was made. A removed book leaves only the title.
            if c := now.get(i.pop("chapter_id", None)):
                i["chapter"] = {k: c[k] for k in ("id", "document_id", "level", "first_page", "last_page")}
        return {**p, "today": today().isoformat()}

    def tick(self, item: int, done: bool) -> dict[str, Any]:
        r = self.db.q1("SELECT plan_json FROM study_plan WHERE user_id=?", (USER_ID,))
        p = json.loads(r["plan_json"]) if r else None
        if not p or not 0 <= item < len(p["items"]):
            raise LessonProblem(404, "not_found", "That plan entry doesn't exist.")
        p["items"][item]["done"] = done
        self.db.x("UPDATE study_plan SET plan_json=?, updated_at=? WHERE user_id=?", (json.dumps(p, ensure_ascii=False), iso(utcnow()), USER_ID))
        return self.plan()

    def drop_plan(self) -> None:
        self.db.x("DELETE FROM study_plan WHERE user_id=?", (USER_ID,))
