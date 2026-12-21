"""MentorOS local orchestrator (FastAPI). Binds to 127.0.0.1 only."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import hmac
import logging
import json
import shutil
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any, Literal

from anyio import CancelScope
from fastapi import FastAPI, File, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from app.config import Config
from app.db import USER_ID, Database, iso, utcnow
from modules.avatar import MAX_AVATAR_BYTES, AvatarError, AvatarStore
from modules.game import engine
from modules.llm.base import GenerationQueue, LLMError
from modules.llm.fixture import FixtureLLM
from modules.llm.ollama import OllamaLLM
from modules.minipy.interpreter import Interpreter
from modules.rag.library import Library, LibraryError, validate_quiz_question
from modules.tutor import prompts
from modules.tutor.content import seed
from modules.tutor.service import ApiProblem, Learning
from modules.voice.kokoro import KokoroVoice
from modules.voice.piper import Piper, VoiceError
from modules.voice.mastering import master_wav
from modules.voice.stt import MAX_AUDIO_BYTES, SpeechToText
from modules.viz.service import VizProblem, VizService

API_VERSION = "1"
DOCUMENT_IMPORT_PATH = "/api/documents/import"
AVATAR_MODEL_PATH = "/api/avatar/model"

_EXPECTED_SCHEMA: dict[str, str] | None = None


def validate_backup(path: Path) -> str | None:
    """Reject anything that isn't a MentorOS database with exactly our schema (no extra triggers/views/tables)."""
    global _EXPECTED_SCHEMA
    if _EXPECTED_SCHEMA is None:
        ref = Database(":memory:")
        _EXPECTED_SCHEMA = {r["name"]: r["type"] for r in ref.q("SELECT name, type FROM sqlite_master")}
        ref.close()
    try:
        c = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
        try:
            c.execute("PRAGMA trusted_schema=OFF")
            if c.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                return "the file is damaged"
            found = {n: t for n, t in c.execute("SELECT name, type FROM sqlite_master")}
            extra = sorted(n for n, t in found.items() if _EXPECTED_SCHEMA.get(n) != t)
            if extra:
                return "unexpected database objects: " + ", ".join(extra[:5])
            for (v,) in c.execute("SELECT value FROM settings"):
                json.loads(v)
        finally:
            c.close()
    except (sqlite3.Error, ValueError) as e:
        return f"not a valid MentorOS database ({str(e)[:80]})"
    return None

log = logging.getLogger("mentoros")


# ---------------- request models ----------------
class AttemptReq(BaseModel):
    exercise_id: str = Field(max_length=200)
    answer: str = Field(max_length=20000)
    duration_ms: int = Field(ge=0)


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


class ReviewReq(BaseModel):
    review_id: int
    answer: str = Field(max_length=20000)
    duration_ms: int = Field(ge=0)


class QuizReq(BaseModel):
    n: int = Field(default=3, ge=1, le=5)
    page: int | None = Field(default=None, ge=1)


class MemoryReq(BaseModel):
    kind: Literal["misconception", "preference", "note"]
    content: str = Field(min_length=1, max_length=1000)
    skill_id: str | None = None


class SettingsReq(BaseModel):
    explanation_style: Literal["simple", "detailed", "socratic"] | None = None
    num_ctx: int | None = Field(default=None, ge=2048, le=32768)
    think_level: Literal["low", "medium", "high"] | None = None
    tts_enabled: bool | None = None
    learner_name: str | None = Field(default=None, max_length=60)
    voice_engine: Literal["auto", "kokoro", "piper", "browser"] | None = None
    voice_id: str | None = Field(default=None, max_length=120)
    voice_preset: Literal["calm_friend", "cheerful_anime", "wise_mentor", "storyteller", "energetic_coach", "robot",
                          "custom"] | None = None
    voice_rate: float | None = Field(default=None, ge=0.5, le=2.0)
    voice_pitch: float | None = Field(default=None, ge=0.0, le=2.0)
    character: CharacterReq | None = None
    language: Literal["auto", "english", "hinglish", "hindi"] | None = None


HEX = r"^#[0-9a-fA-F]{6}$"


class CharacterReq(BaseModel):
    name: str = Field(min_length=1, max_length=30)
    personality: Literal["calm_friend", "cheerful", "wise_mentor", "playful_rival", "cool_senpai", "shy_genius"]
    hair_style: Literal["long", "short", "twin_tails", "ponytail", "spiky", "bob"]
    hair_color: str = Field(pattern=HEX)
    eye_color: str = Field(pattern=HEX)
    skin_tone: str = Field(pattern=HEX)
    outfit_color: str = Field(pattern=HEX)
    accessory: Literal["none", "glasses", "ribbon", "headphones", "cat_ears", "star_clip"]


class VizGenerateReq(BaseModel):
    prompt: str = Field(default="", max_length=500)
    quality: Literal["low", "medium", "high"] = "medium"
    template: str | None = Field(default=None, max_length=40)
    params: dict[str, float | int | str] | None = None


class VizParamsReq(BaseModel):
    params: dict[str, float | int | str]


class VizTranslateReq(BaseModel):
    language: Literal["english", "hinglish", "hindi"]


class VizRenderReq(BaseModel):
    quality: Literal["low", "medium", "high"] = "low"
    kind: Literal["png", "mp4"] = "png"


class SpeakReq(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    voice_id: str = Field(default="", max_length=120)
    rate: float = Field(default=1.0, ge=0.5, le=2.0)


class RunReq(BaseModel):
    tool: str
    code: str = Field(default="", max_length=20000)
    trace: bool = False


class ClockReq(BaseModel):
    advance_days: float = Field(default=0, ge=0, le=400)
    reset: bool = False


class RestoreReq(BaseModel):
    name: str


class DeleteAllReq(BaseModel):
    confirm: str
    include_backups: bool = False


def err(status: int, code: str, message: str, request_id: str | None = None) -> JSONResponse:
    body: dict[str, Any] = {"error": {"code": code, "message": message}}
    if request_id:
        body["error"]["request_id"] = request_id
    return JSONResponse(body, status_code=status, headers={"Cache-Control": "no-store"})


def create_app(config: Config | None = None, llm=None, stt_factory=None) -> FastAPI:
    cfg = config or Config()
    db = Database(cfg.db_path)
    seed(db)
    if llm is None:
        llm = FixtureLLM() if cfg.llm_mode == "fixture" else OllamaLLM(
            cfg.ollama_url, cfg.model, first_token_timeout=cfg.first_token_timeout_s, total_timeout=cfg.total_timeout_s)
    queue = GenerationQueue()
    learning = Learning(db, llm, queue)
    library = Library(db, cfg.data_dir, cfg.max_upload_bytes)
    piper = Piper(cfg.data_dir)
    avatar = AvatarStore(cfg.data_dir)
    kokoro = KokoroVoice(cfg.data_dir)
    stt = SpeechToText(cfg.data_dir, factory=stt_factory)
    viz = VizService(db, learning, queue, cfg.data_dir)

    hooks: dict[str, list] = {"start": [], "stop": []}

    @asynccontextmanager
    async def lifespan(_app):
        for fn in hooks["start"]:
            await fn()
        try:
            yield
        finally:
            for fn in hooks["stop"]:
                await fn()

    app = FastAPI(title="MentorOS", version=API_VERSION, docs_url=None, redoc_url=None, openapi_url=None,
                  lifespan=lifespan)
    app.state.cfg, app.state.db, app.state.llm, app.state.queue = cfg, db, llm, queue
    app.state.learning, app.state.library = learning, library

    auto_every = float(__import__("os").environ.get("MENTOROS_AUTOBACKUP_SECONDS", "3600"))

    def auto_backup(keep: int = 24) -> Path | None:
        bdir = cfg.data_dir / "backups"
        autos = sorted(bdir.glob("auto-*.db"))
        if autos and time.time() - autos[-1].stat().st_mtime < auto_every * 0.9:
            return None
        dest = bdir / f"auto-{time.strftime('%Y%m%d-%H%M%S', time.gmtime())}.db"
        with db._lock:
            target = sqlite3.connect(str(dest))
            db.conn.backup(target)
            target.close()
        for old in sorted(bdir.glob("auto-*.db"))[:-keep]:
            old.unlink(missing_ok=True)
        return dest

    app.state.auto_backup = auto_backup

    async def backup_loop():
        while True:
            try:
                await asyncio.to_thread(auto_backup)
            except Exception:
                log.exception("automatic backup failed")
            await asyncio.sleep(max(60.0, auto_every / 6))

    async def _start_backups():
        if auto_every > 0:
            app.state.backup_task = asyncio.create_task(backup_loop())

    async def _stop_backups():
        t = getattr(app.state, "backup_task", None)
        if t:
            t.cancel()

    hooks["start"].append(_start_backups)

    # Voice warm-up: load Whisper and Kokoro once, shortly after start, only when enough RAM is free
    # (GPT-OSS needs most of it). Turns the first call turn from "load + run" into "run".
    app.state.voice_warm = {"state": "pending", "stt": False, "kokoro": False, "detail": ""}

    def voice_warm_up():
        import os
        import threading
        from modules.viz.service import memory_gb

        if os.environ.get("MENTOROS_VOICE_WARMUP", "1") == "0":
            app.state.voice_warm.update(state="off", detail="disabled by MENTOROS_VOICE_WARMUP=0")
            return

        def run():
            delay = float(os.environ.get("MENTOROS_VOICE_WARMUP_DELAY", "15"))
            threading.Event().wait(delay)
            w = app.state.voice_warm
            w["state"] = "running"
            _, free = memory_gb()
            if free and free < 3.5:
                w.update(state="skipped", detail=f"only {free:.1f} GB RAM free")
                return
            w["stt"] = stt.status().get("available", False) and stt.warm_up()
            _, free = memory_gb()
            if not free or free >= 2.5:
                w["kokoro"] = kokoro.warm_up()
            w["state"] = "done"

        threading.Thread(target=run, name="voice-warm-up", daemon=True).start()

    async def _start_voice_warm_up():
        voice_warm_up()

    hooks["start"].append(_start_voice_warm_up)
    hooks["stop"].append(_stop_backups)

    allowed_hosts = {f"127.0.0.1:{cfg.port}", f"localhost:{cfg.port}", *cfg.extra_hosts}
    max_request_body = 51 * 1024 * 1024
    max_import_body = cfg.max_upload_bytes + 1024 * 1024  # multipart overhead

    @app.middleware("http")
    async def security(request: Request, call_next):
        rid = uuid.uuid4().hex[:12]
        request.state.rid = rid
        host = request.headers.get("host", "")
        if host not in allowed_hosts:
            return err(403, "bad_host", "Requests must target 127.0.0.1 (DNS-rebinding protection).", rid)
        origin = request.headers.get("origin")
        if origin and origin not in cfg.allowed_origins:
            return err(403, "bad_origin", "Cross-origin requests are not allowed.", rid)
        path = request.url.path
        if "\x00" in path:
            return err(400, "bad_path", "Invalid path.", rid)
        try:
            clen = int(request.headers.get("content-length") or 0)
        except ValueError:
            return err(400, "bad_request", "Invalid Content-Length.", rid)
        max_body = max_import_body if path == DOCUMENT_IMPORT_PATH and request.method == "POST" else (
            MAX_AVATAR_BYTES + 1024 * 1024 if path == AVATAR_MODEL_PATH and request.method == "POST" else max_request_body)
        if clen > max_body or (request.method in ("POST", "PUT") and "chunked" in request.headers.get("transfer-encoding", "")):
            return err(413, "too_large", "Request body is too large.", rid)
        if path.startswith("/api/") and path != "/api/health":
            tok = request.headers.get("x-mentoros-token", "")
            if not hmac.compare_digest(tok, cfg.token):
                return err(401, "unauthorized", "Missing or invalid local token.", rid)
        try:
            resp = await call_next(request)
        except Exception:  # never leak internals to the client; log locally
            log.exception("request %s failed: %s %s", rid, request.method, path)
            return err(500, "internal_error", "Unexpected error. See the backend log.", rid)
        resp.headers["X-Request-ID"] = rid
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Referrer-Policy"] = "no-referrer"
        if path.startswith("/api/"):
            resp.headers["Cache-Control"] = "no-store"
        else:
            resp.headers["Content-Security-Policy"] = (
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; "
                "connect-src 'self' blob:; font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; "
                "form-action 'self'")
        return resp

    @app.exception_handler(ApiProblem)
    async def _ap(request: Request, e: ApiProblem):
        return err(e.status, e.code, e.message, getattr(request.state, "rid", None))

    @app.exception_handler(LibraryError)
    async def _le(request: Request, e: LibraryError):
        return err(e.status, e.code, e.message, getattr(request.state, "rid", None))

    @app.exception_handler(VizProblem)
    async def _vz(request: Request, e: VizProblem):
        return err(e.status, e.code, e.message, getattr(request.state, "rid", None))

    @app.exception_handler(AvatarError)
    async def _av(request: Request, e: AvatarError):
        return err(e.status, e.code, e.message, getattr(request.state, "rid", None))

    @app.exception_handler(VoiceError)
    async def _vo(request: Request, e: VoiceError):
        return err(e.status, e.code, e.message, getattr(request.state, "rid", None))

    @app.exception_handler(LLMError)
    async def _llm(request: Request, e: LLMError):
        return err(503, e.code, e.message, getattr(request.state, "rid", None))

    from fastapi.exceptions import RequestValidationError

    @app.exception_handler(RequestValidationError)
    async def _ve(request: Request, e: RequestValidationError):
        first = e.errors()[0] if e.errors() else {}
        loc = ".".join(str(x) for x in first.get("loc", []) if x != "body")
        return err(422, "validation_error", f"Invalid request: {loc} {first.get('msg', '')}".strip(),
                   getattr(request.state, "rid", None))

    # ---------------- health ----------------
    @app.get("/api/health")
    async def health():
        st = await llm.status()
        try:
            db.q1("SELECT 1")
            db_ok = True
        except sqlite3.Error:
            db_ok = False
        llm_info = {"mode": llm.mode, "model": llm.model, "reachable": st["reachable"],
                    "model_installed": st["model_installed"], "loaded": st["loaded"],
                    "num_ctx": learning.settings()["num_ctx"]}
        if st.get("detail"):
            llm_info["detail"] = st["detail"]
        ok = db_ok and st["reachable"] and st["model_installed"]
        return {"status": "ok" if ok else "degraded", "api_version": API_VERSION, "llm": llm_info, "db_ok": db_ok,
                "queue": {"busy": queue.busy, "waiting": queue.waiting},
                "features": {"rag": "fts5-bm25", "code_runner": "minipy", "native_python_runner": "disabled",
                             "voice_tts": "kokoro" if kokoro.available() else "piper" if piper.catalog()["piper"]["available"] else "browser-local-voices",
                             "voice_stt": "faster-whisper" if stt.status()["available"] else "not_available"}}

    # ---------------- skills / learning ----------------
    @app.get("/api/skills")
    async def skills():
        return engine.skill_summaries(db)

    @app.get("/api/skills/{skill_id}/lesson")
    async def lesson(skill_id: str):
        return learning.lesson(skill_id)

    @app.post("/api/learning/exercises/{exercise_id}/hint")
    async def hint(exercise_id: str):
        return learning.hint(exercise_id)

    @app.post("/api/learning/attempts")
    async def attempt(req: AttemptReq):
        # grading runs learner code in MiniPy: keep it off the event loop
        return await asyncio.to_thread(learning.attempt, req.exercise_id, req.answer, req.duration_ms)

    @app.post("/api/learning/attempts/{attempt_id}/feedback")
    async def feedback(attempt_id: int):
        return await learning.feedback(attempt_id)

    @app.post("/api/learning/practice/{skill_id}")
    async def practice(skill_id: str):
        return await learning.practice(skill_id)

    # ---------------- reviews ----------------
    @app.get("/api/reviews/due")
    async def reviews_due():
        return learning.reviews_due()

    @app.get("/api/reviews/upcoming")
    async def reviews_upcoming():
        return learning.reviews_upcoming()

    @app.post("/api/reviews/complete")
    async def reviews_complete(req: ReviewReq):
        return learning.complete_review(req.review_id, req.answer, req.duration_ms)

    # ---------------- progress ----------------
    @app.get("/api/progress")
    async def progress():
        return engine.progress(db)

    @app.get("/api/xp/ledger")
    async def ledger():
        return [dict(r) for r in db.q("SELECT event_key, amount, reason, created_at FROM xp_ledger WHERE user_id=? "
                                      "ORDER BY id DESC", (USER_ID,))]

    # ---------------- chat ----------------
    def _citation(c: dict) -> dict:
        return {k: v for k, v in c.items() if not k.startswith("_")}

    @app.get("/api/chat/sessions")
    async def sessions():
        return [dict(r) for r in db.q("SELECT id,title,created_at,updated_at FROM sessions WHERE user_id=? "
                                      "ORDER BY updated_at DESC", (USER_ID,))]

    @app.get("/api/chat/sessions/{sid}/messages")
    async def session_messages(sid: int):
        if not db.q1("SELECT 1 FROM sessions WHERE id=? AND user_id=?", (sid, USER_ID)):
            raise ApiProblem(404, "not_found", "Session not found")
        return [{"id": r["id"], "session_id": r["session_id"], "role": r["role"], "tutor_role": r["tutor_role"],
                 "content": r["content"], "citations": json.loads(r["citations_json"]), "created_at": r["created_at"]}
                for r in db.q("SELECT * FROM messages WHERE session_id=? ORDER BY id", (sid,))]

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

    @app.post("/api/chat/stream")
    async def chat_stream(req: ChatReq, request: Request):
        s = learning.settings()
        now = iso(utcnow())
        if req.session_id is not None:
            if not db.q1("SELECT 1 FROM sessions WHERE id=? AND user_id=?", (req.session_id, USER_ID)):
                raise ApiProblem(404, "not_found", "Session not found")
            sid = req.session_id
        citations: list[dict] = []
        sources = None
        teach_note = None
        if req.teach is not None:
            page = await asyncio.to_thread(library.page, req.teach.document_id, req.teach.page)
            citations = [page["citation"]]
            sources = [(1, page["title"], page["page"], page["text"][:6000])]
            teach_note = prompts.TEACH_PAGE.format(page=page["page"], title=page["title"])
        elif req.use_documents:
            hits = await asyncio.to_thread(library.search, req.message, k=4,
                                           document_ids=req.document_ids or None)
            citations = [_citation(h) for h in hits]
            sources = [(i + 1, h["title"], h["page"], h["_text"][:1200]) for i, h in enumerate(hits)]
        if req.session_id is None:
            title = (req.message.strip().splitlines() or ["Tutor chat"])[0][:60]
            sid = db.x("INSERT INTO sessions (user_id,title,created_at,updated_at) VALUES (?,?,?,?)",
                       (USER_ID, title, now, now)).lastrowid
        elif (req.teach is not None or req.use_documents) and not db.q1(
                "SELECT 1 FROM sessions WHERE id=? AND user_id=?", (sid, USER_ID)):
            # The learner may delete this session while retrieval is running.
            raise ApiProblem(404, "not_found", "Session not found")
        if req.exercise_id:
            learning.mark_aided(req.exercise_id)
        skill_ctx = None
        if req.skill_id:
            row = db.q1("SELECT s.name, l.body_json FROM skills s JOIN lessons l ON l.skill_id=s.id WHERE s.id=?",
                        (req.skill_id,))
            if row:
                lb = json.loads(row["body_json"])
                skill_ctx = f"Skill: {row['name']}. Lesson summary: {lb['explanation'][:800]}"
        memory = [m["content"] for m in db.q("SELECT content FROM memory_items WHERE user_id=? ORDER BY id DESC LIMIT 8",
                                             (USER_ID,))]
        history = db.q("SELECT role, content FROM messages WHERE session_id=? ORDER BY id DESC LIMIT 12", (sid,))
        system = prompts.system_prompt(req.role, s["explanation_style"], s["learner_name"], memory, skill_ctx, sources,
                                       s["character"], s["language"])
        if teach_note:
            system += "\n\n" + teach_note
        msgs = [{"role": "system", "content": system}]
        msgs += [{"role": r["role"], "content": r["content"]} for r in reversed(history)]
        note = prompts.turn_language_note(s["language"], req.message) if req.teach is None else None
        # The note goes only to the model; the stored message (below) stays exactly what the learner typed.
        msgs.append({"role": "user", "content": req.message + (f"\n\n{note}" if note else "")})
        db.x("INSERT INTO messages (session_id,role,tutor_role,content,citations_json,created_at) VALUES (?,?,?,?,?,?)",
             (sid, "user", None, req.message, "[]", now))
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
            mid = db.x("INSERT INTO messages (session_id,role,tutor_role,content,citations_json,created_at) "
                       "VALUES (?,?,?,?,?,?)", (sid, "assistant", req.role, content, json.dumps(citations),
                                                iso(utcnow()))).lastrowid
            db.x("UPDATE sessions SET updated_at=? WHERE id=?", (iso(utcnow()), sid))
            return mid

        async def gen():
            watcher = asyncio.create_task(watch_disconnect())
            text: list[str] = []
            acquired = False
            try:
                yield sse("meta", {"request_id": request_id, "session_id": sid, "queue_position": queue.position(),
                                   "citations": citations})
                yield sse("status", {"state": "queued"})
                acquired = await queue.acquire(cancel_ev)
                if not acquired:
                    yield sse("error", {"code": "cancelled", "message": "Cancelled before starting.", "request_id": request_id})
                    return
                yield sse("status", {"state": "loading_model"})
                stats: dict[str, Any] = {}
                state = None
                agen = llm.stream_chat(msgs, think=s["think_level"], num_ctx=s["num_ctx"])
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
                                yield sse("status", {"state": "generating"})
                            text.append(ch.text)
                            yield sse("token", {"text": ch.text})
                        elif ch.kind == "done":
                            stats = ch.stats
                finally:
                    stop.cancel()
                    with CancelScope(shield=True):
                        if read is not None:
                            read.cancel()
                            await asyncio.gather(read, return_exceptions=True)
                        await agen.aclose()
                content = "".join(text)
                if cancel_ev.is_set():
                    content += "\n\n*(stopped)*"
                mid = save_assistant(content)
                if cancel_ev.is_set():
                    yield sse("error", {"code": "cancelled", "message": "Generation stopped.", "request_id": request_id})
                else:
                    yield sse("done", {"message_id": mid, "tokens": stats.get("tokens", len(text)),
                                       "first_token_ms": stats.get("first_token_ms", 0),
                                       "total_ms": stats.get("total_ms", 0),
                                       "tokens_per_sec": stats.get("tokens_per_sec", 0.0)})
            except LLMError as e:
                yield sse("error", {"code": e.code, "message": e.message, "request_id": request_id})
            finally:
                watcher.cancel()
                if acquired and not saved["done"] and text:
                    # client went away mid-answer: keep what was generated so history stays consistent
                    try:
                        save_assistant("".join(text) + "\n\n*(stopped)*")
                    except Exception:
                        log.exception("could not save partial answer")
                if acquired:
                    queue.release()
                queue.release_id(request_id)

        return StreamingResponse(gen(), media_type="text/event-stream",
                                 headers={"X-Accel-Buffering": "no"})

    # ---------------- documents ----------------
    @app.post(DOCUMENT_IMPORT_PATH)
    def doc_import(file: UploadFile = File(...)):
        return library.import_file(file.filename or "document", file.file)

    @app.get("/api/documents")
    async def docs():
        return library.list()

    @app.get("/api/documents/search")
    async def doc_search(q: str, k: int = 5):
        return [_citation(h) for h in library.search(q, k)]

    @app.get("/api/documents/{doc_id}/pages")
    async def doc_pages(doc_id: str):
        return await asyncio.to_thread(library.pages, doc_id)

    @app.delete("/api/documents/{doc_id}")
    async def doc_delete(doc_id: str):
        library.delete(doc_id)
        return {"deleted": True}

    @app.post("/api/documents/{doc_id}/quiz")
    async def doc_quiz(doc_id: str, req: QuizReq):
        chunks = library.quiz_chunks(doc_id, req.n, req.page)
        out = []
        last_error = None
        for ch in chunks:
            msgs = [{"role": "system", "content": prompts.BASE},
                    {"role": "user", "content": (
                        "Write ONE multiple-choice question that checks understanding of the passage below. "
                        "Give exactly 4 different options and the index (0-3) of the correct one. 'evidence' must be "
                        "an exact sentence copied word-for-word from the passage that proves the answer. Reply ONLY with "
                        "JSON: {\"questions\": [{\"question\": str, \"options\": [str,str,str,str], \"answer_index\": int, "
                        "\"evidence\": str}]}\n\nPASSAGE:\n" + ch["text"][:1800])}]
            for attempt in range(2):
                try:
                    data = await learning.generate_json(msgs, prompts.QUIZ_SCHEMA, timeout=300)
                except (LLMError, ValueError, asyncio.TimeoutError) as e:
                    last_error = getattr(e, "message", str(e))
                    break
                questions = data.get("questions") if isinstance(data, dict) else None
                v = (validate_quiz_question(questions[0], ch["text"])
                     if isinstance(questions, list) and questions else None)
                if not v:
                    if attempt == 0:
                        msgs[1]["content"] += (
                            "\n\nCopy the evidence sentence exactly, including its wording and punctuation. "
                            "Use a short phrase from that sentence as the correct option, and choose three "
                            "different distractors that do not occur in that sentence."
                        )
                    continue
                citation = {"chunk_id": ch["id"], "document_id": doc_id, "title": ch["title"], "page": ch["page"],
                            "snippet": ch["text"][:400], "score": 1.0}
                body = {"title": "Document quiz", "prompt": v["question"], "options": v["options"],
                        "answer_index": v["answer_index"], "evidence": v["evidence"], "citation": citation,
                        "hints": [f"Look at page {ch['page']} of {ch['title']}."]}
                pub = learning._store_generated("read.comprehension", "mcq", "easy", body)
                out.append({"exercise_id": pub["id"], "question": v["question"], "options": v["options"],
                            "evidence": v["evidence"], "citation": citation,
                            "label": "AI-generated practice — answer key is an estimate"})
                break
        if not out:
            raise ApiProblem(503, "quiz_unavailable", "Couldn't generate grounded questions"
                             + (f": {last_error}" if last_error else " that cite the document word-for-word. Try again."))
        return out

    # ---------------- memory ----------------
    @app.get("/api/memory")
    async def memory_list():
        return [dict(r) for r in db.q("SELECT id, kind, content, skill_id, created_at FROM memory_items WHERE user_id=? "
                                      "ORDER BY id DESC", (USER_ID,))]

    @app.post("/api/memory")
    async def memory_add(req: MemoryReq):
        mid = db.x("INSERT INTO memory_items (user_id,kind,content,skill_id,created_at) VALUES (?,?,?,?,?)",
                   (USER_ID, req.kind, req.content, req.skill_id, iso(utcnow()))).lastrowid
        return dict(db.q1("SELECT id, kind, content, skill_id, created_at FROM memory_items WHERE id=?", (mid,)))

    @app.delete("/api/memory/{mid}")
    async def memory_delete(mid: int):
        if not db.x("DELETE FROM memory_items WHERE id=? AND user_id=?", (mid, USER_ID)).rowcount:
            raise ApiProblem(404, "not_found", "Memory item not found")
        return {"deleted": True}

    # ---------------- settings ----------------
    @app.get("/api/settings")
    async def get_settings():
        return learning.settings()

    @app.put("/api/settings")
    async def put_settings(req: SettingsReq):
        for k, v in req.model_dump(exclude_none=True).items():
            db.set_setting(k, v)
        return learning.settings()

    # ---------------- data ----------------
    @app.get("/api/data/export")
    async def export():
        tables = ["skills", "attempts", "error_events", "mastery_evidence", "xp_ledger", "review_schedule",
                  "quest_progress", "documents", "memory_items", "sessions", "messages", "settings", "hint_usage", "visualizations", "viz_renders"]
        data = {t: [dict(r) for r in db.q(f"SELECT * FROM {t}")] for t in tables}
        data["exported_at"] = iso(utcnow())
        data["api_version"] = API_VERSION
        return Response(json.dumps(data, ensure_ascii=False, indent=1), media_type="application/json",
                        headers={"Content-Disposition": f'attachment; filename="mentoros-export-{iso(utcnow())[:10]}.json"'})

    backups = cfg.data_dir / "backups"

    @app.post("/api/data/backup")
    async def backup():
        name = f"mentoros-{utcnow().strftime('%Y%m%d-%H%M%S')}.db"
        dest = backups / name
        with db._lock:
            target = sqlite3.connect(str(dest))
            db.conn.backup(target)
            target.close()
        return {"name": name, "bytes": dest.stat().st_size}

    @app.get("/api/data/backups")
    async def list_backups():
        return [{"name": p.name, "bytes": p.stat().st_size,
                 "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(p.stat().st_mtime))}
                for p in sorted([*backups.glob("mentoros-*.db"), *backups.glob("auto-*.db")],
                                key=lambda x: x.stat().st_mtime, reverse=True)]

    @app.post("/api/data/restore")
    async def restore(req: RestoreReq):
        name = Path(req.name).name
        src = backups / name
        if (name != req.name or not name.startswith(("mentoros-", "auto-")) or not name.endswith(".db")
                or not src.is_file() or src.is_symlink()):
            raise ApiProblem(404, "not_found", "Backup not found")
        problem = await asyncio.to_thread(validate_backup, src)
        if problem:
            raise ApiProblem(422, "bad_backup", f"This backup can't be restored safely: {problem}")
        with db._lock:
            s = sqlite3.connect(str(src))
            s.backup(db.conn)
            s.close()
        db.migrate()
        seed(db)
        return {"restored": True}

    @app.delete("/api/data")
    async def delete_all(req: DeleteAllReq):
        if req.confirm != "DELETE":
            raise ApiProblem(422, "validation_error", 'Send {"confirm": "DELETE"} to erase all learner data.')
        with db.tx() as c:
            for t in ["chunks_fts", "chunks", "documents", "messages", "sessions", "memory_items", "error_events",
                      "mastery_evidence", "xp_ledger", "review_schedule", "quest_progress", "hint_usage", "attempts",
                      "settings"]:
                c.execute(f"DELETE FROM {t}")
            c.execute("DELETE FROM exercises WHERE source='generated'")
            c.execute("DELETE FROM viz_renders")
            c.execute("DELETE FROM visualizations")
        shutil.rmtree(cfg.data_dir / "documents", ignore_errors=True)
        if req.include_backups:  # backups hold copies of everything that was just erased
            for f in [*backups.glob("mentoros-*.db"), *backups.glob("auto-*.db")]:
                f.unlink(missing_ok=True)
        shutil.rmtree(cfg.data_dir / "viz", ignore_errors=True)
        shutil.rmtree(cfg.data_dir / "avatar", ignore_errors=True)
        (cfg.data_dir / "viz").mkdir(exist_ok=True)
        (cfg.data_dir / "documents").mkdir(exist_ok=True)
        return {"deleted": True}

    # ---------------- visualizations (contract 1.4) ----------------
    app.state.viz = viz

    @app.get("/api/viz/templates")
    async def viz_templates():
        return viz.templates()

    @app.get("/api/viz/capabilities")
    async def viz_capabilities():
        return await asyncio.to_thread(viz.capabilities)

    @app.post("/api/viz/generate")
    async def viz_generate(req: VizGenerateReq):
        if not req.prompt.strip() and not req.template:
            raise ApiProblem(422, "validation_error", "Tell me what to visualize (a prompt or a template).")
        return await viz.generate(req.prompt, req.quality, req.template, req.params)

    @app.get("/api/viz")
    async def viz_list():
        return viz.list()

    @app.get("/api/viz/jobs/{job_id}")
    async def viz_job(job_id: str):
        return viz.job(job_id)

    @app.post("/api/viz/jobs/{job_id}/cancel")
    async def viz_job_cancel(job_id: str):
        return {"cancelled": viz.cancel_job(job_id)}

    @app.post("/api/viz/from-attempt/{attempt_id}")
    async def viz_from_attempt(attempt_id: int):
        return await asyncio.to_thread(viz.from_attempt, attempt_id)

    @app.get("/api/viz/{viz_id}")
    async def viz_get(viz_id: str):
        return viz.get(viz_id)

    @app.delete("/api/viz/{viz_id}")
    async def viz_delete(viz_id: str):
        viz.delete(viz_id)
        return {"deleted": True}

    @app.post("/api/viz/{viz_id}/params")
    async def viz_params(viz_id: str, req: VizParamsReq):
        return await asyncio.to_thread(viz.with_params, viz_id, req.params)

    @app.post("/api/viz/{viz_id}/translate")
    async def viz_translate(viz_id: str, req: VizTranslateReq):
        return await viz.translate(viz_id, req.language)

    @app.post("/api/viz/{viz_id}/render")
    async def viz_render(viz_id: str, req: VizRenderReq):
        return viz.start_render(viz_id, req.quality, req.kind)

    @app.get("/api/viz/{viz_id}/files/{name}")
    async def viz_file(viz_id: str, name: str):
        p = viz.file_path(viz_id, name)
        return FileResponse(p, media_type="video/mp4" if p.suffix == ".mp4" else "image/png",
                            headers={"Cache-Control": "no-store"})

    # ---------------- avatar (the learner's own VRM tutor model) ----------------
    @app.get(AVATAR_MODEL_PATH)
    async def avatar_status():
        return avatar.status()

    @app.post(AVATAR_MODEL_PATH)
    def avatar_upload(file: UploadFile = File(...)):
        return avatar.save(file.filename or "model.vrm", file.file)

    @app.get(AVATAR_MODEL_PATH + "/file")
    async def avatar_file():
        if not avatar.path.is_file():
            raise ApiProblem(404, "not_found", "No custom 3D model is installed.")
        return FileResponse(avatar.path, media_type="model/gltf-binary", headers={"Cache-Control": "no-store"})

    @app.delete(AVATAR_MODEL_PATH)
    async def avatar_delete():
        avatar.delete()
        return {"deleted": True}

    # ---------------- voice ----------------
    @app.get("/api/voice/voices")
    async def voices():
        return {**piper.catalog(), "kokoro": kokoro.catalog()}

    @app.get("/api/voice/stt")
    async def stt_status():
        return {**stt.status(), "warm_up": dict(app.state.voice_warm)}

    @app.post("/api/voice/transcribe")
    async def transcribe(audio: UploadFile = File(...), language: str = "auto"):
        data = await audio.read(MAX_AUDIO_BYTES + 1)
        name = (audio.filename or "").lower()
        suffix = next((x for x in (".wav", ".ogg", ".mp4", ".m4a") if name.endswith(x)), ".webm")
        return await asyncio.to_thread(stt.transcribe, data, language, suffix)

    @app.post("/api/voice/speak")
    async def speak(req: SpeakReq):
        engine = kokoro if req.voice_id.startswith("kokoro-") else piper
        wav = await asyncio.to_thread(lambda: master_wav(engine.speak(req.text, req.voice_id, req.rate)))
        return Response(wav, media_type="audio/wav", headers={"Cache-Control": "no-store", "X-MentorOS-Audio": "mastered"})

    # ---------------- tools ----------------
    @app.post("/api/tools/run")
    async def tools_run(req: RunReq):
        if req.tool == "python_native":
            raise ApiProblem(403, "runner_disabled", "Native Python execution is disabled: no isolated sandbox is "
                             "available. Use MiniPy (tool='minipy').")
        if req.tool != "minipy":
            raise ApiProblem(404, "unknown_tool", f"Unknown tool {req.tool}")

        def _run():
            it = Interpreter(trace=req.trace)
            return it.run(req.code)

        out = await asyncio.to_thread(_run)
        res: dict[str, Any] = {"ok": out.ok, "output": out.output, "steps": out.steps, "truncated": out.truncated}
        if out.error:
            res["error"] = str(out.error)
            if out.error.line:
                res["error_line"] = out.error.line
        if req.trace:
            res["trace"] = [{"line": t.line, "vars": t.vars, "output_len": t.output_len} for t in out.trace]
        return res

    # ---------------- QA-only test clock (disabled unless MENTOROS_TEST_CLOCK=1) ----------------
    if __import__("os").environ.get("MENTOROS_TEST_CLOCK") == "1":
        from app import db as dbmod

        @app.post("/api/test/clock")
        async def test_clock(req: ClockReq):
            if req.reset:
                dbmod.set_clock(None)
            else:
                dbmod.set_clock(dbmod.utcnow() + __import__("datetime").timedelta(days=req.advance_days))
            return {"now": iso(dbmod.utcnow()), "frozen": not req.reset}

    # ---------------- UI ----------------
    @app.get("/{full_path:path}")
    async def ui(full_path: str):
        dist = cfg.ui_dist
        if full_path.startswith("api/"):
            return err(404, "not_found", "Unknown API route")
        target = (dist / full_path).resolve() if full_path else None
        if target and target.is_file() and dist.resolve() in target.parents and target.name != "index.html":
            return FileResponse(target)
        index = dist / "index.html"
        if not index.exists():
            return HTMLResponse("<h1>MentorOS backend is running</h1><p>The UI isn't built yet. Run scripts\\setup.ps1.</p>")
        html = index.read_text(encoding="utf-8")
        meta = f'<meta name="mentoros-token" content="{cfg.token}">'
        html = html.replace("<head>", "<head>\n    " + meta, 1)
        return HTMLResponse(html, headers={"Cache-Control": "no-store"})

    return app
