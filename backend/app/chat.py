"""Tutor chat: question → intent → evidence → budgeted prompt → streamed answer → checks → stored message."""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
import uuid
from typing import Any, Literal

from anyio import CancelScope
from fastapi import FastAPI, Query, Request
from fastapi.responses import JSONResponse, StreamingResponse
from opentelemetry import trace
from pydantic import BaseModel, Field

from app import tracing
from app.db import USER_ID, Database, iso, utcnow
from modules.lessons.service import Lessons
from modules.llm.base import GenerationQueue, LLMError
from modules.rag.library import Library
from modules.study.service import Study
from modules.tutor import facts, overview, pipeline, prompts, tools
from modules.tutor.service import ApiProblem, Learning

log = logging.getLogger("mentoros")


class TeachReq(BaseModel):
    document_id: str = Field(max_length=64)
    page: int = Field(ge=1)


class ChatReq(BaseModel):
    session_id: int | None = None
    message: str = Field(min_length=1, max_length=8000)
    role: Literal["teacher", "analyst", "examiner", "planner", "memory", "coach", "friend"] = "friend"
    skill_id: str | None = None
    exercise_id: str | None = None
    use_documents: bool = False
    document_ids: list[str] | None = Field(default=None, max_length=50)
    teach: TeachReq | None = None
    # general: no books. mixed: books first, general knowledge labelled. book: books only, says when they are not enough.
    source_mode: Literal["general", "mixed", "book"] | None = None
    lesson_id: str | None = Field(default=None, max_length=80)
    tool: Literal["explain", "solve", "summary", "compare", "exam", "memory", "translate", "teachback"] | None = None  # one job, see modules/tutor/tools.py
    voice: bool = False  # the answer is spoken in a call: short, no lists, and Hindi in its own script


class PrepareReq(BaseModel):
    role: Literal["teacher", "analyst", "examiner", "planner", "memory", "coach", "friend"] = "friend"


def public(c: dict) -> dict:
    return {k: v for k, v in c.items() if not k.startswith("_")}


def no_evidence_text(language: str, has_books: bool, missing: list[str]) -> str:
    hinglish = language in ("hinglish", "hindi")
    if not has_books:
        return ("Koi readable book select nahi hai, isliye book-only answer nahi de sakta. Library mein book kholo, ya "
                "general knowledge allow karo." if hinglish else
                "There is no readable book selected, so I can't give a book-only answer. Open a book in Library, or allow "
                "general knowledge for this question.")
    what = ", ".join(f"“{m}”" for m in missing[:4])
    if hinglish:
        return ("Selected books mein is sawaal ka answer dene layak passage nahi mila." + (f" Yeh words kahin nahi mile: {what}." if what else "")
                + " Doosri book chuno, book ke words use karke poocho, ya general knowledge allow karo.")
    return ("I couldn't find a passage in the selected books that answers this." + (f" These words don't appear in them: {what}." if what else "")
            + " Choose another book, ask with the book's own wording, or allow general knowledge.")


def rows(data: list[dict[str, Any]]) -> JSONResponse:
    """A list of plain values. Skips FastAPI's per-field conversion, which took most of the time for long lists."""
    return JSONResponse(data)


def register(app: FastAPI, db: Database, llm: Any, queue: GenerationQueue, learning: Learning, library: Library,
             lessons: Lessons, study: Study, events: Any, tracer: Any) -> None:
    def session_exists(sid: int) -> bool:
        return db.q1("SELECT 1 FROM sessions WHERE id=? AND user_id=?", (sid, USER_ID)) is not None

    def present_books() -> set[str]:
        return {r["id"] for r in db.q("SELECT id FROM documents")}

    def live_citations(raw: str, books: set[str]) -> list[dict]:
        """A citation to a removed book stays visible in old answers but is marked, and can't be opened."""
        return [{**c, "available": c.get("document_id", "") in books} for c in json.loads(raw)]

    @app.get("/api/chat/sessions")
    async def sessions(limit: int | None = Query(default=None, ge=1, le=200), offset: int = Query(default=0, ge=0)):
        return rows([dict(r) for r in db.q("SELECT id,title,created_at,updated_at FROM sessions WHERE user_id=? "
                                      "ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?", (USER_ID, -1 if limit is None else limit, offset))])

    @app.get("/api/chat/sessions/{sid}/messages")
    async def session_messages(sid: int, limit: int | None = Query(default=None, ge=1, le=200), before: int | None = None):
        """All messages, oldest first. With `limit`, only the newest ones older than message `before`."""
        if not session_exists(sid):
            raise ApiProblem(404, "not_found", "Session not found")
        books = present_books()
        found = db.q("SELECT * FROM messages WHERE session_id=? AND id<? ORDER BY id DESC LIMIT ?",
                     (sid, 2**62 if before is None else before, -1 if limit is None else limit))
        return rows([{"id": r["id"], "session_id": r["session_id"], "role": r["role"], "tutor_role": r["tutor_role"],
                 "content": r["content"], "citations": live_citations(r["citations_json"], books), "created_at": r["created_at"]}
                     for r in reversed(found)])

    @app.delete("/api/chat/sessions/{sid}")
    async def delete_session(sid: int):
        with db.tx() as c:
            c.execute("DELETE FROM messages WHERE session_id=?", (sid,))
            n = c.execute("DELETE FROM sessions WHERE id=? AND user_id=?", (sid, USER_ID)).rowcount
        if not n:
            raise ApiProblem(404, "not_found", "Session not found")
        return {"deleted": True}

    @app.post("/api/chat/cancel/{request_id}")
    async def chat_cancel(request_id: str):
        return {"cancelled": queue.cancel(request_id)}

    def past_turns(sid: int | None) -> list[dict[str, str]]:
        """Newest 12 messages, oldest first, without answers that relied on a book the learner has since removed."""
        if sid is None:
            return []
        out: list[dict[str, str]] = []
        books = present_books()
        for r in reversed(db.q("SELECT role, content, citations_json FROM messages WHERE session_id=? ORDER BY id DESC LIMIT 12", (sid,))):
            if r["role"] == "assistant" and any(not c["available"] for c in live_citations(r["citations_json"], books)):
                if out and out[-1]["role"] == "user":
                    out.pop()
                continue
            out.append({"role": r["role"], "content": r["content"]})
        return out

    def last_page(sid: int | None) -> tuple[str, int] | None:
        """The one page the previous answer was about."""
        row = db.q1("SELECT citations_json FROM messages WHERE session_id=? AND role='assistant' ORDER BY id DESC LIMIT 1", (sid,)) if sid else None
        cited = json.loads(row["citations_json"]) if row else []
        return (cited[0]["document_id"], cited[0]["page"]) if len(cited) == 1 else None

    def memory_items() -> list[str]:
        return [m["content"] for m in db.q("SELECT content FROM memory_items WHERE user_id=? ORDER BY id DESC LIMIT 8", (USER_ID,))]

    @app.post("/api/chat/prepare")
    async def chat_prepare(req: PrepareReq):
        """Let the model read the fixed part of the prompt while the learner is still talking. It keeps what it has read, so the
        first answer of a call starts sooner. Skipped when the tutor is busy; nothing is stored."""
        s = learning.settings()
        if queue.position() or not await queue.acquire(asyncio.Event()):
            return {"prepared": False}
        try:
            language = "english" if s["language"] == "auto" else "hindi" if s["language"] == "hinglish" else s["language"]
            core = prompts.system_prompt(req.role, s["explanation_style"], s["learner_name"], memory_items(), None, None, s["character"], language)
            async for _ in llm.stream_chat([{"role": "system", "content": core}, {"role": "user", "content": "Hello"}], think=s["think_level"],
                                           num_ctx=learning.context_size(), num_predict=1, temperature=0.3, keep_alive=learning.keep_alive()):
                pass
            return {"prepared": True}
        except LLMError:
            return {"prepared": False}
        finally:
            queue.release()

    @app.post("/api/chat/stream")
    async def chat_stream(req: ChatReq, request: Request):
        s, num_ctx = learning.settings(), learning.context_size()
        if queue.waiting >= queue.MAX_WAITING:  # refuse before anything is stored
            raise ApiProblem(429, "busy", "The tutor is still working on earlier questions. Wait for one to finish, then ask again.")
        t0, started_ns, spans, request_span = time.perf_counter(), time.time_ns(), {}, trace.get_current_span()

        def span(name: str) -> None:
            spans[name + "_ms"] = round((time.perf_counter() - t0) * 1000)
        if req.session_id is not None and not session_exists(req.session_id):
            raise ApiProblem(404, "not_found", "Session not found")
        history = past_turns(req.session_id)
        lesson_text, lesson_state, step_ids, lesson_title = "", None, [], ""
        if req.lesson_id:
            lesson_text, lesson_state, step_ids = lessons.tutor_context(req.lesson_id)
            lesson_title = lesson_state["concept"]
        intent = pipeline.classify(req.message, bool(history or lesson_state))
        teach, missing_page = req.teach, None
        about_me = req.tool is None and teach is None and req.lesson_id is None and req.source_mode is None and overview.asked(req.message)
        if about_me:
            lesson_text = await asyncio.to_thread(overview.block, db, lessons, study, req.message)
        elif req.tool is None and teach is None and req.lesson_id is None and req.source_mode is None and not req.document_ids and intent.kind != "chat":
            wanted = pipeline.book_page(req.message, library.list(), last_page(req.session_id), stay=req.voice or intent.follow_up)
            if wanted and wanted.page <= wanted.document["pages"]:
                teach = TeachReq(document_id=wanted.document["id"], page=wanted.page)
            elif wanted:
                missing_page = prompts.MISSING_PAGE.format(page=wanted.page, title=wanted.document["title"], pages=wanted.document["pages"])
        if teach is None and not about_me and req.tool not in ("translate", "summary"):  # those two work only on the learner's own text
            asked_before = [t["content"] for t in reversed(history) if t["role"] == "user"] if intent.follow_up else []
            computed = await asyncio.to_thread(facts.known, req.message, asked_before)
            if not computed and not lesson_text and len(re.findall(r"\d+", req.message)) < 3:  # a question with its own numbers gets no other example
                computed = lessons.example(" ".join([req.message, *asked_before[:1]]))
            lesson_text = "\n\n".join(x for x in (computed, lesson_text) if x)

        language = s["language"]
        if lesson_state:
            language = ("hindi" if language == "hindi" else "hinglish") if lesson_state["language"] == "hi" else (
                "auto" if language == "auto" else "english")
        language = intent.language or language
        if language == "auto":
            language = prompts.language_of([req.message, *(t["content"] for t in reversed(history) if t["role"] == "user")])
        if req.voice and language == "hinglish":
            language = "hindi"  # the Hindi voice can only pronounce Hindi written in its own script
        style = s["explanation_style"]
        if lesson_state:
            style = {"simple": "child" if style == "child" else "simple", "deep": "detailed"}.get(lesson_state["depth"], style)

        mode = req.source_mode or ("mixed" if req.use_documents else "general")
        citations: list[dict] = []
        blocks: list[str] = []
        ev: dict[str, Any] = {"hits": [], "enough": False, "missing": [], "conflict": False}
        tail: list[str] = []
        if teach is not None:
            page = await asyncio.to_thread(library.page, teach.document_id, teach.page)
            citations = [page["citation"]]
            blocks = [prompts.source_block(1, page["title"], page["page"], page["text"][:6000])]
            tail.append((prompts.VOICE_PAGE if req.voice else prompts.TEACH_PAGE).format(page=page["page"], title=page["title"]))
        elif about_me:
            tail.append(overview.NOTE)
        elif mode != "general":
            query = req.message
            if intent.follow_up:  # "why that row?" only makes sense with the topic it follows
                earlier = [t["content"] for t in history if t["role"] == "user"]
                query = f"{earlier[-1] if earlier else lesson_title} {req.message}"
            ev = await asyncio.to_thread(library.evidence, query, 4, req.document_ids or None)
            hits = ev["hits"] if ev["enough"] else []
            if hits and lesson_state and lesson_state["evidence"]:
                pinned = await asyncio.to_thread(library.passages, lesson_state["evidence"])
                ids = {p["chunk_id"] for p in pinned}
                hits = (pinned + [h for h in hits if h["chunk_id"] not in ids])[:4]
            citations = [public(h) for h in hits]
            blocks = [prompts.source_block(i, h["title"], h["page"], h["_text"][:1200]) for i, h in enumerate(hits, 1)]
            tail.append(prompts.EVIDENCE_NOTE[mode if hits else "none"])
            if hits and ev["conflict"]:
                tail.append(prompts.CONFLICT_NOTE)
        else:
            tail.append(prompts.EVIDENCE_NOTE["general"])
        refused = mode == "book" and teach is None and not citations

        skill_ctx = None
        if req.skill_id:
            row = db.q1("SELECT s.name, l.body_json FROM skills s JOIN lessons l ON l.skill_id=s.id WHERE s.id=?", (req.skill_id,))
            if row:
                skill_ctx = f"Skill: {row['name']}. Lesson summary: {json.loads(row['body_json'])['explanation'][:800]}"
        memory = memory_items()
        core = prompts.system_prompt(req.role, style, s["learner_name"], memory, skill_ctx, None, s["character"], "task" if req.tool == "translate" else language)
        if lesson_state:
            tail.append(prompts.SHOW_NOTE.format(example=step_ids[lesson_state["step"]]))
            if lesson_state["mode"] == "exam" and intent.kind in ("explain", "why", "define"):
                tail.append("The learner is preparing for a written exam: use definitions and points that earn marks.")
        if missing_page:
            tail.append(missing_page)
        if req.voice:
            tail.append(prompts.VOICE_CALL)
        elif req.tool:
            tail.append(tools.note(req.tool, req.message))
        elif teach is None and not about_me:
            child = style == "child" and lesson_state is None and prompts.wants_explaining(intent.kind, req.message)
            tail.append("THIS TURN: " + (prompts.CHILD_TURN if child else intent.note))
        # A translation chooses its own language, so the usual "answer in the learner's language" note would work against it.
        note = prompts.turn_language_note(language, req.message) if req.teach is None and req.tool != "translate" else None
        if blocks and teach is None and not req.voice:
            note = (note or "(Reply instructions:)")[:-1] + " Put the source number, such as [1], right after each statement you take from a source.)"
        if about_me:
            note = (note or "(Reply instructions:)")[:-1] + overview.LAST_WORD + ")"
        # The note goes only to the model; the stored message stays exactly what the learner typed.
        question = req.message + (f"\n\n{note}" if note else "")
        try:
            plan = pipeline.assemble(core, question, history, num_ctx, 450 if req.voice else tools.TOOLS[req.tool].answer_tokens if req.tool else intent.answer_tokens, s["think_level"],
                                     lesson=lesson_text, lesson_head="LEARNER RECORD:" if about_me else pipeline.ACTIVE_PROBLEM, sources=blocks, source_head=prompts.SOURCE_HEAD, tail="\n\n".join(tail))
        except pipeline.TooLong:
            raise ApiProblem(413, "too_long", "This question is too long for the model's current memory. Shorten it, or raise "
                             "the context size in Settings.") from None
        citations = citations[:plan.sources]

        span("prepared")
        now = iso(utcnow())
        with db.tx() as c:
            if req.session_id is None:
                title = (req.message.strip().splitlines() or ["Tutor chat"])[0]
                title = (f"{tools.TOOLS[req.tool].title}: {title}" if req.tool else title)[:60]
                sid = c.execute("INSERT INTO sessions (user_id,title,created_at,updated_at) VALUES (?,?,?,?)",
                                (USER_ID, title, now, now)).lastrowid
            else:
                sid = req.session_id
                # The learner may have deleted this session while retrieval was running.
                if not c.execute("SELECT 1 FROM sessions WHERE id=? AND user_id=?", (sid, USER_ID)).fetchone():
                    raise ApiProblem(404, "not_found", "Session not found")
            c.execute("INSERT INTO messages (session_id,role,tutor_role,content,citations_json,created_at) VALUES (?,?,?,?,?,?)",
                      (sid, "user", None, req.message, "[]", now))
        if req.exercise_id:
            learning.mark_aided(req.exercise_id)
        if req.lesson_id:
            lessons.set_session(req.lesson_id, sid)
        request_id = uuid.uuid4().hex[:12]
        cancel_ev = queue.register(request_id)

        def sse(event: str, data: Any) -> bytes:
            return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n".encode()

        async def watch_disconnect():
            while not cancel_ev.is_set():
                if await request.is_disconnected():
                    cancel_ev.set()
                    return
                await asyncio.sleep(0.5)

        saved = {"done": False}

        def save_assistant(content: str) -> int:
            saved["done"] = True
            mid = db.x("INSERT INTO messages (session_id,role,tutor_role,content,citations_json,created_at) VALUES (?,?,?,?,?,?)",
                       (sid, "assistant", req.role, content, json.dumps(citations), iso(utcnow()))).lastrowid
            db.x("UPDATE sessions SET updated_at=? WHERE id=?", (iso(utcnow()), sid))
            return mid

        asked_pages = set(pipeline._PAGE.findall(req.message))
        known_pages = asked_pages | {str(x) for c in citations for x in (c["page"], c.get("printed")) if x}

        async def gen():
            watcher = asyncio.create_task(watch_disconnect())
            text: list[str] = []
            links = pipeline.StepLinks(step_ids)
            acquired = False
            try:
                yield sse("meta", {"request_id": request_id, "session_id": sid, "queue_position": queue.position(),
                                   "citations": citations, "source_mode": mode, "conflict": bool(citations and ev["conflict"]),
                                   "evidence": "book" if citations else "record" if about_me else "none" if mode != "general" else "general",
                                   "intent": intent.kind, "lesson_id": req.lesson_id or (None if about_me else lessons.match(req.message))})
                if refused:  # nothing to ground an answer on, so the model is never asked to improvise one
                    answer = no_evidence_text(language, bool(library.list()), ev["missing"])
                    yield sse("token", {"text": answer})
                    mid = save_assistant(answer)
                    yield sse("done", {"message_id": mid, "tokens": 0, "first_token_ms": 0, "total_ms": 0, "tokens_per_sec": 0.0,
                                       "finish_reason": "no_evidence", "final_text": answer})
                    return
                yield sse("status", {"state": "queued"})
                acquired = await queue.acquire(cancel_ev)
                if not acquired:
                    yield sse("error", {"code": "cancelled", "message": "Cancelled before starting.", "request_id": request_id})
                    return
                span("queue_left")
                yield sse("status", {"state": "loading_model"})
                stats: dict[str, Any] = {}
                retried = False
                think, budget = s["think_level"], plan.num_predict
                while True:
                    state = None
                    agen = llm.stream_chat(plan.messages, think=think, num_ctx=num_ctx, num_predict=budget, temperature=0.3,
                                           keep_alive=learning.keep_alive())
                    stop = asyncio.create_task(cancel_ev.wait())
                    read = None
                    try:
                        while not cancel_ev.is_set():
                            read = asyncio.ensure_future(anext(agen))
                            await asyncio.wait((read, stop), return_when=asyncio.FIRST_COMPLETED)
                            if cancel_ev.is_set():
                                break
                            try:
                                ch = read.result()
                            except StopAsyncIteration:
                                break
                            finally:
                                read = None
                            if ch.kind == "thinking" and state != "thinking":
                                state = "thinking"
                                yield sse("status", {"state": "thinking"})
                            elif ch.kind == "content":
                                if state != "generating":
                                    state = "generating"
                                    spans.setdefault("first_text_ms", round((time.perf_counter() - t0) * 1000))
                                    yield sse("status", {"state": "generating"})
                                if (piece := links.push(ch.text) if step_ids else ch.text):
                                    text.append(piece)
                                    yield sse("token", {"text": piece})
                            elif ch.kind == "done":
                                stats = ch.stats
                    finally:
                        stop.cancel()
                        with CancelScope(shield=True):
                            if read is not None:
                                read.cancel()
                                await asyncio.gather(read, return_exceptions=True)
                            await agen.aclose()
                    if (rest := links.flush()):
                        text.append(rest)
                        yield sse("token", {"text": rest})
                    if cancel_ev.is_set() or "".join(text).strip() or retried:
                        break
                    # The model used its whole budget thinking. Try once more with more room and less thinking.
                    retried, think = True, "low"
                    budget = max(budget, min(budget * 2, num_ctx - plan.estimate - 16))
                    yield sse("status", {"state": "retrying"})
                content = "".join(text)
                if cancel_ev.is_set():
                    save_assistant(content + pipeline.STOPPED)
                    yield sse("error", {"code": "cancelled", "message": "Generation stopped.", "request_id": request_id})
                    return
                if not content.strip():
                    saved["done"] = True
                    yield sse("error", {"code": "empty_answer", "request_id": request_id, "message":
                                        "The model finished without writing an answer. Ask again, or lower the thinking level in Settings."})
                    return
                checked = pipeline.check_references(content, len(citations), known_pages) if citations else pipeline.Checked(pipeline.plain_references(content, keep=False))
                finish = stats.get("finish_reason") or "stop"
                mid = save_assistant(checked.text + (pipeline.CUT_OFF if finish == "length" else ""))
                yield sse("done", {"message_id": mid, "tokens": stats.get("tokens", len(text)),
                                   "first_token_ms": stats.get("first_token_ms", 0), "total_ms": stats.get("total_ms", 0),
                                   "tokens_per_sec": stats.get("tokens_per_sec", 0.0), "finish_reason": finish,
                                   "final_text": checked.text, "used": checked.used, "removed_refs": checked.removed,
                                   "unknown_pages": checked.unknown_pages, "step": links.step, "retried": retried,
                                   "prompt_tokens": stats.get("prompt_tokens"), "dropped_turns": plan.dropped_turns})
            except LLMError as e:
                spans["error"] = e.code
                yield sse("error", {"code": e.code, "message": e.message, "request_id": request_id})
            finally:
                span("finished")
                events.write("answer", rid=getattr(request.state, "rid", ""), generation=request_id, passages=len(citations), context=num_ctx, **spans)
                tracing.add_answer(tracer, request_span, started_ns, spans, len(citations))
                watcher.cancel()
                if acquired and not saved["done"] and text:
                    # client went away mid-answer: keep what was generated so history stays consistent
                    try:
                        save_assistant("".join(text) + pipeline.STOPPED)
                    except Exception:
                        log.exception("could not save partial answer")
                if acquired:
                    queue.release()
                queue.release_id(request_id)

        return StreamingResponse(gen(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})
