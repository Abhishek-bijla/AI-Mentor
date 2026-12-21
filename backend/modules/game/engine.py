"""XP ledger, levels, mastery gates, unlocks, quests and speed analytics.
All mutations run inside the caller's transaction. XP rows have UNIQUE(user_id, event_key) → idempotent."""
from __future__ import annotations

import sqlite3
from datetime import timedelta
from statistics import median
from typing import Any

from app.db import USER_ID, Database, iso, parse_iso, utcnow

XP = {"easy": 25, "medium": 75, "hard": 150}
XP_SELF_CORRECT = 30
XP_RETENTION = 100
REQUIRED_PASSES = 3
REVIEW_INTERVALS = [1, 3, 7, 14, 30]


def level_for(xp: int) -> tuple[int, int, int]:
    """Level L is reached at 100*L*(L-1)/2 XP. Returns (level, floor_xp, next_level_xp)."""
    level = 1
    while 100 * (level + 1) * level // 2 <= xp:
        level += 1
    return level, 100 * level * (level - 1) // 2, 100 * (level + 1) * level // 2


def award(c: sqlite3.Connection, key: str, amount: int, reason: str, skill_id: str | None) -> dict | None:
    now = iso(utcnow())
    cur = c.execute("INSERT OR IGNORE INTO xp_ledger (user_id,event_key,amount,reason,skill_id,created_at) "
                    "VALUES (?,?,?,?,?,?)", (USER_ID, key, amount, reason, skill_id, now))
    if cur.rowcount == 0:
        return None
    return {"event_key": key, "amount": amount, "reason": reason, "created_at": now}


def add_evidence(c: sqlite3.Connection, skill_id: str, kind: str, exercise_id: str | None, attempt_id: int) -> bool:
    cur = c.execute("INSERT OR IGNORE INTO mastery_evidence (user_id,skill_id,kind,exercise_id,attempt_id,created_at) "
                    "VALUES (?,?,?,?,?,?)", (USER_ID, skill_id, kind, exercise_id or "", attempt_id, iso(utcnow())))
    return cur.rowcount > 0


def prerequisites(db: Database | sqlite3.Connection) -> dict[str, list[str]]:
    rows = db.execute("SELECT skill_id, requires_id FROM prerequisite_edges").fetchall() if isinstance(
        db, sqlite3.Connection) else db.q("SELECT skill_id, requires_id FROM prerequisite_edges")
    out: dict[str, list[str]] = {}
    for r in rows:
        out.setdefault(r["skill_id"], []).append(r["requires_id"])
    return out


def ancestors(skill_id: str, prereqs: dict[str, list[str]]) -> set[str]:
    seen: set[str] = set()
    stack = list(prereqs.get(skill_id, []))
    while stack:
        s = stack.pop()
        if s not in seen:
            seen.add(s)
            stack.extend(prereqs.get(s, []))
    return seen


def skill_summaries(db: Database) -> list[dict[str, Any]]:
    skills = db.q("SELECT * FROM skills ORDER BY sort_order")
    prereqs = prerequisites(db)
    passes = {r["skill_id"]: r["n"] for r in db.q(
        "SELECT skill_id, COUNT(DISTINCT exercise_id) n FROM mastery_evidence WHERE user_id=? AND kind='fresh_pass' "
        "GROUP BY skill_id", (USER_ID,))}
    recall = {r["skill_id"] for r in db.q(
        "SELECT DISTINCT skill_id FROM mastery_evidence WHERE user_id=? AND kind='delayed_recall'", (USER_ID,))}
    xp = {r["skill_id"]: r["s"] for r in db.q(
        "SELECT skill_id, SUM(amount) s FROM xp_ledger WHERE user_id=? GROUP BY skill_id", (USER_ID,))}
    totals = {r["skill_id"]: r["n"] for r in db.q(
        "SELECT skill_id, COUNT(*) n FROM exercises WHERE source='curated' AND is_review=0 GROUP BY skill_id")}
    solved = {r["skill_id"]: r["n"] for r in db.q(
        "SELECT a.skill_id, COUNT(DISTINCT a.exercise_id) n FROM attempts a JOIN exercises e ON e.id=a.exercise_id "
        "WHERE a.user_id=? AND a.correct=1 AND e.source='curated' AND e.is_review=0 GROUP BY a.skill_id", (USER_ID,))}
    required = {s["id"]: min(REQUIRED_PASSES, totals.get(s["id"], REQUIRED_PASSES)) for s in skills}
    proficient = {s["id"] for s in skills if passes.get(s["id"], 0) >= required[s["id"]]}
    out = []
    for s in skills:
        sid = s["id"]
        reqs = prereqs.get(sid, [])
        if sid in proficient and sid in recall:
            state = "mastered"
        elif sid in proficient:
            state = "proficient"
        elif all(r in proficient for r in reqs):
            state = "unlocked"
        else:
            state = "locked"
        out.append({
            "id": sid, "name": s["name"], "description": s["description"], "domain": s["domain"],
            "prerequisites": reqs, "state": state, "xp": int(xp.get(sid) or 0),
            "exercises_total": totals.get(sid, 0), "exercises_solved": solved.get(sid, 0),
            "mastery": {"fresh_unaided_passes": passes.get(sid, 0), "required_passes": required[sid],
                        "delayed_recall_passed": sid in recall},
        })
    return out


def skill_summary(db: Database, skill_id: str) -> dict[str, Any]:
    for s in skill_summaries(db):
        if s["id"] == skill_id:
            return s
    raise KeyError(skill_id)


# ---------------- reviews ----------------
def pick_review_exercise(c: sqlite3.Connection, skill_id: str) -> str:
    rows = c.execute("SELECT id FROM exercises WHERE skill_id=? AND source='curated' ORDER BY is_review DESC, sort_order",
                     (skill_id,)).fetchall()
    used = {r["exercise_id"] for r in c.execute(
        "SELECT exercise_id FROM review_schedule WHERE user_id=? AND skill_id=? AND exercise_id IS NOT NULL",
        (USER_ID, skill_id)).fetchall()}
    for r in rows:
        if r["id"] not in used:
            return r["id"]
    # all used: rotate by count of past reviews
    return rows[len(used) % len(rows)]["id"]


def schedule_review(c: sqlite3.Connection, skill_id: str, interval_index: int) -> str:
    days = REVIEW_INTERVALS[min(interval_index, len(REVIEW_INTERVALS) - 1)]
    due = iso(utcnow() + timedelta(days=days))
    ex = pick_review_exercise(c, skill_id)
    c.execute("INSERT INTO review_schedule (user_id,skill_id,due_at,interval_index,status,exercise_id,created_at) "
              "VALUES (?,?,?,?, 'pending',?,?)", (USER_ID, skill_id, due, interval_index, ex, iso(utcnow())))
    return due


def ensure_review(c: sqlite3.Connection, skill_id: str) -> str | None:
    if c.execute("SELECT 1 FROM review_schedule WHERE user_id=? AND skill_id=? AND status='pending'",
                 (USER_ID, skill_id)).fetchone():
        return None
    return schedule_review(c, skill_id, 0)


# ---------------- quests ----------------
def quests(db: Database) -> list[dict[str, Any]]:
    day = utcnow().strftime("%Y-%m-%d")
    like = f"{day}%"
    solved = db.q1("SELECT COUNT(DISTINCT a.exercise_id) n FROM attempts a JOIN exercises e ON e.id=a.exercise_id "
                   "WHERE a.user_id=? AND a.correct=1 AND e.source='curated' AND a.created_at LIKE ?", (USER_ID, like))["n"]
    fixed = db.q1("SELECT COUNT(*) n FROM xp_ledger WHERE user_id=? AND event_key LIKE 'selfcorrect:%' AND created_at LIKE ?",
                  (USER_ID, like))["n"]
    reviews = db.q1("SELECT COUNT(*) n FROM attempts WHERE user_id=? AND context='review' AND correct=1 AND created_at LIKE ?",
                    (USER_ID, like))["n"]
    transfer = db.q1("SELECT COUNT(*) n FROM attempts a JOIN exercises e ON e.id=a.exercise_id WHERE a.user_id=? AND "
                     "a.correct=1 AND a.aid_level=0 AND e.is_transfer=1 AND a.created_at LIKE ?", (USER_ID, like))["n"]
    qs = [
        {"id": "solve3", "title": "Solve 3 problems", "progress": min(solved, 3), "target": 3},
        {"id": "selffix", "title": "Fix one of your own mistakes without hints", "progress": min(fixed, 1), "target": 1},
        {"id": "review1", "title": "Pass a spaced review", "progress": min(reviews, 1), "target": 1},
        {"id": "transfer1", "title": "Solve a transfer problem unaided", "progress": min(transfer, 1), "target": 1},
    ]
    for q in qs:
        q["done"] = q["progress"] >= q["target"]
        if q["done"]:
            db.x("INSERT OR IGNORE INTO quest_progress (user_id,quest_id,day,completed_at) VALUES (?,?,?,?)",
                 (USER_ID, q["id"], day, iso(utcnow())))
    return qs


# ---------------- speed analytics ----------------
def speed_stats(db: Database) -> list[dict[str, Any]]:
    rows = db.q("SELECT a.skill_id, a.difficulty, a.correct, a.duration_ms, a.created_at FROM attempts a "
                "JOIN exercises e ON e.id=a.exercise_id WHERE a.user_id=? AND a.aid_level=0 AND e.source='curated' "
                "ORDER BY a.created_at, a.id", (USER_ID,))
    groups: dict[tuple[str, str], list[sqlite3.Row]] = {}
    for r in rows:
        groups.setdefault((r["skill_id"], r["difficulty"]), []).append(r)
    out = []
    for (skill, diff), rs in sorted(groups.items()):
        ok = [r["duration_ms"] for r in rs if r["correct"]]
        acc = len(ok) / len(rs)
        trend = "insufficient_data"
        if len(ok) >= 4 and acc >= 0.8:
            half = len(ok) // 2
            a, b = median(ok[:half]), median(ok[half:])
            trend = "faster" if b < 0.85 * a else "slower" if b > 1.15 * a else "steady"
        out.append({"skill_id": skill, "difficulty": diff, "samples": len(ok),
                    "median_ms": int(median(ok)) if ok else 0, "accuracy": round(acc, 3), "trend": trend})
    return out


def progress(db: Database) -> dict[str, Any]:
    xp_total = int(db.q1("SELECT COALESCE(SUM(amount),0) s FROM xp_ledger WHERE user_id=?", (USER_ID,))["s"])
    level, floor_xp, next_xp = level_for(xp_total)
    recent = [dict(r) for r in db.q("SELECT event_key, amount, reason, created_at FROM xp_ledger WHERE user_id=? "
                                    "ORDER BY id DESC LIMIT 15", (USER_ID,))]
    att = db.q1("SELECT COUNT(*) n, COALESCE(SUM(correct),0) c FROM attempts WHERE user_id=?", (USER_ID,))
    due = db.q1("SELECT COUNT(*) n FROM review_schedule WHERE user_id=? AND status='pending' AND due_at<=?",
                (USER_ID, iso(utcnow())))["n"]
    errs = [{"category": r["category"], "count": r["n"]} for r in db.q(
        "SELECT category, COUNT(*) n FROM error_events WHERE user_id=? GROUP BY category ORDER BY n DESC", (USER_ID,))]
    return {
        "xp_total": xp_total, "level": level, "level_floor_xp": floor_xp, "next_level_xp": next_xp,
        "skills": skill_summaries(db), "recent_xp": recent, "speed": speed_stats(db), "quests": quests(db),
        "attempts_total": att["n"], "accuracy": round(att["c"] / att["n"], 3) if att["n"] else 0.0,
        "reviews_due": due, "error_breakdown": errs,
    }


def is_due(due_at: str) -> bool:
    return parse_iso(due_at) <= utcnow()
