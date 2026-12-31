"""Routes for chapters and chapter checks (contract 1.13)."""
from __future__ import annotations

import asyncio
from typing import Awaitable, Callable

from fastapi import FastAPI, Request
from pydantic import BaseModel, Field

from modules.lessons.service import LessonProblem
from modules.study import recall
from modules.study.chapters import Chapters


class TitleReq(BaseModel):
    title: str = Field(max_length=120)


class ChoiceReq(BaseModel):
    index: int = Field(ge=0, le=20)
    choice: int = Field(ge=-1, le=3)  # -1: "I don't know"


class DisputeReq(BaseModel):
    index: int = Field(ge=0, le=20)
    wrong: bool


async def until_gone(request: Request, job: Awaitable):
    """Stop the model when the learner leaves the page."""
    async def hang_up():
        while (await request.receive())["type"] != "http.disconnect":  # the (empty) body comes first
            pass

    work, gone = asyncio.ensure_future(job), asyncio.create_task(hang_up())
    try:
        await asyncio.wait({work, gone}, return_when=asyncio.FIRST_COMPLETED)
        if not work.done():
            raise LessonProblem(499, "cancelled", "Stopped.")
        return work.result()
    except asyncio.TimeoutError:
        raise LessonProblem(504, "timeout", "Writing the question took too long. Try again.") from None
    finally:
        work.cancel()
        gone.cancel()


def register(app: FastAPI, chapters: Chapters, generate: Callable[[list[dict[str, str]]], Awaitable]) -> None:
    @app.get("/api/documents/{doc_id}/chapters")
    async def book_chapters(doc_id: str): return await asyncio.to_thread(chapters.book, doc_id)

    @app.get("/api/chapters")
    async def chapters_checked(): return await asyncio.to_thread(chapters.checked)

    @app.get("/api/remembering")
    async def remembering(): return await asyncio.to_thread(recall.view, chapters.db)

    @app.put("/api/chapters/{cid}")
    async def chapter_rename(cid: int, r: TitleReq): return chapters.rename(cid, r.title)

    @app.post("/api/chapters/{cid}/check")
    async def check_start(cid: int): return chapters.start(cid)

    @app.get("/api/checks/{kid}")
    async def check_get(kid: int): return chapters.check(kid)

    @app.post("/api/checks/{kid}/question")
    async def check_question(kid: int, request: Request): return await until_gone(request, chapters.write(kid, generate))

    @app.put("/api/checks/{kid}/answer")
    async def check_answer(kid: int, r: ChoiceReq): return chapters.answer(kid, r.index, r.choice)

    @app.post("/api/checks/{kid}/finish")
    async def check_finish(kid: int): return chapters.finish(kid)

    @app.put("/api/checks/{kid}/dispute")
    async def check_dispute(kid: int, r: DisputeReq): return chapters.dispute(kid, r.index, r.wrong)

    @app.delete("/api/checks/{kid}")
    async def check_stop(kid: int):
        chapters.stop(kid)
        return {"deleted": True}
