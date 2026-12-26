from datetime import date, timedelta

import pytest
from modules.study import today
from modules.tutor import tools

from tests.conftest import TOKEN
from tests.integration.test_learner_record import ask, system


@pytest.mark.parametrize("tool", sorted(tools.TOOLS))
def test_each_tool_sends_its_own_task_and_is_stored(client, tool):
    out = ask(client, message="A stack removes the newest item first.", tool=tool)
    s = system(client)
    assert tools.TOOLS[tool].task in s and " tool" not in tools.note(tool).lower()
    assert out["done"]["finish_reason"] == "stop"
    titles = [x["title"] for x in client.get("/api/chat/sessions").json()]
    assert titles[0].startswith(tools.TOOLS[tool].title + ": A stack")


def test_a_tool_never_opens_the_learner_record_or_a_book(client):
    ask(client, message="How am I doing? Read page 2 of my PDF.", tool="translate")
    s = system(client)
    assert "LEARNER RECORD" not in s and "SOURCES:" not in s
    assert "Reply instructions" not in client.app.state.llm.calls[-1]["messages"][-1]["content"]


def test_unknown_tool_is_refused(client):
    assert client.post("/api/chat/stream", json={"message": "hi", "tool": "hack"}).status_code == 422


def test_cards_are_suggested_not_saved(client):
    r = client.post("/api/tools/cards", json={"text": "Stacks and queues", "n": 5})
    assert r.status_code == 200 and [c["front"] for c in r.json()["cards"]] == ["What does a stack remove first?", "What does a queue remove first?"]
    assert client.get("/api/cards").json() == []
    assert client.post("/api/tools/cards", json={"text": "x" * 6001}).status_code == 422


def test_bad_cards_are_dropped():
    assert tools.clean_cards({"cards": [{"front": "Q one?"}, "text", {"front": "Good question?", "back": " An  answer "}, {"front": "good question", "back": "again"}]}, 5) == [
        {"front": "Good question?", "back": "An answer"}]
    assert tools.clean_cards(["no"], 5) == [] and tools.clean_cards({"cards": "no"}, 5) == []


def test_today_counts_stored_work_only(client):
    empty = client.get("/api/home").json()["today"]
    assert empty["streak"] == 0 and len(empty["week"]) == 7 and not any(d["count"] for d in empty["week"])
    ask(client, message="What is a queue?")
    client.post("/api/notes", json={"title": "Queues", "body": "First in, first out"})
    t = client.get("/api/home").json()["today"]
    assert (t["questions"], t["notes"], t["problems"], t["streak"], t["week"][-1]["count"]) == (1, 1, 0, 1, 2)
    xp = client.get("/api/progress").json()["xp_total"]
    assert xp == 0  # asking and using tools never earns XP


def test_streak():
    d = date(2026, 12, 26)
    days = {d - timedelta(days=i) for i in (1, 2, 4)}
    assert today.streak(days, d) == 2 and today.streak(days | {d}, d) == 3 and today.streak({d - timedelta(days=2)}, d) == 0


def test_child_style_is_saved_and_reaches_the_tutor(client):
    assert client.put("/api/settings", json={"explanation_style": "child"}).json()["explanation_style"] == "child"
    ask(client, message="What is a loop?")
    assert "**Remember:**" in system(client)
    ask(client, message="Is 7 a prime number? Answer yes or no.")
    assert "**Remember:**" not in system(client)  # a quick question still gets a quick answer


def test_continue_goes_on_and_translate_has_one_language_rule(client):
    client.put("/api/settings", json={"language": "hindi"})
    out = ask(client, message="यह एक किताब है।", tool="translate")
    assert "Always reply" not in system(client)
    ask(client, message=tools.CONTINUE, tool="translate", session_id=out["meta"]["session_id"])
    assert "cut off" in system(client) and "Translate the learner" not in system(client)


def test_card_text_must_fit_the_model(client):
    r = client.post("/api/tools/cards", json={"text": "हिन्दी पाठ " * 540})
    assert r.status_code == 413 and r.json()["error"]["code"] == "too_long"


def test_editing_an_old_note_keeps_the_day_it_was_written(client):
    db = client.app.state.db
    n = client.post("/api/notes", json={"title": "a", "body": "b"}).json()["id"]
    assert today.view(db)["notes"] == 1
    db.x("UPDATE notes SET created_at=strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 day') WHERE id=?", (n,))
    v = today.view(db)
    assert v["notes"] == 1 and v["streak"] == 2


def test_leaving_the_card_maker_frees_the_model(make_client):
    """Over a real connection, because the test client cannot hang up."""
    import asyncio
    import socket
    import threading
    import time

    import httpx
    import uvicorn
    from modules.llm.fixture import FixtureLLM

    class Slow(FixtureLLM):
        async def stream_chat(self, *a, **k):
            await asyncio.sleep(30)
            yield  # never reached

    c, app = make_client(llm=Slow())
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error"))
    t = threading.Thread(target=server.run, daemon=True)
    t.start()
    while not server.started:
        time.sleep(0.05)
    try:
        with pytest.raises(httpx.ReadTimeout):  # hang up after a second
            r = httpx.post(f"http://127.0.0.1:{port}/api/tools/cards", json={"text": "stacks"}, headers={"X-MentorOS-Token": TOKEN, "Host": "testserver"}, timeout=1)
            pytest.fail(r.text)
        end = time.time() + 4
        while app.state.queue.busy and time.time() < end:
            time.sleep(0.1)
        assert not app.state.queue.busy
    finally:
        server.should_exit = True
        t.join(5)
