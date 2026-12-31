"""MentorOS local orchestrator (FastAPI). Binds to 127.0.0.1 only."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import hmac
import logging
import json
import math
import os
import shutil
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, File, Query, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from pydantic import BaseModel, Field

from app import chapters as chapter_routes
from app import chat, ops, study, tracing
from app.config import Config
from app.chat import rows
from app.db import MIGRATIONS, USER_ID, Database, iso, utcnow
from modules.avatar import MAX_AVATAR_BYTES, AvatarError, AvatarStore
from modules.game import engine
from modules.lessons.service import LessonProblem, Lessons
from modules.study import today
from modules.study.chapters import Chapters
from modules.study.service import Study
from modules.llm.base import GenerationQueue, LLMError
from modules.llm.fixture import FixtureLLM
from modules.llm.ollama import OllamaLLM
from modules.minipy.interpreter import Interpreter
from modules.rag.library import Library, LibraryError, validate_quiz_question
from modules.tutor import pipeline, prompts, tools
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
OPEN_PATHS = {"/api/health", "/api/live", "/api/ready"}  # no learner data in these



def _expected_schema() -> dict[str, str]:
    ref = Database(":memory:")
    try:
        return {r["name"]: r["type"] for r in ref.q("SELECT name, type FROM sqlite_master")}
    finally:
        ref.close()


def validate_backup(path: Path) -> str | None:
    """Reject anything that isn't a MentorOS database with exactly our schema (no extra triggers/views/tables)."""
    expected = _expected_schema()
    try:
        c = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
        try:
            c.execute("PRAGMA trusted_schema=OFF")
            if c.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                return "the file is damaged"
            found = {n: t for n, t in c.execute("SELECT name, type FROM sqlite_master")}
            extra = sorted(n for n, t in found.items() if expected.get(n) != t)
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
    explanation_style: Literal["child", "simple", "detailed", "socratic"] | None = None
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
    low_memory: bool | None = None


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


class ClientErrorReq(BaseModel):
    kind: str = Field(pattern=r"^[A-Za-z]{1,60}$")
    screen: str = Field(default="", pattern=r"^[a-z0-9]{0,20}$")
    place: str = Field(default="", pattern=r"^[A-Za-z0-9_.:-]{0,120}$")


class FlagReq(BaseModel):
    on: bool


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
    lessons = Lessons(db)
    piper = Piper(cfg.data_dir)
    avatar = AvatarStore(cfg.data_dir)
    kokoro = KokoroVoice(cfg.data_dir)
    stt = SpeechToText(cfg.data_dir, factory=stt_factory)
    viz = VizService(db, learning, queue, cfg.data_dir)

    study_tools = Study(db, lessons)
    chapters = Chapters(db)
    events, metrics, limiter, repeats = ops.EventLog(cfg.data_dir / "logs"), ops.Metrics(), ops.RateLimiter(), ops.Repeats()
    tracer = tracing.provider(cfg.data_dir / "logs")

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
                  lifespan=lifespan, telemetry=tracing.fastapi_options(tracer))
    app.state.cfg, app.state.db, app.state.llm, app.state.queue = cfg, db, llm, queue
    app.state.learning, app.state.library = learning, library

    auto_every = float(os.environ.get("MENTOROS_AUTOBACKUP_SECONDS", "3600"))
    app.state.backup_state = {"ok": True, "detail": ""}

    def auto_backup(keep: int = 24) -> Path | None:
        bdir = cfg.data_dir / "backups"
        autos = sorted(bdir.glob("auto-*.db"))
        if autos and time.time() - autos[-1].stat().st_mtime < auto_every * 0.9:
            return None
        if shutil.disk_usage(bdir).free < cfg.db_path.stat().st_size + 200_000_000:
            raise OSError("not enough free disk space")
        dest = bdir / f"auto-{time.strftime('%Y%m%d-%H%M%S', time.gmtime())}.db"
        db.copy_to(dest)
        if problem := validate_backup(dest):  # a copy that can't be restored is not a backup
            dest.unlink(missing_ok=True)
            raise OSError(f"the copy could not be read back: {problem}")
        for old in sorted(bdir.glob("auto-*.db"))[:-keep]:
            old.unlink(missing_ok=True)
        return dest

    app.state.auto_backup = auto_backup

    async def backup_loop():
        while True:
            try:
                if await asyncio.to_thread(auto_backup):
                    events.write("backup", kind="auto", ok=True)
                app.state.backup_state.update(ok=True, detail="")
            except Exception as e:
                log.exception("automatic backup failed")
                app.state.backup_state.update(ok=False, detail=type(e).__name__)
                events.write("backup", kind="auto", ok=False, error=type(e).__name__)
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
            if learning.settings()["low_memory"]:
                w.update(state="skipped", detail="low-memory mode is on")
                return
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

    async def _finish():
        """Stop answers in progress (what was written so far is saved), then close the database cleanly."""
        stopped = queue.cancel_all()
        for _ in range(30):
            if not queue.busy and not queue.waiting:
                break
            await asyncio.sleep(0.1)
        await viz.close()
        events.write("stop", answers_stopped=stopped)
        await asyncio.to_thread(tracer.shutdown)
        events.close()
        db.close()

    async def _started():
        study_tools.purge()
        events.write("start", **ops.describe_system(), mode=llm.mode)

    hooks["start"].append(_start_voice_warm_up)
    hooks["start"].append(_started)
    hooks["stop"].append(_stop_backups)
    hooks["stop"].append(_finish)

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
        def slow_down(seconds: float) -> JSONResponse:
            r = err(429, "slow_down", "Too many requests at once. Wait a moment and try again.", rid)
            r.headers["Retry-After"] = str(math.ceil(seconds))
            return r

        if path.startswith("/api/") and path not in OPEN_PATHS:
            tok = request.headers.get("x-mentoros-token", "")
            if not hmac.compare_digest(tok.encode(), cfg.token.encode()):
                if wait := limiter.wait("bad token", 60):
                    return slow_down(wait)
                return err(401, "unauthorized", "Missing or invalid local token.", rid)
            if wait := limiter.wait(limiter.kind(request.method, path)):
                return slow_down(wait)
        key, first, fut = request.headers.get("idempotency-key", ""), True, None
        if key and request.method == "POST" and repeats.PATHS.match(path):
            if not repeats.KEY.match(key):
                return err(400, "bad_request", "Invalid Idempotency-Key.", rid)
            key = f"{path} {key}"
            fut, first, same = repeats.claim(key, await request.body())
            if not same:
                return err(422, "key_reused", "This Idempotency-Key was already used for a different request.", rid)
            if not first:
                before = await asyncio.shield(fut)
                if before is None:
                    return err(503, "try_again", "The first request did not finish. Try again.", rid)
                return Response(before[1], before[0], {"Idempotent-Replayed": "true", "Cache-Control": "no-store", "X-Request-ID": rid}, "application/json")
        t0, result = time.perf_counter(), None
        try:
            resp = await call_next(request)
            if fut is not None:
                body = b"".join([part async for part in resp.body_iterator])
                result = (resp.status_code, body)
                resp = Response(body, resp.status_code, {k: v for k, v in resp.headers.items() if k != "content-length"})
        except Exception as e:  # never leak internals to the client; log locally
            log.exception("request %s failed: %s %s", rid, request.method, path)
            resp = err(500, "internal_error", "Unexpected error. See the backend log.", rid)
            try:
                ops.record_error(db, "server", type(e).__name__, ops.where(e), rid)
            except sqlite3.Error:
                pass  # the database itself may be the problem; the event below still gets written
            events.write("error", rid=rid, kind=type(e).__name__, place=ops.where(e))
        finally:
            if fut is not None:
                repeats.finish(key, fut, result)
        ms = (time.perf_counter() - t0) * 1000
        route = getattr(request.scope.get("route"), "path", "unknown")  # the pattern, so no ids or search words are kept
        if path.startswith("/api/"):
            metrics.add(f"{request.method} {route}", ms, resp.status_code)
            if resp.status_code >= 400 or ms >= ops.SLOW_MS or request.method != "GET":
                events.write("request", rid=rid, method=request.method, route=route, status=resp.status_code, ms=round(ms))
        resp.headers["X-Request-ID"] = rid
        resp.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        resp.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        resp.headers["X-Frame-Options"] = "DENY"
        resp.headers["Permissions-Policy"] = "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)"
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

    @app.exception_handler(LessonProblem)
    async def _lp(request: Request, e: LessonProblem):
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
        return {"alerts": alerts(), "status": "ok" if ok else "degraded", "api_version": API_VERSION, "llm": llm_info, "db_ok": db_ok,
                "queue": {"busy": queue.busy, "waiting": queue.waiting},
                "features": {"rag": "fts5-bm25", "code_runner": "minipy", "native_python_runner": "disabled",
                             "voice_tts": "kokoro" if kokoro.available() else "piper" if piper.catalog()["piper"]["available"] else "browser-local-voices",
                             "voice_stt": "faster-whisper" if stt.status()["available"] else "not_available"}}

    def alerts() -> list[str]:
        out = []
        if not app.state.backup_state["ok"]:
            out.append("backup_failed")
        if shutil.disk_usage(cfg.data_dir).free < 1_000_000_000:
            out.append("disk_low")
        return out

    @app.get("/api/live")
    async def live():
        return {"live": True}

    @app.get("/api/ready")
    async def ready():
        """Ready means lessons, books and saving work. The model may still be missing; /api/health reports that."""
        def check() -> dict[str, bool]:
            out = {"database": False, "disk": shutil.disk_usage(cfg.data_dir).free > 100_000_000}
            try:
                with db.tx() as c:  # taking the write lock proves that saving works
                    out["database"] = c.execute("SELECT version FROM schema_version").fetchone()[0] == len(MIGRATIONS)
            except sqlite3.Error:
                pass
            return out
        checks = await asyncio.to_thread(check)
        return JSONResponse({"ready": all(checks.values()), "checks": checks}, 200 if all(checks.values()) else 503)

    @app.get("/api/diagnostics")
    async def diagnostics():
        name, age = ops.last_backup(cfg.data_dir / "backups")
        errors = [dict(r) for r in db.q("SELECT source,kind,place,count,first_seen,last_seen FROM app_errors ORDER BY last_seen DESC LIMIT 50")]
        return {"uptime_s": round(time.time() - metrics.started), "alerts": alerts(), "routes": metrics.snapshot(), "errors": errors,
                "failed_jobs": viz.failed_jobs(), "last_backup": name, "last_backup_hours": age, "free_disk_gb": round(shutil.disk_usage(cfg.data_dir).free / 1e9, 1),
                "model_paused": bool(getattr(getattr(llm, "breaker", None), "open", False)), "system": ops.describe_system()}

    @app.delete("/api/diagnostics/errors")
    async def clear_errors():
        db.x("DELETE FROM app_errors")
        return {"deleted": True}

    @app.post("/api/diagnostics/client-error")
    async def client_error(req: ClientErrorReq, request: Request):
        await asyncio.to_thread(ops.record_error, db, "interface", req.kind, f"{req.screen} {req.place}".strip(), request.state.rid)
        return {"recorded": True}

    @app.get("/api/flags")
    async def get_flags():
        return [{"name": k, "label": ops.FLAGS[k], "on": v} for k, v in ops.flags(db).items()]

    @app.put("/api/flags/{name}")
    async def put_flag(name: str, req: FlagReq):
        if name not in ops.FLAGS:
            raise ApiProblem(404, "not_found", "Unknown feature.")
        db.set_setting("flags", {**db.get_setting("flags", {}), name: req.on})
        return await get_flags()

    @app.post("/api/shutdown")
    async def shut_down():
        """Used by the start script, so closing the window finishes answers and closes the database first."""
        stop = getattr(app.state, "stop_server", None)
        if stop is None:
            raise ApiProblem(409, "not_available", "This server can't be stopped from here.")
        asyncio.get_running_loop().call_later(0.2, stop)
        return {"stopping": True}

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
    async def ledger(limit: int | None = Query(default=None, ge=1, le=500), offset: int = Query(default=0, ge=0)):
        return rows([dict(r) for r in db.q("SELECT event_key, amount, reason, created_at FROM xp_ledger WHERE user_id=? "
                                      "ORDER BY id DESC LIMIT ? OFFSET ?", (USER_ID, -1 if limit is None else limit, offset))])

    # ---------------- chat ----------------
    chat.register(app, db, llm, queue, learning, library, lessons, study_tools, events, tracer)
    study.register(app, study_tools)
    chapter_routes.register(app, chapters, lambda msgs: learning.generate_json(msgs, prompts.QUIZ_SCHEMA, timeout=300))

    # ---------------- interactive lessons ----------------
    @app.get("/api/home")
    async def home():
        return {**lessons.home(), "today": await asyncio.to_thread(today.view, db),
                "chapters_due": [c for c in await asyncio.to_thread(chapters.checked) if c["due"]]}

    @app.post("/api/tools/cards")
    async def tool_cards(req: tools.CardsReq, request: Request):
        """Suggested flashcards. Nothing is saved until the learner picks the ones to keep."""
        language = prompts.language_of([req.text])
        ask = tools.CARD_TASK.format(n=req.n, text=req.text, language=prompts.turn_language_note(language, req.text) or "")
        if pipeline.tokens(prompts.BASE) + pipeline.tokens(ask) + 60 * req.n + 300 > learning.context_size():
            raise ApiProblem(413, "too_long", "This text is too long for the model's current memory. Shorten it, or raise the context size in Settings.")
        work = asyncio.create_task(learning.generate_json([{"role": "system", "content": prompts.BASE}, {"role": "user", "content": ask}], tools.CARD_SCHEMA, timeout=300))
        gone = asyncio.create_task(request.receive())
        try:
            # The body is read, so the next message can only be the hang-up. (is_disconnected() never sees it behind this app's middleware.)
            await asyncio.wait({work, gone}, return_when=asyncio.FIRST_COMPLETED)
            if not work.done():  # the learner stopped it or left the page: free the model
                raise ApiProblem(499, "cancelled", "Stopped.")
            data = work.result()
        except asyncio.TimeoutError:
            raise ApiProblem(504, "timeout", "Writing the cards took too long. Try a shorter text.") from None
        except ValueError:
            data = None
        finally:
            work.cancel()
            gone.cancel()
        cards = tools.clean_cards(data, req.n)
        if not cards:
            raise ApiProblem(502, "no_cards", "The model did not write usable cards this time. Try again, or give it a longer text.")
        return {"cards": cards}

    @app.get("/api/lessons")
    async def lesson_list():
        return lessons.list()

    @app.get("/api/lessons/reviews")
    async def lesson_reviews():
        return lessons.reviews()

    @app.get("/api/lessons/match")
    async def lesson_match(q: str):
        return {"lesson_id": lessons.match(q[:8000])}

    @app.get("/api/lessons/{lesson_id}")
    async def lesson_open(lesson_id: str):
        return lessons.open(lesson_id)

    @app.post("/api/lessons/{lesson_id}/action")
    async def lesson_action(lesson_id: str, action: dict[str, Any]):
        return lessons.act(lesson_id, action)

    @app.delete("/api/lessons/{lesson_id}")
    async def lesson_forget(lesson_id: str):
        lessons.forget(lesson_id)
        return {"deleted": True}

    # ---------------- documents ----------------
    @app.post(DOCUMENT_IMPORT_PATH)
    def doc_import(file: UploadFile = File(...)):
        return library.import_file(file.filename or "document", file.file)

    @app.get("/api/documents")
    async def docs():
        return library.list()

    @app.get("/api/documents/search")
    async def doc_search(q: str, k: int = 5, document_id: str | None = None):
        chapters.book_opened(document_id)
        hits = await asyncio.to_thread(library.search, q[:2000], k, [document_id] if document_id else None)
        return [chat.public(h) for h in hits]

    @app.get("/api/documents/{doc_id}/page/{page}")
    async def doc_page(doc_id: str, page: int):
        chapters.book_opened(doc_id)
        return await asyncio.to_thread(library.page, doc_id, page)

    @app.get("/api/documents/{doc_id}/original")
    async def doc_original(doc_id: str):
        chapters.book_opened(doc_id)
        p = library.original(doc_id)
        return FileResponse(p, media_type="application/pdf" if p.suffix == ".pdf" else "text/plain; charset=utf-8",
                            headers={"Cache-Control": "no-store"})

    @app.get("/api/documents/{doc_id}/versions")
    async def doc_versions(doc_id: str):
        return library.older_versions(doc_id)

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
                  "quest_progress", "documents", "memory_items", "sessions", "messages", "settings", "hint_usage", "visualizations", "viz_renders",
                  "lesson_state", "lesson_evidence", "lesson_reviews", "document_info",
                  "notes", "flashcards", "exams", "study_plan", "app_errors", "failed_jobs", "book_chapters", "chapter_checks"]
        data = {t: [dict(r) for r in db.q(f"SELECT * FROM {t}")] for t in tables}
        data["exported_at"] = iso(utcnow())
        data["api_version"] = API_VERSION
        return Response(json.dumps(data, ensure_ascii=False, indent=1), media_type="application/json",
                        headers={"Content-Disposition": f'attachment; filename="mentoros-export-{iso(utcnow())[:10]}.json"'})

    backups = cfg.data_dir / "backups"

    def free_name(prefix: str) -> Path:
        """Two copies made in the same second must not overwrite each other."""
        stem = prefix + utcnow().strftime("%Y%m%d-%H%M%S")
        return next(p for n in range(1000) if not (p := backups / f"{stem}{f'-{n}' if n else ''}.db").exists())

    @app.post("/api/data/backup")
    async def backup():
        dest = free_name("mentoros-")
        name = dest.name

        def make() -> str | None:
            db.copy_to(dest)
            return validate_backup(dest)

        if problem := await asyncio.to_thread(make):
            dest.unlink(missing_ok=True)
            raise ApiProblem(500, "backup_failed", f"The backup could not be read back, so it was not kept: {problem}")
        return {"name": name, "bytes": dest.stat().st_size, "verified": True}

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
        # Keep what is there now. If the restored data doesn't work, it is put back by itself.
        safety = free_name("mentoros-before-restore-")

        def load(path: Path) -> None:
            s = sqlite3.connect(str(path))
            try:
                with db._lock:
                    s.backup(db.conn)
            finally:
                s.close()

        def swap() -> None:
            with db._lock:
                db.copy_to(safety)
                try:
                    load(src)
                    db.migrate()
                    seed(db)
                except Exception:
                    load(safety)
                    raise

        try:
            await asyncio.to_thread(swap)
        except Exception as e:
            log.exception("restore failed")
            events.write("restore", ok=False, error=type(e).__name__)
            raise ApiProblem(500, "restore_failed", "That backup could not be used. Your data is as it was before.") from None
        events.write("restore", ok=True)
        for old in sorted(backups.glob("mentoros-before-restore-*.db"))[:-5]:
            old.unlink(missing_ok=True)
        return {"restored": True}

    @app.delete("/api/data")
    async def delete_all(req: DeleteAllReq):
        if req.confirm != "DELETE":
            raise ApiProblem(422, "validation_error", 'Send {"confirm": "DELETE"} to erase all learner data.')
        with db.tx() as c:
            for t in ["chapter_checks", "book_chapters", "chunks_fts", "chunk_offsets", "document_pages", "document_info", "chunks", "documents", "lesson_state",
                      "lesson_state_recovery", "lesson_evidence", "lesson_reviews", "notes", "flashcards", "exams", "study_plan", "app_errors", "failed_jobs", "messages", "sessions", "memory_items", "error_events",
                      "mastery_evidence", "xp_ledger", "review_schedule", "quest_progress", "hint_usage", "attempts",
                      "settings"]:
                c.execute(f"DELETE FROM {t}")
            c.execute("DELETE FROM exercises WHERE source='generated'")
            c.execute("DELETE FROM viz_renders")
            c.execute("DELETE FROM visualizations")
        shutil.rmtree(cfg.data_dir / "documents", ignore_errors=True)
        if req.include_backups:  # backups hold copies of everything that was just erased
            for f in [*backups.glob("mentoros-*.db"), *backups.glob("auto-*.db"), *backups.glob("*.part")]:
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

    @app.post("/api/viz/failed/{job_id}/retry")
    async def viz_retry(job_id: str):
        return viz.retry_failed(job_id)

    @app.delete("/api/viz/failed/{job_id}")
    async def viz_dismiss(job_id: str):
        viz.dismiss_failed(job_id)
        return {"deleted": True}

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
    async def ui(full_path: str, request: Request):
        dist = cfg.ui_dist
        if full_path.startswith("api/"):
            return err(404, "not_found", "Unknown API route")
        target = (dist / full_path).resolve() if full_path else None
        if target and target.is_file() and dist.resolve() in target.parents and target.name != "index.html":
            return ops.static_file(request, target, forever=target.parent.name == "assets")
        index = dist / "index.html"
        if not index.exists():
            return HTMLResponse("<h1>MentorOS backend is running</h1><p>The UI isn't built yet. Run scripts\\setup.ps1.</p>")
        html = index.read_text(encoding="utf-8")
        meta = f'<meta name="mentoros-token" content="{cfg.token}">'
        html = html.replace("<head>", "<head>\n    " + meta, 1)
        return HTMLResponse(html, headers={"Cache-Control": "no-store"})

    return app
