"""Per-message reply note (Windows W-4: 'function' → 'फ़ंक्शन' in Auto; English openings in Hinglish)."""
import pytest

from modules.tutor.prompts import language_of, turn_language_note as note


def test_auto_devanagari_keeps_the_learners_english_terms():
    n = note("auto", "मुझे function समझाओ")
    assert "Devanagari" in n and "function" in n and "first sentence must contain 'function'" in n


def test_auto_roman_and_english_need_no_note():
    assert note("auto", "loop kaise kaam karta hai?") is None
    assert note("auto", "What is a list?") is None
    assert note("english", "मुझे function समझाओ") == "(Reply instructions: Reply in English.)"


@pytest.mark.parametrize("messages,expected", [
    (["In Python, == and is do the same thing, so I can use either to compare lists. Correct?"], "english"),  # the model answered this one in Hindi
    (["What is a list?"], "english"), (["Show me how to do it"], "english"), (["loop kaise kaam karta hai?"], "hinglish"), (["recursion ka base case"], "english"),
    (["loop ka ek example"], "hinglish"), (["मुझे function समझाओ"], "hindi"), (["example?", "loop kaise kaam karta hai?"], "hinglish"), (["example?", "What is a loop?"], "english"),
    (["knapsack"], "english"), (["2 + 2"], "auto"),
])
def test_auto_follows_the_learners_own_words(messages, expected):
    assert language_of(messages) == expected


def test_forced_hinglish_starts_in_hinglish_even_for_english_questions():
    n = note("hinglish", "What is a list?")
    assert "Hinglish" in n and "very first sentence" in n and "No Devanagari" in n


def test_forced_hindi_lists_only_real_terms():
    n = note("hindi", "list aur tuple में क्या फर्क है? C++ भी बताओ")
    assert "list, tuple, C++" in n and "aur" not in n.split(":")[2]
    assert "Keep programming terms" in note("hindi", "loop kaise kaam karta hai?")  # Roman-only: no term list


def test_note_reaches_model_but_not_history(make_client):
    seen = []

    class Rec:
        mode, model = "fixture", "rec"

        async def status(self):
            return {"reachable": True, "model_installed": True, "loaded": True}

        async def stream_chat(self, messages, **k):
            seen.append(messages)
            yield type("C", (), {"kind": "content", "text": "function एक नाम वाला कोड का डिब्बा है।"})()
    client, _ = make_client(llm=Rec())
    with client.stream("POST", "/api/chat/stream", json={"message": "मुझे function समझाओ"}) as r:
        body = "".join(r.iter_text())
    assert "event: done" in body
    assert seen[-1][-1]["content"].startswith("मुझे function समझाओ\n\n(Reply instructions:")
    sid = client.get("/api/chat/sessions").json()[0]["id"]
    msgs = client.get(f"/api/chat/sessions/{sid}/messages").json()
    assert msgs[0]["content"] == "मुझे function समझाओ"  # stored exactly as typed
