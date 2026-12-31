import json
from datetime import timedelta

import pytest

from app import db as dbmod
from modules.llm.base import LLMError
from modules.llm.fixture import FixtureLLM

TOPICS = ["stack", "queue", "tree", "graph", "heap", "array", "record", "string", "matrix", "bitmap", "ledger", "socket"]


def text(name: str) -> str:
    return "\n\n".join(f"The {t} in {name} keeps its {t} items in the {t} order. A {t} of {name} grows when a {t} item is added to it. "
                       f"Removing from the {t} of {name} takes the {t} item that the rule names. Every {t} in {name} has a {t} limit." for t in TOPICS)


@pytest.fixture
def client(make_client):
    c, app = make_client()
    c.app_state = app.state
    return c


def add(c, name="book.txt", body=None):
    body = body or f"Chapter 1 Storage\n{text('storage')}\fChapter 2 Motion\n{text('motion')}"
    r = c.post("/api/documents/import", files={"file": (name, body.encode(), "text/plain")})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def write_all(c, k):
    while len(k["questions"]) < k["planned"]:
        n = len(k["questions"])
        r = c.post(f"/api/checks/{k['id']}/question")
        assert r.status_code == 200, r.text
        k = r.json()
        assert len(k["questions"]) == n + 1 or k["planned"] == n
    return k


def key(c, kid):
    return [q["answer_index"] for q in json.loads(c.app_state.db.q1("SELECT state_json FROM chapter_checks WHERE id=?", (kid,))[0])["questions"]]


def take(c, chapter, wrong=0):
    k = write_all(c, c.post(f"/api/chapters/{chapter}/check").json())
    for i, right in enumerate(key(c, k["id"])):
        c.put(f"/api/checks/{k['id']}/answer", json={"index": i, "choice": -1 if i < wrong else right})
    return c.post(f"/api/checks/{k['id']}/finish").json()


def chapters(c, doc):
    return c.get(f"/api/documents/{doc}/chapters").json()["chapters"]


def test_weak_then_strong_with_new_questions(client):
    doc = add(client)
    b = client.get(f"/api/documents/{doc}/chapters").json()
    assert b["found_by"] == "headings" and [(x["title"], x["level"]) for x in b["chapters"]] == [("Chapter 1: Storage", "new"), ("Chapter 2: Motion", "new")]
    cid = b["chapters"][0]["id"]
    xp = client.get("/api/progress").json()
    first = take(client, cid, wrong=2)
    assert first["counted"] == 5 and first["correct"] == 3 and first["missed"] == [1] and first["chapter"]["level"] == "weak"
    assert all(q["evidence"] and q["page"] == 1 for q in first["questions"])
    after = client.get("/api/progress").json()
    assert after["xp_total"] == xp["xp_total"] and after["attempts_total"] == xp["attempts_total"]  # model-written keys earn nothing
    assert chapters(client, doc)[1]["level"] == "new" and client.get("/api/home").json()["chapters_due"] == []

    dbmod.set_clock(dbmod.utcnow() + timedelta(days=2, minutes=1))
    assert [x["id"] for x in client.get("/api/home").json()["chapters_due"]] == [cid]
    second = take(client, cid)
    assert second["later"] and not second["helped"] and second["chapter"]["level"] == "strong"
    keys = lambda k: {(q["question"], q["options"][q["answer_index"]]) for q in k["questions"]}  # noqa: E731
    assert not keys(first) & keys(second) and len(keys(second)) == 5
    assert [x["level"] for x in client.get("/api/chapters").json()] == ["strong"]


def test_answers_stay_on_the_server_until_the_end(client):
    cid = chapters(client, add(client))[0]["id"]
    k = client.post(f"/api/chapters/{cid}/check").json()
    assert k["questions"] == [] and client.post(f"/api/checks/{k['id']}/finish").status_code == 409
    k = client.post(f"/api/checks/{k['id']}/question").json()
    assert set(k["questions"][0]) == {"question", "options", "choice"}
    assert client.put(f"/api/checks/{k['id']}/dispute", json={"index": 0, "wrong": True}).status_code == 409
    client.put(f"/api/checks/{k['id']}/answer", json={"index": 0, "choice": 0})
    assert client.post(f"/api/checks/{k['id']}/finish").status_code == 409  # four more to come
    again = client.post(f"/api/chapters/{cid}/check").json()
    assert again["id"] == k["id"] and again["questions"][0]["choice"] == 0  # reopening carries on
    assert client.put(f"/api/checks/{k['id']}/answer", json={"index": 3, "choice": 0}).status_code == 422
    assert client.delete(f"/api/checks/{k['id']}").json()["deleted"] and chapters(client, chapters_doc(client))[0]["checks"] == 0


def chapters_doc(c):
    return c.get("/api/documents").json()[0]["id"]


@pytest.mark.parametrize("help_", ["page", "ask", "search", "original"])
def test_looking_or_asking_during_the_check_is_help(client, help_):
    doc = add(client)
    cid = chapters(client, doc)[0]["id"]
    take(client, cid)
    dbmod.set_clock(dbmod.utcnow() + timedelta(days=4))
    k = write_all(client, client.post(f"/api/chapters/{cid}/check").json())
    if help_ == "page":
        client.get(f"/api/documents/{doc}/page/1")
    elif help_ == "original":
        client.get(f"/api/documents/{doc}/original")
    elif help_ == "search":
        client.get("/api/documents/search", params={"q": "stack"})
    else:
        client.post("/api/chat/stream", json={"role": "teacher", "message": "What is a stack?"})
    for i, right in enumerate(key(client, k["id"])):
        client.put(f"/api/checks/{k['id']}/answer", json={"index": i, "choice": right})
    done = client.post(f"/api/checks/{k['id']}/finish").json()
    assert done["helped"] and done["chapter"]["level"] == "good"


def test_a_disputed_question_stops_counting_and_can_be_put_back(client):
    cid = chapters(client, add(client))[0]["id"]
    k = take(client, cid, wrong=2)
    k = client.put(f"/api/checks/{k['id']}/dispute", json={"index": 0, "wrong": True}).json()
    assert (k["counted"], k["correct"], k["chapter"]["level"]) == (4, 3, "unsure")
    k = client.put(f"/api/checks/{k['id']}/dispute", json={"index": 0, "wrong": False}).json()
    assert (k["counted"], k["chapter"]["level"]) == (5, "weak")
    assert client.put(f"/api/checks/{k['id']}/answer", json={"index": 0, "choice": 1}).status_code == 409


def test_short_chapter_ends_early_and_says_not_sure(client):
    doc = add(client, "s.txt", "Chapter 1 One\nA stack removes the newest item before all of the others. " + "x" * 90 + f"\fChapter 2 Two\n{text('two')}")
    k = take(client, chapters(client, doc)[0]["id"])
    assert 1 <= k["counted"] < 4 and k["planned"] == len(k["questions"]) and k["chapter"]["level"] == "unsure"


class Broken(FixtureLLM):
    reply = "not json"

    async def stream_chat(self, messages, **k):
        if self.reply == "down":
            raise LLMError("model_unavailable", "Ollama is not running.")
        yield type("C", (), {"kind": "content", "text": self.reply})()


def test_a_bad_or_missing_model_is_reported_and_nothing_is_lost(make_client):
    llm = Broken()
    c, app = make_client(llm=llm)
    c.app_state = app.state
    k = c.post(f"/api/chapters/{chapters(c, add(c))[0]['id']}/check").json()
    r = c.post(f"/api/checks/{k['id']}/question")
    assert r.status_code == 502 and r.json()["error"]["code"] == "no_question"
    pool = lambda: len(json.loads(app.state.db.q1("SELECT state_json FROM chapter_checks")[0])["pool"])  # noqa: E731
    before = pool()
    llm.reply = "down"
    assert c.post(f"/api/checks/{k['id']}/question").status_code == 503 and pool() == before
    for reply in ('{"questions": [3]}', '{"questions": []}', "[]"):
        llm.reply = reply
        assert c.post(f"/api/checks/{k['id']}/question").status_code == 502


def test_page_ranges_can_be_renamed_and_follow_the_book_when_it_goes(client):
    doc = add(client, "plain.txt", "\f".join(text(f"page{i}") for i in range(13)))
    b = client.get(f"/api/documents/{doc}/chapters").json()
    assert b["found_by"] == "pages" and [(x["first_page"], x["last_page"]) for x in b["chapters"]] == [(1, 6), (7, 13)]
    cid = b["chapters"][0]["id"]
    assert client.put(f"/api/chapters/{cid}", json={"title": "  Sorting  and searching "}).json()["title"] == "Sorting and searching"
    assert client.put(f"/api/chapters/{cid}", json={"title": " "}).status_code == 422
    take(client, cid)
    assert client.get("/api/data/export").json()["chapter_checks"]
    client.delete(f"/api/documents/{doc}")
    assert client.get("/api/chapters").json() == [] and client.app_state.db.q1("SELECT COUNT(*) FROM chapter_checks")[0] == 0
    assert client.get(f"/api/documents/{doc}/chapters").status_code == 404 and client.get("/api/checks/1").status_code == 404


def test_the_tutor_knows_the_weak_chapter_and_everything_can_be_deleted(client):
    from modules.lessons.service import Lessons
    from modules.study.service import Study
    from modules.tutor.overview import summary
    db = client.app_state.db
    take(client, chapters(client, add(client))[0]["id"], wrong=3)
    s = summary(db, Lessons(db), Study(db, Lessons(db)))
    assert "Chapter 1: Storage (book): weak, last check 2 of 5 right, missed on page 1" in s and "Reread page 1 of 'book'" in s
    assert "Weak (shown by mistakes or needing help): Chapter 1: Storage" in s
    assert client.get("/api/home").json()["today"]["reviews"] == 1
    client.request("DELETE", "/api/data", json={"confirm": "DELETE"})
    assert db.q1("SELECT COUNT(*) FROM chapter_checks")[0] + db.q1("SELECT COUNT(*) FROM book_chapters")[0] == 0


def test_a_plan_from_chapters_gives_weak_and_long_ones_more_time(client):
    sizes = {"One": 2, "Two": 8, "Three": 2, "Four": 2}
    body = "\f".join(f"Chapter {n} {name}\n{text(name + str(p))}" for n, (name, size) in enumerate(sizes.items(), start=1) for p in range(size))
    doc = add(client, "plan.txt", body)
    ids = [c["id"] for c in chapters(client, doc)]
    assert [(c["first_page"], c["last_page"]) for c in chapters(client, doc)] == [(1, 2), (3, 10), (11, 12), (13, 14)]
    start = dbmod.utcnow()
    take(client, ids[3])
    dbmod.set_clock(start + timedelta(days=4))
    assert take(client, ids[3])["chapter"]["level"] == "strong"
    end = (dbmod.utcnow().astimezone().date() + timedelta(days=60)).isoformat()

    def days():
        p = client.post("/api/plan", json={"exam_date": end, "chapter_ids": ids, "topics": ["Recursion"]}).json()["plan"]
        first = p["items"][0]["date"]
        from datetime import date
        return p, {i["topic"]: (date.fromisoformat(i["date"]) - date.fromisoformat(first)).days for i in p["items"] if i["kind"] == "study"}
    p, before = days()
    assert list(before) == ["Chapter 1: One", "Chapter 2: Two", "Chapter 3: Three", "Recursion"]  # the strong one is not studied again
    assert before["Chapter 3: Three"] - before["Chapter 2: Two"] > 2 * (before["Chapter 2: Two"] - before["Chapter 1: One"])
    assert [i["kind"] for i in p["items"] if i["topic"] == "Chapter 4: Four"] == ["review"]
    take(client, ids[0], wrong=3)
    p, after = days()
    assert after["Chapter 2: Two"] > before["Chapter 2: Two"]
    assert p["items"][0]["chapter"] == {"id": ids[0], "document_id": doc, "level": "weak", "first_page": 1, "last_page": 2}
    assert client.post("/api/plan/tick", json={"item": 0, "done": True}).json()["plan"]["items"][0]["chapter"]["id"] == ids[0]
    client.delete(f"/api/documents/{doc}")
    left = client.get("/api/plan").json()["plan"]["items"][0]
    assert left["topic"] == "Chapter 1: One" and left["done"] and "chapter" not in left and "chapter_id" not in left
    assert client.post("/api/plan", json={"exam_date": end, "chapter_ids": [999]}).status_code == 404
    assert client.post("/api/plan", json={"exam_date": end}).status_code == 422


def test_remembering_compares_first_and_later_checks_only_when_unaided(client, monkeypatch):
    monkeypatch.setattr("app.ops.RateLimiter.wait", lambda *a, **k: 0.0)  # forty questions in a second is not something a person does
    doc = add(client, "r.txt", "\f".join(f"Chapter {n} Topic{n}\n{text('topic' + str(n))}" for n in range(1, 5)))
    ids = [c["id"] for c in chapters(client, doc)]
    see = lambda: client.get("/api/remembering").json()  # noqa: E731
    assert see() == {"chapters": [], "enough": False, "needed": 3, "first": None, "later": None, "lesson_reviews": {"passed": 0, "total": 0}}
    for c in ids:
        take(client, c, wrong=3)
    take(client, ids[0])  # too early to show memory
    assert see()["chapters"] == []
    dbmod.set_clock(dbmod.utcnow() + timedelta(days=5))
    take(client, ids[0], wrong=1)
    assert not see()["enough"] and see()["needed"] == 2
    for c in ids[1:3]:
        take(client, c)
    k = write_all(client, client.post(f"/api/chapters/{ids[3]}/check").json())
    client.get(f"/api/documents/{doc}/page/4")
    for i, right in enumerate(key(client, k["id"])):
        client.put(f"/api/checks/{k['id']}/answer", json={"index": i, "choice": right})
    client.post(f"/api/checks/{k['id']}/finish")
    r = see()
    assert r["enough"] and len(r["chapters"]) == 3 and r["first"] == pytest.approx(0.4) and r["later"] == pytest.approx((0.8 + 1 + 1) / 3)
