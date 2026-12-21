"""Deterministic grading + first-pass diagnosis. No LLM involved: scores come only from here."""
from __future__ import annotations

import copy
import math
from dataclasses import dataclass, field
from typing import Any

from modules.minipy.interpreter import Interpreter, MiniPyError, MiniPyLimit, MiniPyUnsupported, run

ERROR_EXPLANATIONS = {
    "SyntaxError": "Python can't read this line. Check for a missing ':' at the end of if/for/def, unmatched "
                   "brackets or quotes, and consistent 4-space indentation.",
    "IndentationError": "The indentation is inconsistent. Lines inside a block must line up with 4 spaces.",
    "NameError": "A name is used before it exists. Check spelling, and make sure the variable is assigned (or the "
                 "parameter is named that way) before this line.",
    "TypeError": "Two values of the wrong kinds were combined, e.g. text + number, or a function was called with "
                 "the wrong number of arguments.",
    "ZeroDivisionError": "Something was divided by zero. Handle the zero / empty case before dividing.",
    "IndexError": "A list or string position doesn't exist. Valid positions are 0 to len - 1.",
    "KeyError": "That key isn't in the dictionary. Use .get(key, default) or check with 'in' first.",
    "ValueError": "A value had the right type but an invalid content, e.g. int('abc').",
    "AttributeError": "That method doesn't exist for this kind of value (or isn't available in MiniPy).",
    "AssertionError": "An assert check failed.",
    "StepLimit": "The program ran too long. There's probably a loop whose condition never becomes False. Check "
                 "that the loop variable changes every round.",
    "TimeLimit": "The program ran too long. Look for a loop that never ends.",
    "RecursionLimit": "The function keeps calling itself without reaching a base case. Each call must move closer "
                      "to the base case.",
    "OutputLimit": "The program printed far too much. Is a print inside a loop that never ends?",
    "IntegerLimit": "A number grew too large. Check the exponent or multiplication in your loop.",
    "SizeLimit": "A string or list grew too large.",
}

# Which skill an error type usually points back to (for prerequisite diagnosis).
ERROR_PREREQ = {"TypeError": "py.basics", "NameError": "py.basics", "IndexError": "py.lists",
                "KeyError": "py.dicts", "RecursionLimit": "py.recursion"}


@dataclass
class Grade:
    correct: bool
    score: float
    tests: list[dict[str, Any]] = field(default_factory=list)
    category: str = "none"
    detail: str = ""
    line: int | None = None
    confirm_question: str | None = None
    error_name: str | None = None
    output: str | None = None
    steps: int | None = None


def _norm_output(s: str) -> list[str]:
    lines = [ln.rstrip() for ln in s.replace("\r\n", "\n").strip("\n").split("\n")]
    while lines and not lines[-1]:
        lines.pop()
    return [ln.strip() for ln in lines]


def expected_output(code: str) -> str:
    out = run(code)
    if not out.ok:
        raise ValueError(f"content error: predict_output code fails in MiniPy: {out.error}")
    return out.output


def values_equal(a: Any, b: Any) -> bool:
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9)
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
        return type(a) is type(b) and len(a) == len(b) and all(values_equal(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(values_equal(a[k], b[k]) for k in a)
    return type(a) is type(b) and a == b


def _call_repr(fn: str, args: tuple) -> str:
    return f"{fn}({', '.join(repr(a) for a in args)})"


def run_code_tests(code: str, function_name: str, tests: list) -> tuple[list[dict], MiniPyError | None, int, str]:
    """Returns (test_results, module_error, total_steps, module_output)."""
    results: list[dict] = []
    total_steps = 0
    base = Interpreter()
    module = base.run(code)
    if not module.ok:
        return results, module.error, module.steps, module.output
    for args, expected in tests:
        it = Interpreter()
        m = it.run(code)  # fresh state per test so mutations can't leak between tests
        name = _call_repr(function_name, tuple(args))
        try:
            actual = it.call_function(function_name, copy.deepcopy(list(args)))
            passed = values_equal(actual, expected)
            results.append({"name": name, "passed": passed, "expected": repr(expected), "actual": repr(actual),
                            "_printed": "".join(it.out)[len(m.output):]})
        except MiniPyError as e:
            results.append({"name": name, "passed": False, "expected": repr(expected), "actual": "",
                            "error": str(e), "_err": e})
        total_steps += it.steps
    return results, None, total_steps, module.output


def grade(ex: dict, answer: str, *, reference_steps: int | None = None) -> Grade:
    kind = ex["kind"]
    if kind == "mcq":
        try:
            idx = int(str(answer).strip())
        except ValueError:
            return Grade(False, 0.0, category="concept", detail="Choose one of the options.")
        ok = idx == ex["answer_index"]
        return Grade(ok, 1.0 if ok else 0.0, tests=[{"name": "choice", "passed": ok,
                                                       "expected": "(hidden until correct)" if not ok else str(idx),
                                                       "actual": str(idx)}],
                     category="none" if ok else "concept",
                     detail="" if ok else "That option isn't right. Re-read the question and use a hint if you're stuck.")
    if kind == "short_answer":
        norm = " ".join(str(answer).strip().lower().split())
        ok = norm in {" ".join(a.lower().split()) for a in ex["accepted"]}
        return Grade(ok, 1.0 if ok else 0.0, tests=[{"name": "answer", "passed": ok, "expected": "(hidden)" if not ok
                                                       else norm, "actual": norm}],
                     category="none" if ok else "concept", detail="" if ok else "Not quite. Try again or take a hint.")
    if kind == "predict_output":
        exp = _norm_output(ex["expected_output"])
        got = _norm_output(str(answer))
        matches = sum(1 for a, b in zip(exp, got) if a == b)
        score = matches / max(len(exp), len(got), 1)
        ok = exp == got
        g = Grade(ok, round(score, 3), tests=[{"name": f"line {i + 1}", "passed": i < len(got) and got[i] == e,
                                               "expected": e if ok else "(hidden)", "actual": got[i] if i < len(got) else ""}
                                              for i, e in enumerate(exp)])
        if not ok:
            g.category = "logic"
            first_bad = next((i for i in range(max(len(exp), len(got)))
                              if i >= len(exp) or i >= len(got) or exp[i] != got[i]), 0)
            g.line = None
            g.detail = (f"{matches} of {len(exp)} output lines match. The first difference is on output line "
                        f"{first_bad + 1}. Trace the program step by step and track each variable's value.")
            if len(got) != len(exp):
                g.confirm_question = (f"The program prints {len(exp)} line(s) but you wrote {len(got)}. "
                                      "Did you count every loop round (including where range stops)?")
        return g
    if kind == "code":
        return _grade_code(ex, answer, reference_steps)
    raise ValueError(f"unknown exercise kind {kind}")


def _grade_code(ex: dict, code: str, reference_steps: int | None) -> Grade:
    results, module_err, steps, module_out = run_code_tests(code, ex["function_name"], ex["tests"])
    if module_err is not None:
        cat = "unsupported" if isinstance(module_err, MiniPyUnsupported) else (
            "syntax" if module_err.name == "SyntaxError" else "runtime")
        return Grade(False, 0.0, category=cat, line=module_err.line, error_name=module_err.name,
                     detail=f"{module_err}. {ERROR_EXPLANATIONS.get(module_err.name, '')}".strip(),
                     output=module_out, steps=steps)
    if not results and ex["tests"]:
        return Grade(False, 0.0, category="concept", detail="No tests could run.")
    clean = [{k: v for k, v in r.items() if not k.startswith("_")} for r in results]
    passed = sum(r["passed"] for r in results)
    score = passed / len(results)
    ok = passed == len(results)
    g = Grade(ok, round(score, 3), tests=clean, output=module_out, steps=steps)
    if ok:
        if reference_steps and steps > 5 * reference_steps + 200:
            g.category = "inefficiency"
            g.detail = (f"Correct! It took {steps} steps vs about {reference_steps} for a typical solution. "
                        "Can you avoid repeated work (for example, extra loops or recomputing the same value)?")
        return g
    first_fail = next(r for r in results if not r["passed"])
    err: MiniPyError | None = first_fail.get("_err")
    if err is not None and err.name.startswith("NameError") and f"function '{ex['function_name']}'" in err.message:
        g.category, g.detail = "concept", f"Define a function named `{ex['function_name']}` (check the spelling)."
        return g
    if err is not None:
        g.category = "unsupported" if isinstance(err, MiniPyUnsupported) else "runtime"
        g.error_name = err.name
        g.line = err.line
        g.detail = f"{first_fail['name']} raised {err}. {ERROR_EXPLANATIONS.get(err.name, '')}".strip()
        if isinstance(err, MiniPyLimit) and err.name in ("StepLimit", "TimeLimit"):
            g.category = "logic"
        return g
    # wrong value
    actual, expected = first_fail["actual"], first_fail["expected"]
    if actual == "None" and expected != "None":
        printed = first_fail.get("_printed", "")
        g.category = "concept"
        g.detail = (f"{first_fail['name']} returned None. "
                    + ("Your function prints the answer but doesn't `return` it. " if printed.strip() else
                       "Every path through the function needs a `return` with the answer. ")
                    + "Printing shows a value; returning hands it back.")
        return g
    g.category = "logic"
    g.detail = f"{first_fail['name']} should give {expected} but gave {actual}. {passed}/{len(results)} tests pass."
    try:
        float(actual), float(expected)
        g.confirm_question = ("Work through the smallest failing input by hand. Does your loop run exactly the right "
                              "number of times (remember range's end is excluded)?")
    except ValueError:
        if actual.startswith("[") and expected.startswith("[") and abs(actual.count(",") - expected.count(",")) == 1:
            g.confirm_question = "Your list has one item too many or too few. Is a boundary off by one?"
    return g
