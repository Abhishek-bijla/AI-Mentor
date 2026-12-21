from modules.minipy.interpreter import Interpreter, run


def test_basic_program():
    r = run("total = 0\nfor i in range(1, 4):\n    total += i\nprint(total)")
    assert r.ok and r.output == "6\n"


def test_functions_recursion_and_call():
    it = Interpreter()
    assert it.run("def f(n):\n    return 1 if n < 2 else n * f(n - 1)").ok
    assert it.call_function("f", [6]) == 720


def test_trace_records_variables():
    r = run("x = 1\nx = x + 2\nprint(x)", trace=True)
    assert [t.line for t in r.trace] == [1, 2, 3]
    assert r.trace[2].vars["x"] == "3"


def test_infinite_loop_is_stopped():
    r = run("while True:\n    pass")
    assert not r.ok and r.error.name == "StepLimit"


def test_huge_numbers_and_sequences_blocked():
    assert run("x = 9 ** 9 ** 9").error.name == "IntegerLimit"
    assert run("s = 'a' * 10 ** 8").error.name == "SizeLimit"
    assert run("x = list(range(10 ** 9))").error.name == "SizeLimit"


def test_output_cap():
    assert run("while True:\n    print('spam' * 100)").error.name in ("OutputLimit", "StepLimit")


def test_recursion_cap():
    assert run("def g(n):\n    return g(n + 1)\ng(0)").error.name == "RecursionLimit"


def test_escape_attempts_are_unsupported():
    for src in ["import os", "__import__('os')", "().__class__", "open('x')", "eval('1')", "exec('1')",
                "x = [].__class__.__bases__", "class A:\n    pass", "getattr(1, 'real')", "lambda: 1",
                "f = print\nf.__self__", "'a'.__class__", "globals()"]:
        r = run(src)
        assert not r.ok, src
        assert r.error.name in ("Unsupported", "NameError", "AttributeError"), (src, r.error)


def test_only_whitelisted_methods():
    assert run("'abc'.upper()").ok
    r = run("'abc'.encode()")
    assert not r.ok and r.error.name == "AttributeError"


def test_runtime_error_has_line():
    r = run("a = [1, 2]\nprint(a[5])")
    assert r.error.name == "IndexError" and r.error.line == 2


def test_syntax_error():
    r = run("if x\n    pass")
    assert r.error.name == "SyntaxError" and r.error.line == 1


def test_fstrings_comprehensions_dicts():
    r = run("d = {'a': 1}\nd['b'] = 2\nprint(f\"{len(d)} {d.get('z', 0)}\", [k for k in d])")
    assert r.output == "2 0 ['a', 'b']\n"
