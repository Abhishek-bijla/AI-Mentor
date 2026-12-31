"""Routes for notes, flashcards, timed exams and the study plan."""
from __future__ import annotations

from typing import Any

from fastapi import FastAPI, Query
from pydantic import BaseModel, Field

from app.chat import rows
from modules.study.service import Study


class NoteReq(BaseModel):
    title: str = Field(default="", max_length=200)
    body: str = Field(default="", max_length=100_000)
    lesson_id: str | None = Field(default=None, max_length=80)
    base: str | None = Field(default=None, max_length=40)  # updated_at of the version being edited


class CardReq(BaseModel):
    front: str = Field(max_length=1000)
    back: str = Field(max_length=4000)


class CardReviewReq(BaseModel):
    good: bool


class ExamReq(BaseModel):
    lesson_ids: list[str] = Field(min_length=1, max_length=40)
    questions: int = Field(ge=1, le=20)
    minutes: int = Field(ge=1, le=180)


class ExamAnswerReq(BaseModel):
    index: int = Field(ge=0, le=20)
    response: dict[str, Any]


class PlanReq(BaseModel):
    title: str = Field(default="", max_length=120)
    exam_date: str = Field(max_length=10)
    topics: list[str] = Field(default_factory=list, max_length=60)
    chapter_ids: list[int] = Field(default_factory=list, max_length=60)


class TickReq(BaseModel):
    item: int = Field(ge=0)
    done: bool


def register(app: FastAPI, study: Study) -> None:
    @app.get("/api/notes")
    async def notes(brief: bool = False, limit: int = Query(default=50, ge=1, le=200), offset: int = Query(default=0, ge=0), q: str = Query(default="", max_length=200)):
        """Everything with its text, or with brief=1 a page of titles."""
        return rows(study.note_titles(limit, offset, q.strip()) if brief else study.notes())

    @app.get("/api/notes/{nid}")
    async def note_get(nid: int): return study.note(nid)

    @app.post("/api/notes/{nid}/restore")
    async def note_restore(nid: int):
        study.undelete("notes", nid)
        return study.note(nid)

    @app.post("/api/cards/{cid}/restore")
    async def card_restore(cid: int):
        study.undelete("flashcards", cid)
        return {"restored": True}

    @app.post("/api/notes")
    async def note_add(r: NoteReq): return study.add_note(r.title, r.body, r.lesson_id)

    @app.put("/api/notes/{nid}")
    async def note_save(nid: int, r: NoteReq): return study.save_note(nid, r.title, r.body, r.base or "")

    @app.delete("/api/notes/{nid}")
    async def note_delete(nid: int):
        study.delete_note(nid)
        return {"deleted": True}

    @app.post("/api/notes/{nid}/cards")
    async def note_cards(nid: int): return {"made": study.cards_from_note(nid)}

    @app.get("/api/cards")
    async def cards(): return rows(study.cards())

    @app.post("/api/cards")
    async def card_add(r: CardReq): return study.add_card(r.front, r.back)

    @app.post("/api/cards/{cid}/review")
    async def card_review(cid: int, r: CardReviewReq): return study.review_card(cid, r.good)

    @app.delete("/api/cards/{cid}")
    async def card_delete(cid: int):
        study.delete_card(cid)
        return {"deleted": True}

    @app.get("/api/exams")
    async def exams(): return study.exams()

    @app.get("/api/exams/current")
    async def exam_current(): return {"exam": study.current_exam()}

    @app.post("/api/exams")
    async def exam_start(r: ExamReq): return study.start_exam(r.lesson_ids, r.questions, r.minutes)

    @app.get("/api/exams/{eid}")
    async def exam_get(eid: int): return study.exam(eid)

    @app.put("/api/exams/{eid}/answer")
    async def exam_answer(eid: int, r: ExamAnswerReq):
        study.answer_exam(eid, r.index, r.response)
        return {"saved": True}

    @app.post("/api/exams/{eid}/finish")
    async def exam_finish(eid: int): return study.finish_exam(eid)

    @app.get("/api/plan")
    async def plan(): return {"plan": study.plan()}

    @app.post("/api/plan")
    async def plan_make(r: PlanReq): return {"plan": study.make_plan(r.title, r.exam_date, r.topics, r.chapter_ids)}

    @app.post("/api/plan/tick")
    async def plan_tick(r: TickReq): return {"plan": study.tick(r.item, r.done)}

    @app.delete("/api/plan")
    async def plan_drop():
        study.drop_plan()
        return {"deleted": True}
