from modules.game.engine import level_for
from modules.tutor.content import validated_track
from modules.tutor.grading import grade

EX = {"id": "t", "kind": "code", "function_name": "sum_to", "tests": [[[3], 6], [[0], 0]],
      "title": "t", "prompt": "", "hints": []}


def test_all_content_validates():
    track = validated_track()
    assert len(track) >= 9
    assert sum(len(s["exercises"]) for s in track) >= 60


def test_correct_code():
    g = grade(EX, "def sum_to(n):\n    return n * (n + 1) // 2")
    assert g.correct and g.score == 1 and g.category == "none"


def test_syntax_diagnosis():
    g = grade(EX, "def sum_to(n)\n    return n")
    assert not g.correct and g.category == "syntax" and g.line == 1


def test_print_instead_of_return_is_concept():
    g = grade(EX, "def sum_to(n):\n    print(n * (n + 1) // 2)")
    assert g.category == "concept" and "return" in g.detail


def test_logic_off_by_one_asks_confirm_question():
    g = grade(EX, "def sum_to(n):\n    t = 0\n    for i in range(n):\n        t += i\n    return t")
    assert g.category == "logic" and g.confirm_question and 0 < g.score < 1


def test_infinite_loop_is_logic():
    g = grade(EX, "def sum_to(n):\n    while True:\n        pass")
    assert g.category == "logic" and "loop" in g.detail.lower()


def test_wrong_name():
    g = grade(EX, "def total(n):\n    return n")
    assert g.category == "concept" and "sum_to" in g.detail


def test_inefficiency_flag():
    g = grade(EX, "def sum_to(n):\n    t = 0\n    for i in range(n + 1):\n        for j in range(200):\n            pass\n"
                  "        t += i\n    return t", reference_steps=20)
    assert g.correct and g.category == "inefficiency"


def test_predict_output_normalisation():
    ex = {"kind": "predict_output", "expected_output": "1\n2\n"}
    assert grade(ex, "1\r\n2  \n\n").correct
    g = grade(ex, "1\n3")
    assert not g.correct and g.score == 0.5


def test_mcq_and_short_answer():
    assert grade({"kind": "mcq", "answer_index": 2}, "2").correct
    assert not grade({"kind": "mcq", "answer_index": 2}, "x").correct
    assert grade({"kind": "short_answer", "accepted": ["line 3", "3"]}, "  Line   3 ").correct


def test_level_formula():
    assert level_for(0) == (1, 0, 100)
    assert level_for(99)[0] == 1
    assert level_for(100) == (2, 100, 300)
    assert level_for(300) == (3, 300, 600)
    assert level_for(599)[0] == 3
