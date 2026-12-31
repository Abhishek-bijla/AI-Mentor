"""Does the learner remember more over time? Compares stored results of first tries with later ones. Nothing is estimated."""
from __future__ import annotations

from typing import Any

from app.db import USER_ID, Database
from modules.study.chapters import Chapters, score

ENOUGH = 3  # chapters checked twice before any overall statement is made


def view(db: Database) -> dict[str, Any]:
    pairs = []
    for c, checks in Chapters(db).history():
        alone = [k for k in checks[1:] if k["later"] and not k["helped"] and score(k["state"])[0]]
        n, right = score(checks[0]["state"])
        if alone and n:
            n2, right2 = score(alone[-1]["state"])
            pairs.append({"title": c["title"], "book": c["book"], "document_id": c["document_id"], "first": {"counted": n, "correct": right},
                          "later": {"counted": n2, "correct": right2}, "later_at": alone[-1]["finished_at"]})
    pairs.sort(key=lambda p: p["later_at"], reverse=True)
    lessons = db.q1("SELECT COALESCE(SUM(status='passed'),0) p, COUNT(*) n FROM lesson_reviews WHERE user_id=? AND status IN ('passed','retry')", (USER_ID,))
    return {"chapters": pairs, "enough": len(pairs) >= ENOUGH, "needed": max(0, ENOUGH - len(pairs)),
            "first": _share([p["first"] for p in pairs]), "later": _share([p["later"] for p in pairs]),
            "lesson_reviews": {"passed": lessons["p"], "total": lessons["n"]}}


def _share(scores: list[dict]) -> float | None:
    """The average share right, with every chapter counting the same."""
    return sum(s["correct"] / s["counted"] for s in scores) / len(scores) if scores else None
