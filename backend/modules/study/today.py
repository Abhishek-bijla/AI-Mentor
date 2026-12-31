"""What the learner did today and on the last seven days, counted from stored work. Nothing is estimated."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from app.db import USER_ID, Database, parse_iso, utcnow

# Asking, answering, reviewing and writing count as a study day. Opening the app or reading a page does not.
ACTIVITY = {
    "questions": "SELECT m.created_at AS at FROM messages m JOIN sessions s ON s.id=m.session_id WHERE s.user_id=:u AND m.role='user'",
    "problems": ("SELECT created_at AS at FROM lesson_evidence WHERE user_id=:u AND kind IN ('assisted','independent','recall') "
                 "UNION ALL SELECT created_at FROM attempts WHERE user_id=:u AND correct=1"),
    "reviews": ("SELECT completed_at AS at FROM lesson_reviews WHERE user_id=:u AND status IN ('passed','retry') "
                "UNION ALL SELECT completed_at FROM review_schedule WHERE user_id=:u AND completed_at IS NOT NULL "
                "UNION ALL SELECT finished_at FROM chapter_checks WHERE user_id=:u AND finished_at IS NOT NULL"),
    "notes": ("SELECT created_at AS at, id FROM notes WHERE user_id=:u AND deleted_at IS NULL "
              "UNION SELECT updated_at, id FROM notes WHERE user_id=:u AND deleted_at IS NULL"),  # the day it was written and the day it was last changed
}


def streak(days: set[date], today: date) -> int:
    """Days in a row up to today. A day that has not been used yet does not break it."""
    d = today if today in days else today - timedelta(days=1)
    n = 0
    while d in days:
        n, d = n + 1, d - timedelta(days=1)
    return n


def view(db: Database, today: date | None = None) -> dict[str, Any]:
    today = today or utcnow().astimezone().date()
    since = (today - timedelta(days=400)).isoformat()  # far enough back for any streak shown
    counts: dict[str, dict[date, int]] = {}
    for name, sql in ACTIVITY.items():
        per: dict[date, int] = {}
        seen: set[tuple[date, int]] = set()
        for r in db.q(f"SELECT * FROM ({sql}) WHERE at>=:since", {"u": USER_ID, "since": since}):
            d = parse_iso(r["at"]).astimezone().date()
            if "id" in r.keys():
                if (d, r["id"]) in seen:
                    continue
                seen.add((d, r["id"]))
            per[d] = per.get(d, 0) + 1
        counts[name] = per
    days = {d for per in counts.values() for d in per}
    week = [today - timedelta(days=i) for i in range(6, -1, -1)]
    now = {k: per.get(today, 0) for k, per in counts.items()}
    return {**now, "streak": streak(days, today),
            "week": [{"day": d.isoformat(), "count": sum(per.get(d, 0) for per in counts.values())} for d in week]}
