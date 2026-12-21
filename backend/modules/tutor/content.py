"""Load, validate and seed curated content. Validation proves every answer key with MiniPy."""
from __future__ import annotations

import json
from typing import Any

from app.db import Database, iso, utcnow
from content.python_track import SKILLS
from modules.tutor.grading import expected_output, run_code_tests

XP_BY_DIFFICULTY = {"easy": 25, "medium": 75, "hard": 150}


class ContentError(ValueError):
    pass


def validate_exercise(ex: dict[str, Any]) -> dict[str, Any]:
    ex = dict(ex)
    for k in ("id", "title", "kind", "difficulty", "prompt", "hints"):
        if k not in ex:
            raise ContentError(f"{ex.get('id')}: missing {k}")
    if ex["difficulty"] not in XP_BY_DIFFICULTY:
        raise ContentError(f"{ex['id']}: bad difficulty")
    kind = ex["kind"]
    if kind == "predict_output":
        ex["expected_output"] = expected_output(ex["code"])
    elif kind == "code":
        results, err, steps, _ = run_code_tests(ex["solution"], ex["function_name"], ex["tests"])
        if err or not all(r["passed"] for r in results):
            raise ContentError(f"{ex['id']}: reference solution fails: {err or [r for r in results if not r['passed']]}")
        ex["reference_steps"] = steps
        s_results, s_err, _, _ = run_code_tests(ex["starter_code"], ex["function_name"], ex["tests"])
        if not s_err and s_results and all(r["passed"] for r in s_results):
            raise ContentError(f"{ex['id']}: starter code already passes all tests")
        ex["tests"] = [[list(a), e] for a, e in ex["tests"]]
    elif kind == "mcq":
        if not (0 <= ex["answer_index"] < len(ex["options"])):
            raise ContentError(f"{ex['id']}: answer_index out of range")
    elif kind == "short_answer":
        if not ex.get("accepted"):
            raise ContentError(f"{ex['id']}: no accepted answers")
    else:
        raise ContentError(f"{ex['id']}: unknown kind {kind}")
    return ex


def validated_track() -> list[dict[str, Any]]:
    ids: set[str] = set()
    skill_ids = {s["id"] for s in SKILLS}
    out = []
    for s in SKILLS:
        for r in s["requires"]:
            if r not in skill_ids:
                raise ContentError(f"{s['id']}: unknown prerequisite {r}")
        exs = []
        for e in s["exercises"]:
            if e["id"] in ids:
                raise ContentError(f"duplicate exercise id {e['id']}")
            ids.add(e["id"])
            exs.append(validate_exercise(e))
        lesson_n = sum(1 for e in exs if not e.get("review"))
        if lesson_n < 3:
            raise ContentError(f"{s['id']}: needs >= 3 lesson exercises for the mastery gate")
        out.append({**s, "exercises": exs})
    _check_acyclic(out)
    return out


def _check_acyclic(skills: list[dict]) -> None:
    graph = {s["id"]: s["requires"] for s in skills}
    state: dict[str, int] = {}

    def visit(n: str) -> None:
        if state.get(n) == 1:
            raise ContentError(f"prerequisite cycle at {n}")
        if state.get(n) == 2:
            return
        state[n] = 1
        for m in graph[n]:
            visit(m)
        state[n] = 2

    for n in graph:
        visit(n)


def seed(db: Database) -> None:
    track = validated_track()
    now = iso(utcnow())
    with db.tx() as c:
        for order, s in enumerate(track):
            c.execute("INSERT INTO skills (id,name,description,domain,sort_order) VALUES (?,?,?,?,?) "
                      "ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description, "
                      "domain=excluded.domain, sort_order=excluded.sort_order",
                      (s["id"], s["name"], s["description"], s["domain"], order))
            c.execute("DELETE FROM prerequisite_edges WHERE skill_id=?", (s["id"],))
            for r in s["requires"]:
                c.execute("INSERT INTO prerequisite_edges VALUES (?,?)", (s["id"], r))
            c.execute("INSERT INTO lessons VALUES (?,?) ON CONFLICT(skill_id) DO UPDATE SET body_json=excluded.body_json",
                      (s["id"], json.dumps(s["lesson"])))
            for i, e in enumerate(s["exercises"]):
                c.execute(
                    "INSERT INTO exercises (id,skill_id,kind,difficulty,source,is_transfer,is_review,sort_order,body_json,"
                    "created_at) VALUES (?,?,?,?, 'curated',?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET "
                    "kind=excluded.kind, difficulty=excluded.difficulty, is_transfer=excluded.is_transfer, "
                    "is_review=excluded.is_review, sort_order=excluded.sort_order, body_json=excluded.body_json",
                    (e["id"], s["id"], e["kind"], e["difficulty"], int(bool(e.get("transfer"))),
                     int(bool(e.get("review"))), i, json.dumps(e), now))
