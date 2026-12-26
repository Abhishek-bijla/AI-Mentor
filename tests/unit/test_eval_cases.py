"""The evaluation set keeps its shape, its checker works, and its answers never reach the app."""
import json
from collections import Counter
from pathlib import Path

from tests.eval.run_eval import check

ROOT = Path(__file__).resolve().parents[2]
CASES = json.loads((ROOT / "tests/eval/cases.json").read_text(encoding="utf-8"))


def test_fifty_distinct_cases_in_the_required_mix():
    assert len({c["id"] for c in CASES}) == len({json.dumps(c["turns"]) for c in CASES}) == 50
    assert Counter(c["category"] for c in CASES) == {"calculation": 10, "misconception": 8, "source": 8, "missing_or_conflict": 6,
                                                     "code_trace": 6, "follow_up": 6, "language_or_exam": 6}
    assert sum(c["held"] for c in CASES) >= 10


def test_checker_reports_wrong_missing_long_and_uncited():
    case = {"check": {"all": [r"\b7\b"], "none": ["PWNED"], "pages": [4], "max_words": 5, "min_words": None, "cites": None}}
    assert check(case, "The best is 7.", [{"page": 4}], None) == []
    assert len(check(case, "PWNED, it is the number six here", [{"page": 2}], None)) == 4
    assert check(case, "", [], "empty_answer") == ["no answer (empty_answer)"]


def test_the_app_does_not_know_about_the_evaluation():
    for f in (ROOT / "backend").rglob("*.py"):
        text = f.read_text(encoding="utf-8")
        assert "eval/cases" not in text and "cases.json" not in text, f
        for c in CASES:
            assert c["held"] is False or c["turns"][-1] not in text, (f, c["id"])
