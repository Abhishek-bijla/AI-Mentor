"""SQLite storage with explicit, ordered migrations. All score/XP mutation happens in transactions."""
from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

_clock_override: datetime | None = None


def utcnow() -> datetime:
    return _clock_override or datetime.now(timezone.utc).replace(microsecond=0)


def set_clock(dt: datetime | None) -> None:
    """Test hook: freeze/advance time."""
    global _clock_override
    _clock_override = dt


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(s: str) -> datetime:
    return datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


MIGRATIONS: list[str] = [
    # 1 — core schema (plan p.4)
    """
    CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE skills (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, domain TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE prerequisite_edges (
        skill_id TEXT NOT NULL REFERENCES skills(id), requires_id TEXT NOT NULL REFERENCES skills(id),
        PRIMARY KEY (skill_id, requires_id)
    );
    CREATE TABLE lessons (skill_id TEXT PRIMARY KEY REFERENCES skills(id), body_json TEXT NOT NULL);
    CREATE TABLE exercises (
        id TEXT PRIMARY KEY, skill_id TEXT NOT NULL REFERENCES skills(id), kind TEXT NOT NULL,
        difficulty TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'curated', is_transfer INTEGER NOT NULL DEFAULT 0,
        is_review INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0,
        body_json TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE attempts (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, exercise_id TEXT NOT NULL REFERENCES exercises(id),
        skill_id TEXT NOT NULL, answer TEXT NOT NULL, correct INTEGER NOT NULL, score REAL NOT NULL,
        aid_level INTEGER NOT NULL, first_attempt INTEGER NOT NULL, duration_ms INTEGER NOT NULL,
        difficulty TEXT NOT NULL, context TEXT NOT NULL DEFAULT 'lesson', result_json TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    CREATE INDEX attempts_ex ON attempts(user_id, exercise_id);
    CREATE TABLE error_events (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, attempt_id INTEGER NOT NULL REFERENCES attempts(id),
        skill_id TEXT NOT NULL, category TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE mastery_evidence (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, skill_id TEXT NOT NULL, kind TEXT NOT NULL,
        exercise_id TEXT, attempt_id INTEGER, created_at TEXT NOT NULL,
        UNIQUE (user_id, skill_id, kind, exercise_id)
    );
    CREATE TABLE xp_ledger (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, event_key TEXT NOT NULL, amount INTEGER NOT NULL,
        reason TEXT NOT NULL, skill_id TEXT, created_at TEXT NOT NULL,
        UNIQUE (user_id, event_key)
    );
    CREATE TABLE review_schedule (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, skill_id TEXT NOT NULL, due_at TEXT NOT NULL,
        interval_index INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
        exercise_id TEXT, completed_at TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX review_due ON review_schedule(user_id, status, due_at);
    CREATE TABLE quest_progress (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, quest_id TEXT NOT NULL, day TEXT NOT NULL,
        completed_at TEXT NOT NULL, UNIQUE (user_id, quest_id, day)
    );
    CREATE TABLE documents (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, filename TEXT NOT NULL, pages INTEGER NOT NULL,
        chunks INTEGER NOT NULL, bytes INTEGER NOT NULL, stored_path TEXT NOT NULL, warning TEXT,
        created_at TEXT NOT NULL
    );
    CREATE TABLE chunks (
        id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        page INTEGER NOT NULL, idx INTEGER NOT NULL, text TEXT NOT NULL
    );
    CREATE VIRTUAL TABLE chunks_fts USING fts5(text, chunk_id UNINDEXED, tokenize='porter unicode61');
    CREATE TABLE memory_items (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, content TEXT NOT NULL,
        skill_id TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE sessions (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE messages (
        id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL, tutor_role TEXT, content TEXT NOT NULL, citations_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
    );
    CREATE TABLE settings (user_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (user_id, key));
    CREATE TABLE hint_usage (
        user_id INTEGER NOT NULL, exercise_id TEXT NOT NULL, used INTEGER NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, exercise_id)
    );
    """,
    # 2 — visualization engine (contract 1.4)
    """
    CREATE TABLE visualizations (
        id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, cache_key TEXT NOT NULL UNIQUE, template TEXT NOT NULL,
        topic TEXT NOT NULL, quality TEXT NOT NULL, params_json TEXT NOT NULL, router TEXT NOT NULL,
        data_json TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE viz_renders (
        id INTEGER PRIMARY KEY, viz_id TEXT NOT NULL REFERENCES visualizations(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, quality TEXT NOT NULL, file TEXT NOT NULL, created_at TEXT NOT NULL
    );
    """,
    # 3 — resumable lessons, evidence by kind, lesson reviews, page provenance (adds only; older code ignores these)
    """
    CREATE TABLE lesson_state (
        user_id INTEGER NOT NULL, lesson_id TEXT NOT NULL, version INTEGER NOT NULL, state_json TEXT NOT NULL,
        updated_at TEXT NOT NULL, PRIMARY KEY (user_id, lesson_id)
    );
    CREATE TABLE lesson_state_recovery (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, lesson_id TEXT NOT NULL, state_json TEXT NOT NULL,
        saved_at TEXT NOT NULL
    );
    CREATE TABLE lesson_evidence (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, lesson_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('exposure','reviewed','assisted','independent','recall')),
        problem_key TEXT NOT NULL, first_error TEXT, created_at TEXT NOT NULL,
        UNIQUE (user_id, lesson_id, problem_key)
    );
    CREATE TABLE lesson_reviews (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, lesson_id TEXT NOT NULL, due_at TEXT NOT NULL,
        interval_index INTEGER NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL,
        completed_at TEXT
    );
    CREATE INDEX lesson_review_due ON lesson_reviews(user_id, status, due_at);
    CREATE TABLE document_pages (
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, page INTEGER NOT NULL,
        printed TEXT, heading TEXT, quality TEXT NOT NULL, PRIMARY KEY (document_id, page)
    );
    CREATE TABLE document_info (
        document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE, sha256 TEXT NOT NULL, edition TEXT
    );
    CREATE TABLE chunk_offsets (
        chunk_id TEXT PRIMARY KEY REFERENCES chunks(id) ON DELETE CASCADE, start INTEGER NOT NULL, stop INTEGER NOT NULL
    );
    """,
    # 4: notes, flashcards, timed exams and the study plan
    """
    CREATE TABLE notes (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, lesson_id TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE flashcards (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL, due_at TEXT NOT NULL,
        interval_index INTEGER NOT NULL, reviews INTEGER NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE exams (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, started_at TEXT NOT NULL, ends_at TEXT NOT NULL,
        finished_at TEXT, state_json TEXT NOT NULL
    );
    CREATE TABLE study_plan (user_id INTEGER PRIMARY KEY, plan_json TEXT NOT NULL, updated_at TEXT NOT NULL);
    """,
    # 5: indexes for queries that read whole tables, undo for notes and cards, local error counts, failed background jobs
    """
    CREATE INDEX messages_session ON messages(session_id, id);
    CREATE INDEX messages_created ON messages(created_at);
    CREATE INDEX sessions_recent ON sessions(user_id, updated_at);
    CREATE INDEX chunks_page ON chunks(document_id, page, idx);
    CREATE INDEX notes_recent ON notes(user_id, updated_at, id);
    CREATE INDEX flashcards_due ON flashcards(user_id, due_at, id);
    CREATE INDEX error_events_attempt ON error_events(attempt_id);
    CREATE INDEX viz_renders_viz ON viz_renders(viz_id);
    ALTER TABLE notes ADD COLUMN deleted_at TEXT;
    ALTER TABLE flashcards ADD COLUMN deleted_at TEXT;
    CREATE TABLE app_errors (
        fingerprint TEXT PRIMARY KEY, source TEXT NOT NULL, kind TEXT NOT NULL, place TEXT NOT NULL, count INTEGER NOT NULL,
        first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, last_request_id TEXT NOT NULL
    );
    CREATE TABLE failed_jobs (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, target TEXT NOT NULL, params_json TEXT NOT NULL, reason TEXT NOT NULL, failed_at TEXT NOT NULL
    );
    """,
    # 6: chapters of the learner's books and the checks on them (adds only)
    """
    CREATE TABLE book_chapters (
        id INTEGER PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, position INTEGER NOT NULL,
        title TEXT NOT NULL, first_page INTEGER NOT NULL, last_page INTEGER NOT NULL, source TEXT NOT NULL, UNIQUE (document_id, position)
    );
    CREATE TABLE chapter_checks (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, chapter_id INTEGER NOT NULL REFERENCES book_chapters(id) ON DELETE CASCADE,
        started_at TEXT NOT NULL, finished_at TEXT, later INTEGER NOT NULL, helped INTEGER NOT NULL, state_json TEXT NOT NULL
    );
    CREATE INDEX chapter_checks_chapter ON chapter_checks(chapter_id, finished_at);
    CREATE UNIQUE INDEX chapter_checks_open ON chapter_checks(user_id, chapter_id) WHERE finished_at IS NULL;
    """,
]

USER_ID = 1  # single local learner


class Database:
    def __init__(self, path: Path | str):
        self.path = str(path)
        self._lock = threading.RLock()
        self.conn = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        if self.path != ":memory:":
            self.conn.execute("PRAGMA journal_mode = WAL")
        self.conn.execute("PRAGMA busy_timeout = 5000")
        self.migrate()

    def migrate(self) -> int:
        with self._lock:
            self.conn.execute("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)")
            row = self.conn.execute("SELECT version FROM schema_version").fetchone()
            current = row["version"] if row else 0
            if row is None:
                self.conn.execute("INSERT INTO schema_version VALUES (0)")
            if 0 < current < len(MIGRATIONS):
                self._backup_before_upgrade(current)
            for i, sql in enumerate(MIGRATIONS[current:], start=current + 1):
                self.conn.execute("BEGIN")
                try:
                    for stmt in [s.strip() for s in sql.split(";") if s.strip()]:
                        self.conn.execute(stmt)
                    self.conn.execute("UPDATE schema_version SET version = ?", (i,))
                    self.conn.execute("COMMIT")
                except Exception:
                    self.conn.execute("ROLLBACK")
                    raise
            if not self.conn.execute("SELECT 1 FROM users WHERE id = ?", (USER_ID,)).fetchone():
                self.conn.execute("INSERT INTO users VALUES (?, ?, ?)", (USER_ID, "Learner", iso(utcnow())))
            return len(MIGRATIONS)

    def _backup_before_upgrade(self, version: int) -> None:
        """Copy the profile before changing its schema. The copy is listed in Settings and can be restored there."""
        if self.path == ":memory:":
            return
        folder = Path(self.path).parent / "backups"
        folder.mkdir(exist_ok=True)
        dest = folder / f"mentoros-before-upgrade-v{version}-{utcnow().strftime('%Y%m%d-%H%M%S')}.db"
        self.copy_to(dest)

    def copy_to(self, dest: Path) -> None:
        """Write a consistent copy. It reads through its own connection, so requests carry on meanwhile. The copy gets its real
        name only when it is complete, so a crash can't leave half a backup behind."""
        part = dest.with_suffix(".part")
        source = self.conn if self.path == ":memory:" else sqlite3.connect(self.path)
        target = sqlite3.connect(str(part))
        try:
            source.backup(target)
        finally:
            target.close()
            if source is not self.conn:
                source.close()
        part.replace(dest)

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                yield self.conn
                self.conn.execute("COMMIT")
            except BaseException:
                self.conn.execute("ROLLBACK")
                raise

    def q(self, sql: str, params: tuple | list = ()) -> list[sqlite3.Row]:
        with self._lock:
            return self.conn.execute(sql, params).fetchall()

    def q1(self, sql: str, params: tuple | list = ()) -> sqlite3.Row | None:
        with self._lock:
            return self.conn.execute(sql, params).fetchone()

    def x(self, sql: str, params: tuple | list = ()) -> sqlite3.Cursor:
        with self._lock:
            return self.conn.execute(sql, params)

    def close(self) -> None:
        with self._lock:
            try:
                self.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            except sqlite3.Error:
                pass  # already closed, or another program holds the file
            self.conn.close()

    # settings helpers
    def get_setting(self, key: str, default: Any) -> Any:
        r = self.q1("SELECT value FROM settings WHERE user_id=? AND key=?", (USER_ID, key))
        return json.loads(r["value"]) if r else default

    def set_setting(self, key: str, value: Any) -> None:
        self.x(
            "INSERT INTO settings VALUES (?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value",
            (USER_ID, key, json.dumps(value)),
        )
