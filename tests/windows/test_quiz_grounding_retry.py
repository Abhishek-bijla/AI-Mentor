from unittest.mock import AsyncMock

import pytest

from modules.rag.library import validate_quiz_question


def test_quiz_displays_source_punctuation():
    passage = "Chlorophyll is the green pigment that absorbs light in the chloroplast."
    question = {
        "question": "Which pigment absorbs light?",
        "options": ["Chlorophyll", "Water", "Sugar", "Oxygen"],
        "answer_index": 0,
        "evidence": passage.replace(".", "!"),
    }

    result = validate_quiz_question(question, passage)

    assert result is not None
    assert result["evidence"] == passage


@pytest.mark.parametrize(
    ("malformed_questions", "valid_on_retry"),
    [(False, True), (False, False), (True, True)],
    ids=["valid-on-retry", "both-unsupported", "malformed-then-valid"],
)
def test_document_quiz_retries_invalid_output(make_client, monkeypatch, malformed_questions, valid_on_retry):
    client, app = make_client()
    evidence = "Chlorophyll is the green pigment that absorbs light in the chloroplast."
    document = client.post(
        "/api/documents/import",
        files={"file": ("notes.txt", (evidence + " ").encode("utf-8") * 4, "text/plain")},
    ).json()
    question = {
        "question": "Which pigment absorbs light?",
        "options": ["Chlorophyll", "Water", "Sugar", "Oxygen"],
        "answer_index": 0,
        "evidence": evidence,
    }
    invalid = {**question, "evidence": "A pigment inside the plant can absorb visible light."}
    generate = AsyncMock(side_effect=[
        {"questions": invalid if malformed_questions else [invalid]},
        {"questions": [question if valid_on_retry else invalid]},
    ])
    monkeypatch.setattr(app.state.learning, "generate_json", generate)

    response = client.post(f"/api/documents/{document['id']}/quiz", json={"n": 1})

    assert generate.await_count == 2
    if valid_on_retry:
        assert response.status_code == 200
        assert response.json()[0]["evidence"] == evidence
        assert response.json()[0]["citation"]["document_id"] == document["id"]
    else:
        assert response.status_code == 503
        assert response.json()["error"]["code"] == "quiz_unavailable"
