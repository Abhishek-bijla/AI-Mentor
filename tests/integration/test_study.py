from datetime import timedelta

import pytest

from app import db as dbmod
from modules.lessons.service import SUBJECTS

ALL = ["rec.callstack", "graph.traversal", "cpu.pipeline", "db.joins", "ml.descent"]


@pytest.fixture
def client(make_client):
    c, app = make_client()
    c.app_state = app.state
    return c


def answers(client, exam_id):
    import json
    from tests.unit.test_lessons import right_answers
    items = json.loads(client.app_state.db.q1("SELECT state_json FROM exams WHERE id=?", (exam_id,))[0])["items"]
    return [right_answers(SUBJECTS[i["lesson_id"]], i["inputs"]) for i in items]


def test_notes_save_edit_and_refuse_a_stale_overwrite(client):
    n = client.post("/api/notes", json={"title": "", "body": "x"}).json()
    assert n["title"] == "Untitled note"
    a = client.put(f"/api/notes/{n['id']}", json={"title": "DP", "body": "Table :: rows and columns\nplain line", "base": n["updated_at"]}).json()
    b = client.put(f"/api/notes/{n['id']}", json={"title": "DP", "body": a["body"] + "\n- Row i-1 :: earlier items", "base": a["updated_at"]}).json()
    assert b["updated_at"] > a["updated_at"] > n["updated_at"]
    stale = client.put(f"/api/notes/{n['id']}", json={"title": "old", "body": "lost", "base": n["updated_at"]})
    assert stale.status_code == 409 and client.get("/api/notes").json()[0]["body"] == b["body"]
    assert client.post(f"/api/notes/{n['id']}/cards").json() == {"made": 2}
    assert client.post(f"/api/notes/{n['id']}/cards").json() == {"made": 0}
    assert client.delete(f"/api/notes/{n['id']}").json()["deleted"] and client.get("/api/notes").json() == []


def test_flashcard_intervals_and_double_click(client):
    c = client.post("/api/cards", json={"front": "BFS uses", "back": "a queue"}).json()
    assert c["due"]
    c = client.post(f"/api/cards/{c['id']}/review", json={"good": True}).json()
    assert not c["due"] and c["reviews"] == 1
    assert client.post(f"/api/cards/{c['id']}/review", json={"good": True}).status_code == 409
    now = dbmod.utcnow() + timedelta(days=1, minutes=1)
    dbmod.set_clock(now)
    c = client.post(f"/api/cards/{c['id']}/review", json={"good": False}).json()
    assert c["interval_index"] == 0 and c["due_at"] == dbmod.iso(now + timedelta(minutes=10))
    assert client.post("/api/cards", json={"front": " ", "back": "x"}).status_code == 422


def test_exam_hides_solutions_until_the_end_and_records_each_topic_once(client):
    e = client.post("/api/exams", json={"lesson_ids": ALL, "questions": 5, "minutes": 10}).json()
    assert len(e["questions"]) == 5 and not any("solution" in q or "result" in q for q in e["questions"])
    assert client.post("/api/exams", json={"lesson_ids": ALL, "questions": 1, "minutes": 5}).status_code == 409
    for k, good in enumerate(answers(client, e["id"])[:4]):
        client.put(f"/api/exams/{e['id']}/answer", json={"index": k, "response": good})
    assert client.get("/api/exams/current").json()["exam"]["questions"][0]["response"]  # still there after a reload
    done = client.post(f"/api/exams/{e['id']}/finish").json()
    assert done["correct"] == 4 and done["questions"][4]["result"] == {"correct": False, "answered": False, "note": "Not answered."}
    assert all(q["solution"] for q in done["questions"])
    assert client.post(f"/api/exams/{e['id']}/finish").json() == done
    levels = {x["id"]: x["standing"]["counts"]["independent"] for x in client.get("/api/lessons").json()}
    assert [levels[i] for i in ALL] == [1, 1, 1, 1, 0]
    assert len(client.get("/api/lessons/reviews").json()) == 4


def test_exam_closes_itself_and_refuses_late_answers(client):
    e = client.post("/api/exams", json={"lesson_ids": ["db.joins"], "questions": 2, "minutes": 1}).json()
    good = answers(client, e["id"])
    client.put(f"/api/exams/{e['id']}/answer", json={"index": 0, "response": good[0]})
    later = dbmod.utcnow() + timedelta(minutes=3)
    dbmod.set_clock(later)
    assert client.put(f"/api/exams/{e['id']}/answer", json={"index": 1, "response": good[1]}).status_code == 409
    assert client.get("/api/exams/current").json() == {"exam": None}
    assert client.get("/api/exams").json()[0]["correct"] == 1


def test_asking_the_tutor_during_an_exam_counts_as_help(client):
    e = client.post("/api/exams", json={"lesson_ids": ["db.joins"], "questions": 1, "minutes": 5}).json()
    client.post("/api/chat/stream", json={"message": "help with joins"}).read()
    client.put(f"/api/exams/{e['id']}/answer", json={"index": 0, "response": answers(client, e["id"])[0]})
    assert client.post(f"/api/exams/{e['id']}/finish").json()["helped"] is True
    c = next(x for x in client.get("/api/lessons").json() if x["id"] == "db.joins")["standing"]["counts"]
    assert c["assisted"] == 1 and c["independent"] == 0


def test_plan_spreads_topics_keeps_revision_time_and_links_lessons(client):
    end = (dbmod.utcnow().astimezone().date() + timedelta(days=10)).isoformat()
    p = client.post("/api/plan", json={"title": "DAA", "exam_date": end, "topics": ["Recursion", "Knapsack", "BFS and DFS", "Greedy", ""]}).json()["plan"]
    study = [i for i in p["items"] if i["kind"] == "study"]
    assert [i["topic"] for i in study] == ["Recursion", "Knapsack", "BFS and DFS", "Greedy"]
    assert [i["lesson_id"] for i in study] == ["rec.callstack", "dp.knapsack01", "graph.traversal", None]
    last = p["items"][-1]
    assert last["kind"] == "exam" and all(i["date"] < end for i in p["items"]) and study[-1]["date"] < last["date"]
    assert client.post("/api/plan/tick", json={"item": 0, "done": True}).json()["plan"]["items"][0]["done"]
    for bad in ({"exam_date": "2001-01-01", "topics": ["x"]}, {"exam_date": "soon", "topics": ["x"]}, {"exam_date": end, "topics": []}):
        assert client.post("/api/plan", json=bad).status_code == 422
    assert client.delete("/api/plan").json()["deleted"] and client.get("/api/plan").json() == {"plan": None}


def test_export_and_delete_cover_the_study_data(client):
    client.post("/api/notes", json={"title": "n", "body": "mine"})
    client.post("/api/cards", json={"front": "f", "back": "b"})
    data = client.get("/api/data/export").json()
    assert data["notes"][0]["body"] == "mine" and data["flashcards"] and "exams" in data and "study_plan" in data
