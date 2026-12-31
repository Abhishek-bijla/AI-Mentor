"""Running the app safely: limits, retries of the same request, timings, a private event log, static files and shutdown.

Everything stays in this process and in data/logs. Events hold route names, codes and timings, never learner text."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import sys
import threading
import time
import traceback
from collections import OrderedDict, deque
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

from fastapi import Request
from fastapi.responses import Response

from app.db import USER_ID, Database, iso, utcnow

SLOW_MS = 500


# ---------------- event log ----------------
class EventLog:
    """One JSON object per line, 5 files of 1 MB at most."""

    def __init__(self, folder: Path):
        folder.mkdir(exist_ok=True)
        self.path = folder / "events.jsonl"
        self._log = logging.Logger("mentoros.events")
        self._handler = RotatingFileHandler(self.path, maxBytes=1_000_000, backupCount=4, encoding="utf-8", delay=True)
        self._handler.setFormatter(logging.Formatter("%(message)s"))
        self._handler.handleError = lambda record: None  # a full disk must not break the request being logged
        self._log.addHandler(self._handler)

    def write(self, event: str, **fields: Any) -> None:
        self._log.info(json.dumps({"at": iso(utcnow()), "event": event, **fields}, ensure_ascii=False, default=str))

    def close(self) -> None:
        self._handler.close()


# ---------------- timings ----------------
class Metrics:
    """The last 500 durations of each route, enough for a p95 without a metrics server."""

    def __init__(self) -> None:
        self.started = time.time()
        self._t: dict[str, deque[float]] = {}
        self._n: dict[str, list[int]] = {}  # total, 4xx, 5xx
        self._lock = threading.Lock()

    def add(self, route: str, ms: float, status: int) -> None:
        with self._lock:
            self._t.setdefault(route, deque(maxlen=500)).append(ms)
            n = self._n.setdefault(route, [0, 0, 0])
            n[0] += 1
            if status >= 400:
                n[2 if status >= 500 else 1] += 1

    def snapshot(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = [(r, sorted(t), list(self._n[r])) for r, t in self._t.items()]
        at = lambda xs, q: round(xs[min(len(xs) - 1, int(len(xs) * q))], 1)  # noqa: E731
        return sorted(({"route": r, "count": n[0], "client_errors": n[1], "server_errors": n[2], "p50_ms": at(t, .5), "p95_ms": at(t, .95),
                        "max_ms": round(t[-1], 1)} for r, t, n in rows), key=lambda x: -x["p95_ms"])


# ---------------- errors ----------------
def record_error(db: Database, source: str, kind: str, place: str, request_id: str = "") -> None:
    """Count an error by where it happened. The message is left out because it can contain what the learner typed."""
    kind, place = kind[:80], place[:200]
    key = hashlib.sha256(f"{source}|{kind}|{place}".encode()).hexdigest()[:16]
    now = iso(utcnow())
    with db.tx() as c:
        c.execute("INSERT INTO app_errors (fingerprint,source,kind,place,count,first_seen,last_seen,last_request_id) VALUES (?,?,?,?,1,?,?,?) "
                  "ON CONFLICT(fingerprint) DO UPDATE SET count=count+1, last_seen=excluded.last_seen, last_request_id=excluded.last_request_id",
                  (key, source, kind, place, now, now, request_id[:32]))
        c.execute("DELETE FROM app_errors WHERE fingerprint NOT IN (SELECT fingerprint FROM app_errors ORDER BY last_seen DESC LIMIT 200)")


def where(e: BaseException) -> str:
    """file:line of the last frame in our own code."""
    frames = [f for f in traceback.extract_tb(e.__traceback__) if re.search(r"[\\/]backend[\\/]", f.filename)]
    f = frames[-1] if frames else None
    return f"{re.split(r'[\\/]backend[\\/]', f.filename)[-1].replace(chr(92), '/')}:{f.lineno}" if f else "outside the app"


# ---------------- limits ----------------
class RateLimiter:
    """Token buckets. The app has one user, so this guards against a runaway page or script, not against other people."""
    PER_MINUTE = {"heavy": 40, "chat": 30, "speech": 240, "write": 600, "read": 2400}
    HEAVY = re.compile(r"^/api/(documents/import|documents/[^/]+/quiz|checks/[^/]+/question|data/|avatar/model$|tools/cards$|viz/(generate|[^/]+/(render|translate))|learning/(practice|attempts/[^/]+/feedback))")

    def __init__(self) -> None:
        self.on = os.environ.get("MENTOROS_RATE_LIMIT", "on") != "off"
        self._b: dict[str, tuple[float, float]] = {}

    def kind(self, method: str, path: str) -> str:
        if path == "/api/chat/stream":
            return "chat"
        if path.startswith("/api/voice/") and method == "POST":
            return "speech"
        if method != "GET" and self.HEAVY.match(path) or path == "/api/data/export":
            return "heavy"
        return "read" if method == "GET" else "write"

    def wait(self, kind: str, per_minute: int | None = None) -> float:
        """0 when the request may go ahead, otherwise the seconds until it may."""
        if not self.on:
            return 0.0
        rate = (per_minute or self.PER_MINUTE[kind]) / 60
        size, now = rate * 30, time.monotonic()  # half a minute's worth may arrive at once
        level, at = self._b.get(kind, (size, now))
        level = min(size, level + (now - at) * rate)
        ok = level >= 1
        self._b[kind] = (level - 1 if ok else level, now)
        return 0.0 if ok else (1 - level) / rate


class Repeats:
    """The same Idempotency-Key returns the first answer instead of doing the work twice. Kept for 10 minutes."""
    PATHS = re.compile(r"^/api/(notes|cards|exams|plan|memory|data/backup)$")
    KEY = re.compile(r"^[A-Za-z0-9_-]{8,64}$")

    def __init__(self) -> None:
        self._done: OrderedDict[str, tuple[float, str, asyncio.Future]] = OrderedDict()

    def claim(self, key: str, body: bytes) -> tuple[asyncio.Future, bool, bool]:
        """(result, first, same_body)"""
        now, digest = time.monotonic(), hashlib.sha256(body).hexdigest()
        while self._done and (now - next(iter(self._done.values()))[0] > 600 or len(self._done) > 500):
            self._done.popitem(last=False)
        if key in self._done:
            _, seen, fut = self._done[key]
            return fut, False, seen == digest
        fut = asyncio.get_running_loop().create_future()
        self._done[key] = (now, digest, fut)
        return fut, True, True

    def finish(self, key: str, fut: asyncio.Future, result: tuple[int, bytes] | None) -> None:
        if result is None or result[0] >= 500 or result[0] == 429:  # let a failed request be tried again
            self._done.pop(key, None)
        if not fut.done():
            fut.set_result(result)


# ---------------- interface files ----------------
def static_file(request: Request, path: Path, forever: bool) -> Response:
    """Serve a built file, using the .br or .gz made at build time. Names contain a content hash, so a new build is a new name."""
    stat, accepts, chosen, encoding = path.stat(), request.headers.get("accept-encoding", ""), path, None
    for name, ext in (("br", ".br"), ("gzip", ".gz")):
        if re.search(rf"\b{name}\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))", accepts) and (alt := path.with_name(path.name + ext)).is_file():
            chosen, encoding = alt, name
            break
    tag = f'"{stat.st_mtime_ns:x}-{stat.st_size:x}{"-" + encoding if encoding else ""}"'
    headers = {"ETag": tag, "Vary": "Accept-Encoding", "Cache-Control": "public, max-age=31536000, immutable" if forever else "no-cache"}
    if tag in [t.strip().removeprefix("W/") for t in request.headers.get("if-none-match", "").split(",")]:
        return Response(status_code=304, headers=headers)
    if encoding:
        headers["Content-Encoding"] = encoding
    return Response(chosen.read_bytes(), headers=headers, media_type=MEDIA.get(path.suffix, "application/octet-stream"))


MEDIA = {".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
         ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".woff": "font/woff", ".glb": "model/gltf-binary", ".json": "application/json", ".ico": "image/x-icon",
         ".txt": "text/plain; charset=utf-8"}


# ---------------- feature flags ----------------
FLAGS = {"tutor_call": "Hands-free tutor call", "lab_3d": "3D lab", "timed_exams": "Timed exams", "study_plan": "Study plan"}


def flags(db: Database) -> dict[str, bool]:
    """Every feature is on unless it is switched off in Settings. MENTOROS_FLAGS="lab_3d=off" overrides that for one run."""
    out = {k: bool(v) for k, v in {**dict.fromkeys(FLAGS, True), **db.get_setting("flags", {})}.items() if k in FLAGS}
    for part in os.environ.get("MENTOROS_FLAGS", "").split(","):
        name, _, value = part.strip().partition("=")
        if name in FLAGS:
            out[name] = value.strip().lower() not in ("off", "0", "false")
    return out


def describe_system() -> dict[str, str]:
    import fastapi
    import sqlite3
    return {"python": sys.version.split()[0], "sqlite": sqlite3.sqlite_version, "fastapi": fastapi.__version__}


def last_backup(folder: Path) -> tuple[str | None, float | None]:
    newest = max(folder.glob("*.db"), key=lambda p: p.stat().st_mtime, default=None)
    return (newest.name, round((time.time() - newest.stat().st_mtime) / 3600, 1)) if newest else (None, None)


__all__ = ["EventLog", "FLAGS", "Metrics", "RateLimiter", "Repeats", "SLOW_MS", "USER_ID", "describe_system", "flags", "last_backup", "record_error", "static_file", "where"]
