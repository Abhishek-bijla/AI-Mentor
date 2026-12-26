import json


def ask(client, **body):
    seen = {}
    with client.stream("POST", "/api/chat/stream", json={"role": "friend", "use_documents": False, **body}) as r:
        assert r.status_code == 200
        event = ""
        for line in r.iter_lines():
            if line.startswith("event: "):
                event = line[7:]
            elif line.startswith("data: ") and event in ("meta", "done"):
                seen[event] = json.loads(line[6:])
    return seen["meta"]


def test_the_tutor_opens_the_book_the_learner_mentions(client):
    up = client.post("/api/documents/import", files={"file": ("LLM-guide.txt", "A language model predicts the next word. " * 20, "text/plain")})
    assert up.status_code in (200, 201), up.text
    first = ask(client, message="Teach me that LLM PDF that I sent to you.", voice=True)
    assert [c["title"] for c in first["citations"]] == ["LLM-guide"]
    again = ask(client, message="What does predicts mean there?", voice=True, session_id=first["session_id"])
    assert again["citations"], "a follow-up in a call keeps the page"
    assert ask(client, message="Teach me page 9 of the LLM pdf", voice=True)["citations"] == []
    assert ask(client, message="Hello?", voice=True, session_id=first["session_id"])["citations"] == []


def test_preparing_a_call_stores_nothing(client):
    before = client.get("/api/chat/sessions").json()
    assert client.post("/api/chat/prepare", json={"role": "friend"}).json() == {"prepared": True}
    assert client.get("/api/chat/sessions").json() == before
