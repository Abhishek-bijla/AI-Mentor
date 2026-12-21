"""Document quizzes stay grounded but tolerate a near-verbatim quote and retry once (offline gate, 2026-12-21)."""
import json

from modules.rag.library import snap_evidence, validate_quiz_question

PASSAGE = ("Plants make their own food. Photosynthesis uses sunlight, water and carbon dioxide to make glucose. "
           "Oxygen is released as a by-product. Chlorophyll in the leaves absorbs the light.")
GOOD_SENT = "Photosynthesis uses sunlight, water and carbon dioxide to make glucose."


def q(evidence, ans=0, opts=("sunlight water and carbon dioxide", "only soil", "moonlight", "salt")):
    return {"question": "What does photosynthesis use?", "options": list(opts), "answer_index": ans, "evidence": evidence}


def test_near_verbatim_evidence_snaps_to_the_real_sentence():
    v = validate_quiz_question(q("Photosynthesis uses the sunlight, water and CO2 carbon dioxide to make glucose"), PASSAGE)
    assert v and v["evidence"] == GOOD_SENT  # evidence shown is genuine document text


def test_unrelated_or_poisoned_evidence_still_rejected():
    assert validate_quiz_question(q("The moon is made of cheese and rocks"), PASSAGE) is None
    assert validate_quiz_question(q(GOOD_SENT, ans=2), PASSAGE) is None  # key not supported by evidence
    assert snap_evidence("glucose", PASSAGE) is None  # too short to snap


class FlakyQuiz:
    """First reply paraphrases badly (rejected), second is correct. Records the messages it saw."""
    mode, model = "fixture", "quiz"

    def __init__(self):
        self.calls = []

    async def status(self):
        return {"reachable": True, "model_installed": True, "loaded": True}

    async def stream_chat(self, messages, **k):
        self.calls.append(messages)
        ev = "Leaves are green because of light" if len(self.calls) == 1 else GOOD_SENT
        yield type("C", (), {"kind": "content", "text": json.dumps({"questions": [q(ev)]})})()


def test_quiz_retries_once_with_feedback(make_client):
    llm = FlakyQuiz()
    client, _ = make_client(llm=llm)
    doc = client.post("/api/documents/import", files={"file": ("bio.txt", PASSAGE.encode(), "text/plain")}).json()
    r = client.post(f"/api/documents/{doc['id']}/quiz", json={"n": 1})
    assert r.status_code == 200, r.text
    assert r.json()[0]["evidence"] == GOOD_SENT
    assert len(llm.calls) == 2 and "Copy the evidence sentence exactly" in llm.calls[1][-1]["content"]
