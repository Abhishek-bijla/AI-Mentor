import itertools
import random
from datetime import timedelta

import pytest

from app import db as dbmod
from app.db import Database
from modules.lessons.knapsack import Knapsack, tables
from modules.lessons.references import References
from modules.lessons.service import SUBJECTS, LessonProblem, Lessons
from modules.lessons.transform2d import Transform2D

K = "dp.knapsack01"


@pytest.fixture
def lessons(tmp_path):
    d = Database(tmp_path / "t.db")
    yield Lessons(d)
    dbmod.set_clock(None)
    d.close()


def brute(items, cap):
    return max(sum(i["v"] for i in s) for n in range(len(items) + 1) for s in itertools.combinations(items, n)
               if sum(i["w"] for i in s) <= cap)


def test_knapsack_table_matches_the_brief_and_exhaustive_search():
    items = [{"w": 2, "v": 3}, {"w": 3, "v": 4}]
    d = tables(items, 5)
    assert (d[2][5], d[1][5], 4 + d[1][2]) == (7, 3, 7)
    assert tables([{"w": 2, "v": 3}], 4)[-1][4] == 3
    assert tables([{"w": 2, "v": 3}], 4, same_row=True)[-1][4] == 6
    rng = random.Random(7)
    for _ in range(400):
        items = [{"w": rng.randint(1, 7), "v": rng.randint(0, 20)} for _ in range(rng.randint(1, 6))]
        cap = rng.randint(0, 12)
        table = tables(items, cap)
        for i in range(1, len(items) + 1):
            for c in range(cap + 1):
                assert table[i][c] == brute(items[:i], c)


@pytest.mark.parametrize("lang", ["en", "hi"])
def test_every_step_of_random_tables_agrees_with_its_picture(lang):
    k, rng = Knapsack(), random.Random(3)
    for _ in range(40):
        items = [{"w": rng.randint(1, 5), "v": rng.randint(1, 9)} for _ in range(rng.randint(1, 4))]
        inputs = k.clean({"items": items, "capacity": rng.randint(1, 8)})
        for st in k.build(inputs, lang):
            v = st["visual"]
            r, c = v["cell"]
            assert st["id"] == f"D[{r},{c}]" and v["table"][r][c] == v["best"] == st["predict"]["answer"]
            assert v["skip"]["value"] == v["table"][r - 1][c]
            if v["take"]["enabled"]:
                a, b = v["take"]["from"]
                assert a == r - 1 and v["take"]["value"] == v["take"]["gain"] + v["table"][a][b]
            chosen = [i for i in v["items"] if i["name"] in v["selected"]]
            assert sum(i["v"] for i in chosen) == v["best"] and sum(i["w"] for i in chosen) == c - v["left"]


def test_reference_answers_match_real_python():
    """The model of names and lists is compared with what Python really does for every allowed program."""
    r = References()
    for copy, op, index, value in itertools.product(("alias", "shallow", "deep"), ("append", "assign"), (0, 1), (5, 9)):
        inputs = r.clean({"a": [[0], [1]], "copy": copy, "op": op, "index": index, "value": value})
        a = [[0], [1]]
        b = a if copy == "alias" else a.copy() if copy == "shallow" else [x[:] for x in a]
        if op == "append":
            b[index].append(value)
        else:
            b[index] = [value]
        g = r.grade(inputs, {"value": repr(a[index])}, "en")
        assert g.correct, (copy, op, index, value, a, b, g)


def test_matrix_points_match_direct_multiplication_through_zero_and_negative_scale():
    t = Transform2D()
    for s in (2, 1, 0, -1, -1.5):
        inputs = t.clean({"m": [[s, 0], [0, 1]], "v": [1, 2]})
        last = t.build(inputs)[-1]["visual"]
        assert last["image"] == [s, 2] and last["det"] == s and last["collapsed"] == (s == 0)


@pytest.mark.parametrize("sid", list(SUBJECTS))
@pytest.mark.parametrize("lang", ["en", "hi"])
def test_every_subject_offers_complete_steps_hints_and_solvable_fresh_problems(sid, lang):
    s = SUBJECTS[sid]
    for seed in range(25):
        inputs = s.clean(s.fresh(random.Random(seed), seed == 0))
        assert len(s.hints(inputs, lang)) == 4 and s.question(inputs, lang)["prompt"]
        for st in s.build(inputs, lang):
            assert st["alt"] and all(st["text"][d] for d in ("simple", "normal", "deep"))


def test_misconception_is_asked_about_before_it_is_assigned(lessons):
    lessons.open(K)
    v = lessons.act(K, {"type": "problem"})
    assert "Capacity is 4" in v["problem"]["prompt"] and "solution" not in v["problem"]
    v = lessons.act(K, {"type": "answer", "response": {"value": 10}})
    last = v["problem"]["last"]
    assert not last["correct"] and [c["id"] for c in last["choices"]] == ["reused_item"] and not last["next"]
    assert lessons.standing(K)["first_error"] is None
    v = lessons.act(K, {"type": "answer", "response": {"value": 11}})
    assert [c["id"] for c in v["problem"]["last"]["choices"]] == ["overweight"]
    v = lessons.act(K, {"type": "confirm", "choice": "overweight"})
    assert "4" in v["problem"]["last"]["next"]
    v = lessons.act(K, {"type": "answer", "response": {"value": 6}})
    assert v["problem"]["status"] == "solved"
    st = v["standing"]
    assert st["level"] == "assisted" and st["first_error"] == "overweight" and not st["durable"]


def solve(lessons, first_wrong=False):
    v = lessons.act(K, {"type": "problem"})
    r = lessons.db.q1("SELECT state_json FROM lesson_state WHERE lesson_id=?", (K,))
    import json
    p = json.loads(r["state_json"])["problem"]["inputs"]
    return v, tables(p["items"], p["capacity"])[-1][p["capacity"]]


def test_hinted_and_revealed_work_never_counts_as_independent(lessons):
    lessons.open(K)
    _, best = solve(lessons)
    lessons.act(K, {"type": "hint"})
    assert lessons.act(K, {"type": "answer", "response": {"value": best}})["standing"]["counts"]["independent"] == 0
    solve(lessons)
    v = lessons.act(K, {"type": "reveal"})
    assert v["standing"]["counts"] == {"exposure": 1, "reviewed": 1, "assisted": 1, "independent": 0, "recall": 0}
    with pytest.raises(LessonProblem):
        lessons.act(K, {"type": "answer", "response": {"value": 1}})


def test_later_recall_updates_once_and_moves_the_review(lessons):
    lessons.open(K)
    _, best = solve(lessons)
    v = lessons.act(K, {"type": "answer", "response": {"value": best}})
    assert v["standing"]["level"] == "independent" and v["review"] and not v["review"]["due"]
    dbmod.set_clock(dbmod.utcnow() + timedelta(days=2))
    v, best = solve(lessons)
    assert v["problem"]["kind"] == "review" and v["review"]["due"]
    v = lessons.act(K, {"type": "answer", "response": {"value": best}})
    assert v["standing"]["durable"] and v["standing"]["counts"]["recall"] == 1
    with pytest.raises(LessonProblem):
        lessons.act(K, {"type": "answer", "response": {"value": best}})
    reopened = Lessons(lessons.db).open(K)
    assert reopened["standing"]["counts"]["recall"] == 1 and len(lessons.reviews()) == 1


def test_practice_mode_withholds_the_result_until_a_prediction(lessons):
    lessons.open(K)
    v = lessons.act(K, {"type": "prefs", "mode": "practice"})
    cur = v["current"]
    assert cur["text"] is None and cur["visual"]["best"] is None and cur["visual"]["table"][2][5] is None
    assert "answer" not in cur["predict"]
    v = lessons.act(K, {"type": "predict", "value": 6})
    assert v["current"]["predict"]["made"] == {"value": 6, "correct": False, "answer": 7} and v["current"]["text"]


def test_unreadable_state_is_kept_aside(lessons):
    lessons.open(K)
    lessons.db.x("UPDATE lesson_state SET state_json='{broken'")
    v = lessons.open(K)
    assert v["recovered"] and v["current"]["id"] == "D[2,5]"
    assert lessons.db.q1("SELECT state_json FROM lesson_state_recovery")["state_json"] == "{broken"
    assert not lessons.open(K)["recovered"]


# ---- lessons on the shared panels, each checked against an independent source of truth
def test_recursion_matches_real_python():
    from modules.lessons.traces import Recursion
    s = Recursion()
    for fn, top in (("factorial", 6), ("sum", 6), ("fibonacci", 5)):
        for n in range(top + 1):
            env, count = {}, [0]
            exec("\n".join(s.CODE[fn]), env)  # our own three-line programs, never learner code
            real = env["f"]
            env["f"] = lambda k, r=real: (count.__setitem__(0, count[0] + 1), r(k))[1]
            assert s.answer({"fn": fn, "n": n}) == (env["f"](n), count[0])


def test_traversal_matches_a_second_implementation():
    from modules.lessons.traces import Traversal
    s, rng = Traversal(), random.Random(1)
    for _ in range(200):
        p = s.clean({"method": "BFS", "start": rng.choice("ABCDEF"), "edges": rng.sample(s.PAIRS, rng.randint(1, 10))})
        near = {v: s.near(p, v) for v in "ABCDEF"}
        level, dist, order = [p["start"]], {p["start"]: 0}, [p["start"]]
        while level:
            nxt = [w for v in level for w in near[v]]
            level = [w for w in dict.fromkeys(nxt) if w not in dist]
            dist |= {w: max(dist.values()) + 1 for w in level} if level else {}
            order += level
        got = s.run(p)
        assert got[0] == order and got[3] == dist
        seen = []

        def dfs(v):
            if v not in seen:
                seen.append(v)
                for w in near[v]:
                    dfs(w)
        dfs(p["start"])
        assert s.run({**p, "method": "DFS"})[0] == seen


def test_pipeline_known_schedules():
    from modules.lessons.traces import Pipeline
    s = Pipeline()
    total = lambda **k: s.schedule(s.clean(k))[-1]["WB"]  # noqa: E731
    assert total(forwarding="on", count=6) == 10
    assert total(forwarding="off", count=2, i2="after add") == 8
    assert total(forwarding="on", count=2, i2="after add") == 6
    assert total(forwarding="on", count=2, i2="after load") == 7
    for seed in range(40):  # no two instructions may use the same stage in the same cycle
        rows = s.schedule(s.fresh(random.Random(seed), False))
        for st in s.STAGES:
            assert len({r[st] for r in rows}) == len(rows)


def test_joins_match_sqlite():
    import sqlite3
    from modules.lessons.traces import Joins
    s = Joins()
    for seed in range(60):
        p = s.fresh(random.Random(seed), False)
        left, right = s.ids(p)
        c = sqlite3.connect(":memory:")
        c.executescript("CREATE TABLE students(id,name); CREATE TABLE marks(sid,subject);")
        c.executemany("INSERT INTO students VALUES (?,?)", [(i, s.NAMES[i]) for i in left])
        c.executemany("INSERT INTO marks VALUES (?,?)", [(i, s.SUBJ[k]) for k, i in enumerate(right)])
        for kind in ("inner", "left"):
            sql = c.execute(f"SELECT name, COALESCE(subject,'NULL') FROM students {kind} JOIN marks ON students.id = marks.sid").fetchall()
            assert sorted(sql) == sorted(s.rows({**p, "kind": kind}))
        c.close()


def test_descent_matches_the_closed_form():
    from modules.lessons.traces import Descent
    s = Descent()
    for seed in range(60):
        p = s.clean(s.fresh(random.Random(seed), False))
        for k, x in enumerate(s.path(p)):
            assert abs(x - (p["c"] + (1 - 2 * p["lr"]) ** k * (p["x0"] - p["c"]))) < 1e-4


def right_answers(s, p):
    return {"rec.callstack": lambda: dict(zip(("value", "calls"), s.answer(p))), "graph.traversal": lambda: {"order": " ".join(s.run(p)[0])},
            "cpu.pipeline": lambda: {"cycles": s.schedule(p)[-1]["WB"]}, "db.joins": lambda: dict(zip(("inner", "left"), s.counts(p))),
            "ml.descent": lambda: dict(zip(("one", "two"), s.path(p)[1:3]))}[s.id]()


@pytest.mark.parametrize("sid", ["rec.callstack", "graph.traversal", "cpu.pipeline", "db.joins", "ml.descent"])
def test_panel_lessons_grade_right_and_wrong_answers(sid):
    s = SUBJECTS[sid]
    for seed in range(40):
        p = s.clean(s.fresh(random.Random(seed), seed == 0))
        good = right_answers(s, p)
        assert s.grade(p, good, "en").correct and s.grade(p, {k: str(v) for k, v in good.items()}, "hi").correct
        bad = s.grade(p, {k: "F A" if isinstance(v, str) else v + 77 for k, v in good.items()}, "en")
        assert not bad.correct and (bad.ask or bad.suspects or bad.change)


@pytest.mark.parametrize("sid,answer,suspect", [
    ("rec.callstack", {"value": 24, "calls": 4}, "base_call"), ("graph.traversal", {"order": "A B D E C F"}, None),
    ("cpu.pipeline", {"cycles": 7}, "no_stalls"), ("db.joins", {"inner": 1, "left": 4}, "one_match"), ("ml.descent", {"one": 4, "two": 5.5}, "uphill")])
def test_panel_lessons_ask_about_the_likely_slip(sid, answer, suspect):
    s = SUBJECTS[sid]
    g = s.grade(s.clean(s.fresh(random.Random(0), True)), answer, "en")
    assert not g.correct and (suspect is None or suspect in [x.id for x in g.suspects])


@pytest.mark.parametrize("sid", list(SUBJECTS))
def test_practice_mode_never_sends_the_hidden_answer(lessons, sid):
    lessons.open(sid)
    v = lessons.act(sid, {"type": "prefs", "mode": "practice"})
    for k in range(len(v["steps"])):
        v = lessons.act(sid, {"type": "step", "step": k})
        if v["current"]["visual"].get("hidden"):
            assert v["current"]["text"] is None and "answer" not in v["current"]["predict"] and k > 0 or SUBJECTS[sid].renderer != "panels"
