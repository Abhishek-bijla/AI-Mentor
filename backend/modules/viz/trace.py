"""'Show my mistake visually': run the learner's code and the reference solution in MiniPy on the first failing test
and line up both traces step by step, highlighting where the values diverge."""
from __future__ import annotations

from typing import Any

from modules.minipy.interpreter import Interpreter, MiniPyError


def _trace_call(code: str, fn: str, args: list[Any], max_frames: int = 120) -> tuple[list[dict], str, str | None]:
    it = Interpreter(trace=True, max_steps=20_000)
    out = it.run(code)
    start = len(it.trace)
    err = None
    result = ""
    if out.ok:
        try:
            result = repr(it.call_function(fn, list(args)))
        except MiniPyError as e:
            err = str(e)
    else:
        err = str(out.error)
    frames = []
    for t in it.trace[start:][:max_frames]:
        frames.append({"line": t.line, "vars": t.vars, "output": "".join(it.out)[:t.output_len][-200:]})
    return frames, result, err


def build_trace(learner_code: str, reference_code: str | None, fn: str, args: list[Any], expected: Any,
                title: str) -> tuple[dict, list[dict], list[dict]]:
    call = f"{fn}({', '.join(repr(a) for a in args)})"
    left, l_result, l_err = _trace_call(learner_code, fn, args)
    if reference_code:
        right, r_result, _ = _trace_call(reference_code, fn, args)
        right_title = "A correct solution"
    else:
        right, r_result = [], repr(expected)
        right_title = "Expected result (solve it to unlock the full reference trace)"
    n = max(len(left), len(right), 1)
    frames = []
    first_div = None
    for i in range(n):
        lf = left[i] if i < len(left) else None
        rf = right[i] if i < len(right) else None
        common = set(lf["vars"]) & set(rf["vars"]) if lf and rf else set()
        div = bool(lf and rf and any(lf["vars"][k] != rf["vars"][k] for k in common))
        if div and first_div is None:
            first_div = i
        frames.append({"left": lf, "right": rf, "diverged": div})
    scene = {"left_title": "Your code", "right_title": right_title, "left_code": learner_code,
             "right_code": reference_code or "", "call": call}
    steps = [{"frame": 0, "caption": f"Running {call}", "narration": f"Let's run {call} on your code"
              + (" and on a correct solution side by side." if reference_code else ".") + " Watch the variables change."}]
    if first_div is not None:
        steps.append({"frame": first_div, "caption": "Here the values start to differ",
                      "narration": "At this step your variables stop matching the correct solution. Look at which variable "
                                   "changed differently: that's where the bug is."})
    end_msg = (f"Your code {'crashed: ' + l_err if l_err else 'returned ' + l_result}, but the expected result is "
               f"{r_result if reference_code else repr(expected)}.")
    steps.append({"frame": n - 1, "caption": "Result", "narration": end_msg})
    return scene, frames, steps
