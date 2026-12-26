import random

import pytest

from modules.tutor.pipeline import CUT_OFF, StepLinks, TooLong, assemble, check_references, classify, content_terms, tokens


@pytest.mark.parametrize("q,kind", [
    ("What is a stack?", "define"), ("Teach me stacks from zero", "teach"), ("Stack, 2 marks", "exam"),
    ("Give a two-mark answer", "exam"), ("Solve this completely", "solution"), ("Why did my code fail?", "debug"),
    ("Why do we look at the previous row in 0/1 knapsack?", "why"), ("Stack kya hai?", "define"),
    ("Dijkstra derive karo in detail", "deep"), ("hi", "chat"), ("Simplify that", "simplify")])
def test_intent(q, kind):
    assert classify(q).kind == kind


def test_language_request_and_follow_up():
    i = classify("Explain in Hinglish", True)
    assert i.language == "hinglish" and i.follow_up and "same example" in i.note
    assert classify("Why that row?", True).follow_up
    assert not classify("Why does quicksort degrade on sorted arrays?", True).follow_up
    assert "previous" in content_terms("Why do we look at the previous row in 0/1 knapsack?")


def test_budget_keeps_policy_question_and_problem_and_drops_oldest_turns():
    hist = [{"role": r, "content": f"turn {i} " + "word " * 150} for i in range(6) for r in ("user", "assistant")]
    p = assemble("POLICY", "QUESTION", hist, 4096, 600, "low", lesson="TABLE", sources=["S1 " * 200, "S2 " * 200], tail="END")
    system = p.messages[0]["content"]
    assert system.startswith("POLICY") and "TABLE" in system and system.endswith("END") and p.sources == 2
    assert p.messages[-1]["content"] == "QUESTION" and p.dropped_turns > 0
    assert p.messages[1]["role"] == "user" and "turn 5" in p.messages[-2]["content"]
    assert p.estimate + p.num_predict <= 4096 and p.num_predict >= 1100
    with pytest.raises(TooLong):
        assemble("POLICY", "x" * 40000, [], 4096, 600, "low")


def test_history_loses_the_apps_own_markers():
    p = assemble("P", "Q", [{"role": "user", "content": "a"}, {"role": "assistant", "content": "half" + CUT_OFF}], 4096, 100, "low")
    assert p.messages[-2]["content"] == "half"
    assert tokens("नमस्ते") > 4


def test_unsupplied_references_go_and_code_stays():
    c = check_references("True [1]. Invented [7], see page 412.\n```py\nx = [9]\n```\nAlso `a[7]` and page 4.", 2, {"4"})
    assert c.used == [1] and c.removed == [7] and c.unknown_pages == [412]
    assert "x = [9]" in c.text and "`a[7]`" in c.text and "[7]," not in c.text


@pytest.mark.parametrize("seed", range(20))
def test_step_markers_survive_any_chunking(seed):
    raw, rng = "See this cell. [[show:D[2,5]]] Nested [[1, 2]] stays.", random.Random(seed)
    links, out, i = StepLinks(["D[1,5]", "D[2,5]"]), "", 0
    while i < len(raw):
        n = rng.randint(1, 6)
        out += links.push(raw[i:i + n])
        i += n
    out += links.flush()
    assert links.step == 1 and "show" not in out and "[[1, 2]]" in out


def test_unknown_marker_is_dropped_without_an_action():
    links = StepLinks(["D[1,1]"])
    assert links.push("A [[show:D[9,9]]] B") + links.flush() == "A  B" and links.step is None
