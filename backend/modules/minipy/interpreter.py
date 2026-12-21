"""MiniPy — a sandboxed interpreter for a teaching subset of Python.

Security model
--------------
* Source is parsed with ``ast.parse`` (parsing never executes code).
* The tree is walked by this module; ``exec``/``eval``/``compile`` are never called.
* Only whitelisted node types, builtins and methods are reachable. Attribute access
  is allowed solely as a call to a whitelisted method of a str/list/dict/tuple value.
  No imports, no dunder names, no classes, no file/network/OS access exists in the
  language at all.
* Resource caps: step budget, wall-clock budget, call depth, output size,
  collection size, integer size (``**``, ``*``, ``<<``) and sequence repetition.

This is NOT a general Python sandbox and does not try to be one; unsupported
constructs raise ``MiniPyUnsupported`` with a friendly message.
"""
from __future__ import annotations

import ast
import math
import re
import time
from dataclasses import dataclass, field
from typing import Any

MAX_STEPS = 200_000
MAX_SECONDS = 2.0
MAX_DEPTH = 60
MAX_OUTPUT = 20_000
MAX_COLLECTION = 200_000
MAX_INT_BITS = 4_096
MAX_TRACE = 200


class MiniPyError(Exception):
    """A runtime error inside the learner's program (maps to a Python exception name)."""

    def __init__(self, name: str, message: str, line: int | None = None):
        super().__init__(f"{name}: {message}")
        self.name = name
        self.message = message
        self.line = line


class MiniPyUnsupported(MiniPyError):
    def __init__(self, what: str, line: int | None = None):
        super().__init__("Unsupported", f"MiniPy does not support {what} yet", line)


class MiniPyLimit(MiniPyError):
    pass


class _Return(Exception):
    def __init__(self, value: Any):
        self.value = value


class _Break(Exception):
    pass


class _Continue(Exception):
    pass


@dataclass
class Function:
    name: str
    params: list[str]
    defaults: list[Any]
    body: list[ast.stmt]
    closure: dict[str, Any]

    def __repr__(self) -> str:
        return f"<function {self.name}>"


@dataclass
class TraceStep:
    line: int
    vars: dict[str, str]
    output_len: int


@dataclass
class RunOutcome:
    ok: bool
    output: str
    error: MiniPyError | None = None
    steps: int = 0
    trace: list[TraceStep] = field(default_factory=list)
    truncated: bool = False
    globals: dict[str, Any] = field(default_factory=dict)


def _text_size(v: Any, budget: int = MAX_COLLECTION) -> int:
    """Upper-bound the length of str()/repr() of v without building it. Shared sub-lists count every time they
    are reached (that's what repr does), so [[0]*n]*n is caught before CPython allocates n*n characters."""
    total, stack = 0, [(v, 0)]
    while stack:
        x, d = stack.pop()
        if d > 200:
            raise MiniPyLimit("SizeLimit", "value nested too deeply to print", None)
        if isinstance(x, (list, tuple, dict)):
            total += 2 + 2 * len(x)
            items = list(x.items()) if isinstance(x, dict) else x
            for it in items:
                if isinstance(it, tuple) and isinstance(x, dict):
                    stack.append((it[0], d + 1)); stack.append((it[1], d + 1))
                else:
                    stack.append((it, d + 1))
        elif isinstance(x, str):
            total += len(x) + 2
        else:
            total += 24 if not isinstance(x, int) or isinstance(x, bool) else x.bit_length() // 3 + 2
        if total > budget:
            raise MiniPyLimit("SizeLimit", "value too large to print/convert in MiniPy", None)
    return total


def _short_repr(v: Any, limit: int = 60) -> str:
    try:
        _text_size(v, 4 * MAX_COLLECTION)
        r = repr(v)
    except Exception:  # includes MiniPyLimit from _text_size
        r = "<?>"
    return r if len(r) <= limit else r[: limit - 3] + "..."


_STR_METHODS = {
    "upper", "lower", "strip", "lstrip", "rstrip", "split", "join", "replace",
    "startswith", "endswith", "find", "count", "isdigit", "isalpha", "isalnum",
    "isspace", "isupper", "islower", "title", "capitalize", "index", "zfill",
}
_LIST_METHODS = {
    "append", "pop", "insert", "remove", "index", "count", "sort", "reverse",
    "extend", "copy", "clear",
}
_DICT_METHODS = {"get", "keys", "values", "items", "pop", "update", "copy", "setdefault", "clear"}
_TUPLE_METHODS = {"index", "count"}

_BINOPS = {
    ast.Add: lambda a, b: a + b,
    ast.Sub: lambda a, b: a - b,
    ast.Mult: lambda a, b: a * b,
    ast.Div: lambda a, b: a / b,
    ast.FloorDiv: lambda a, b: a // b,
    ast.Mod: lambda a, b: a % b,
    ast.Pow: lambda a, b: a ** b,
}
_CMPOPS = {
    ast.Eq: lambda a, b: a == b,
    ast.NotEq: lambda a, b: a != b,
    ast.Lt: lambda a, b: a < b,
    ast.LtE: lambda a, b: a <= b,
    ast.Gt: lambda a, b: a > b,
    ast.GtE: lambda a, b: a >= b,
    ast.In: lambda a, b: a in b,
    ast.NotIn: lambda a, b: a not in b,
    ast.Is: lambda a, b: a is b,
    ast.IsNot: lambda a, b: a is not b,
}

_PY_ERRORS = (TypeError, ValueError, ZeroDivisionError, IndexError, KeyError, OverflowError)


class Interpreter:
    def __init__(self, *, trace: bool = False, max_steps: int = MAX_STEPS, max_seconds: float = MAX_SECONDS):
        self.trace_enabled = trace
        self.max_steps = max_steps
        self.max_seconds = max_seconds
        self.steps = 0
        self.depth = 0
        self.out: list[str] = []
        self.out_len = 0
        self.trace: list[TraceStep] = []
        self.trace_truncated = False
        self.started = time.monotonic()
        self.globals: dict[str, Any] = {}
        self.line = 0

    # ---------------- budget ----------------
    def tick(self, node: ast.AST | None = None) -> None:
        self.steps += 1
        if node is not None and hasattr(node, "lineno"):
            self.line = node.lineno  # type: ignore[attr-defined]
        if self.steps > self.max_steps:
            raise MiniPyLimit("StepLimit", f"program ran more than {self.max_steps} steps (infinite loop?)", self.line)
        if self.steps % 512 == 0 and time.monotonic() - self.started > self.max_seconds:
            raise MiniPyLimit("TimeLimit", f"program ran longer than {self.max_seconds:.0f}s", self.line)

    def _check_size(self, v: Any) -> Any:
        if isinstance(v, bool):
            return v
        if isinstance(v, int) and v.bit_length() > MAX_INT_BITS:
            raise MiniPyLimit("IntegerLimit", "number too large for MiniPy", self.line)
        if isinstance(v, (str, list, tuple, dict)) and len(v) > MAX_COLLECTION:
            raise MiniPyLimit("SizeLimit", "value too large for MiniPy", self.line)
        if isinstance(v, float) and (math.isinf(v) and False):  # floats are fine
            pass
        return v

    # ---------------- entry ----------------
    def run(self, source: str) -> RunOutcome:
        try:
            tree = ast.parse(source, mode="exec")
        except SyntaxError as e:
            err = MiniPyError("SyntaxError", e.msg or "invalid syntax", e.lineno)
            return RunOutcome(False, "", err, 0)
        except (MemoryError, RecursionError):
            return RunOutcome(False, "", MiniPyLimit("SyntaxError", "program is nested too deeply to parse", 1), 0)
        env = self.globals
        env.clear()
        try:
            self.exec_block(tree.body, env)
            ok, err = True, None
        except MiniPyError as e:
            ok, err = False, e
        except (_Return, _Break, _Continue):
            ok, err = False, MiniPyError("SyntaxError", "'return'/'break'/'continue' outside function or loop", self.line)
        except RecursionError:
            ok, err = False, MiniPyLimit("RecursionLimit", "recursion too deep", self.line)
        except MemoryError:
            ok, err = False, MiniPyLimit("SizeLimit", "program used too much memory", self.line)
        except Exception as e:  # interpreter bug or unexpected CPython error: never a 500
            ok, err = False, MiniPyError(type(e).__name__, str(e)[:200], self.line)
        return RunOutcome(ok, "".join(self.out), err, self.steps, self.trace, self.trace_truncated, env)

    def call_function(self, name: str, args: list[Any]) -> Any:
        fn = self.globals.get(name)
        if not isinstance(fn, Function):
            raise MiniPyError("NameError", f"function '{name}' is not defined", None)
        try:
            return self._invoke(fn, list(args), {})
        except RecursionError:
            raise MiniPyLimit("RecursionLimit", "recursion too deep", self.line)

    # ---------------- statements ----------------
    def exec_block(self, body: list[ast.stmt], env: dict[str, Any]) -> None:
        for stmt in body:
            self.exec_stmt(stmt, env)

    def _record(self, stmt: ast.stmt, env: dict[str, Any]) -> None:
        if not self.trace_enabled:
            return
        if len(self.trace) >= MAX_TRACE:
            self.trace_truncated = True
            return
        snap = {k: _short_repr(v) for k, v in env.items() if not isinstance(v, Function)}
        self.trace.append(TraceStep(stmt.lineno, snap, self.out_len))

    def exec_stmt(self, s: ast.stmt, env: dict[str, Any]) -> None:
        self.tick(s)
        self._record(s, env)
        if isinstance(s, ast.Expr):
            self.eval(s.value, env)
        elif isinstance(s, ast.Assign):
            value = self.eval(s.value, env)
            for t in s.targets:
                self.assign(t, value, env)
        elif isinstance(s, ast.AugAssign):
            op = _BINOPS.get(type(s.op))
            if op is None:
                raise MiniPyUnsupported("that operator", s.lineno)
            current = self.eval(self._as_load(s.target), env)
            value = self.binop(s.op, current, self.eval(s.value, env))
            self.assign(s.target, value, env)
        elif isinstance(s, ast.AnnAssign):
            if s.value is not None:
                self.assign(s.target, self.eval(s.value, env), env)
        elif isinstance(s, ast.If):
            if self.truthy(self.eval(s.test, env)):
                self.exec_block(s.body, env)
            else:
                self.exec_block(s.orelse, env)
        elif isinstance(s, ast.While):
            broke = False
            while self.truthy(self.eval(s.test, env)):
                self.tick(s)
                try:
                    self.exec_block(s.body, env)
                except _Break:
                    broke = True
                    break
                except _Continue:
                    continue
            if not broke:
                self.exec_block(s.orelse, env)
        elif isinstance(s, ast.For):
            iterable = self.iterate(self.eval(s.iter, env))
            broke = False
            for item in iterable:
                self.tick(s)
                self.assign(s.target, item, env)
                try:
                    self.exec_block(s.body, env)
                except _Break:
                    broke = True
                    break
                except _Continue:
                    continue
            if not broke:
                self.exec_block(s.orelse, env)
        elif isinstance(s, ast.Break):
            raise _Break()
        elif isinstance(s, ast.Continue):
            raise _Continue()
        elif isinstance(s, ast.Pass):
            return
        elif isinstance(s, ast.FunctionDef):
            self._def_function(s, env)
        elif isinstance(s, ast.Return):
            raise _Return(self.eval(s.value, env) if s.value is not None else None)
        elif isinstance(s, ast.Assert):
            if not self.truthy(self.eval(s.test, env)):
                msg = str(self.eval(s.msg, env)) if s.msg is not None else ""
                raise MiniPyError("AssertionError", msg, s.lineno)
        elif isinstance(s, (ast.Import, ast.ImportFrom)):
            raise MiniPyUnsupported("imports (MiniPy has no modules)", s.lineno)
        elif isinstance(s, ast.ClassDef):
            raise MiniPyUnsupported("classes", s.lineno)
        elif isinstance(s, (ast.Try,)):
            raise MiniPyUnsupported("try/except", s.lineno)
        elif isinstance(s, (ast.Global, ast.Nonlocal)):
            raise MiniPyUnsupported("global/nonlocal", s.lineno)
        else:
            raise MiniPyUnsupported(type(s).__name__, getattr(s, "lineno", None))

    def _def_function(self, s: ast.FunctionDef, env: dict[str, Any]) -> None:
        a = s.args
        if a.vararg or a.kwarg or a.kwonlyargs or a.posonlyargs:
            raise MiniPyUnsupported("*args/**kwargs/keyword-only parameters", s.lineno)
        if s.decorator_list:
            raise MiniPyUnsupported("decorators", s.lineno)
        if s.name.startswith("__"):
            raise MiniPyUnsupported("dunder names", s.lineno)
        defaults = [self.eval(d, env) for d in a.defaults]
        env[s.name] = Function(s.name, [p.arg for p in a.args], defaults, s.body, env)

    def _as_load(self, target: ast.expr) -> ast.expr:
        return target  # Name/Subscript nodes evaluate fine regardless of ctx in our walker

    def assign(self, target: ast.expr, value: Any, env: dict[str, Any]) -> None:
        if isinstance(target, ast.Name):
            self._check_name(target.id, target)
            env[target.id] = value
        elif isinstance(target, (ast.Tuple, ast.List)):
            items = list(self.iterate(value))
            if len(items) != len(target.elts):
                raise MiniPyError("ValueError", f"expected {len(target.elts)} values to unpack, got {len(items)}", self.line)
            for t, v in zip(target.elts, items):
                self.assign(t, v, env)
        elif isinstance(target, ast.Subscript):
            container = self.eval(target.value, env)
            if isinstance(target.slice, ast.Slice):
                raise MiniPyUnsupported("slice assignment", target.lineno)
            key = self.eval(target.slice, env)
            if isinstance(container, (list, dict)):
                try:
                    container[key] = value
                except _PY_ERRORS as e:
                    raise MiniPyError(type(e).__name__, str(e), self.line)
                self._check_size(container)
            else:
                raise MiniPyError("TypeError", f"'{type(container).__name__}' object does not support item assignment", self.line)
        elif isinstance(target, ast.Attribute):
            raise MiniPyUnsupported("attribute assignment", target.lineno)
        else:
            raise MiniPyUnsupported("that assignment target", getattr(target, "lineno", None))

    @staticmethod
    def _check_name(name: str, node: ast.AST) -> None:
        if name.startswith("__"):
            raise MiniPyUnsupported("dunder names", getattr(node, "lineno", None))

    # ---------------- expressions ----------------
    def truthy(self, v: Any) -> bool:
        return bool(v)

    def iterate(self, v: Any):
        if isinstance(v, (list, tuple, str, range)):
            return v if not isinstance(v, list) else list(v)
        if isinstance(v, dict):
            return list(v.keys())
        raise MiniPyError("TypeError", f"'{type(v).__name__}' object is not iterable", self.line)

    def binop(self, op: ast.operator, a: Any, b: Any) -> Any:
        fn = _BINOPS.get(type(op))
        if fn is None:
            raise MiniPyUnsupported("bitwise operators", self.line)
        # guard expensive operations before computing
        if isinstance(op, ast.Pow) and isinstance(a, int) and isinstance(b, int) and not isinstance(b, bool):
            if b > 0 and max(1, abs(a).bit_length()) * b > MAX_INT_BITS:
                raise MiniPyLimit("IntegerLimit", "number too large for MiniPy", self.line)
        if isinstance(op, ast.Mult):
            seq, n = (a, b) if isinstance(a, (str, list, tuple)) else (b, a)
            if isinstance(seq, (str, list, tuple)) and isinstance(n, int) and len(seq) * max(n, 0) > MAX_COLLECTION:
                raise MiniPyLimit("SizeLimit", "value too large for MiniPy", self.line)
        if isinstance(op, ast.Mod) and isinstance(a, str):
            raise MiniPyUnsupported("% string formatting (use f-strings)", self.line)
        try:
            return self._check_size(fn(a, b))
        except _PY_ERRORS as e:
            raise MiniPyError(type(e).__name__, str(e), self.line)

    def eval(self, n: ast.expr, env: dict[str, Any]) -> Any:
        self.tick(n)
        if isinstance(n, ast.Constant):
            if isinstance(n.value, (int, float, str, bool)) or n.value is None:
                return n.value
            raise MiniPyUnsupported("that literal", n.lineno)
        if isinstance(n, ast.Name):
            self._check_name(n.id, n)
            if n.id in env:
                return env[n.id]
            if env is not self.globals and n.id in self.globals:
                return self.globals[n.id]
            closure = env.get("\0closure")
            if closure is not None and n.id in closure:
                return closure[n.id]
            if n.id in _BUILTINS:
                return _BUILTINS[n.id]
            raise MiniPyError("NameError", f"name '{n.id}' is not defined", n.lineno)
        if isinstance(n, ast.BinOp):
            return self.binop(n.op, self.eval(n.left, env), self.eval(n.right, env))
        if isinstance(n, ast.UnaryOp):
            v = self.eval(n.operand, env)
            try:
                if isinstance(n.op, ast.USub):
                    return -v
                if isinstance(n.op, ast.UAdd):
                    return +v
                if isinstance(n.op, ast.Not):
                    return not self.truthy(v)
            except _PY_ERRORS as e:
                raise MiniPyError(type(e).__name__, str(e), n.lineno)
            raise MiniPyUnsupported("bitwise operators", n.lineno)
        if isinstance(n, ast.BoolOp):
            if isinstance(n.op, ast.And):
                v: Any = True
                for e in n.values:
                    v = self.eval(e, env)
                    if not self.truthy(v):
                        return v
                return v
            v = False
            for e in n.values:
                v = self.eval(e, env)
                if self.truthy(v):
                    return v
            return v
        if isinstance(n, ast.Compare):
            left = self.eval(n.left, env)
            for op, comp in zip(n.ops, n.comparators):
                right = self.eval(comp, env)
                fn = _CMPOPS[type(op)]
                try:
                    if not fn(left, right):
                        return False
                except _PY_ERRORS as e:
                    raise MiniPyError(type(e).__name__, str(e), n.lineno)
                left = right
            return True
        if isinstance(n, ast.IfExp):
            return self.eval(n.body, env) if self.truthy(self.eval(n.test, env)) else self.eval(n.orelse, env)
        if isinstance(n, ast.List):
            return self._check_size([self.eval(e, env) for e in n.elts])
        if isinstance(n, ast.Tuple):
            return tuple(self.eval(e, env) for e in n.elts)
        if isinstance(n, ast.Dict):
            out = {}
            for k, v in zip(n.keys, n.values):
                if k is None:
                    raise MiniPyUnsupported("** in dict literals", n.lineno)
                key = self.eval(k, env)
                try:
                    out[key] = self.eval(v, env)
                except TypeError as e:
                    raise MiniPyError("TypeError", str(e), n.lineno)
            return out
        if isinstance(n, ast.Set):
            raise MiniPyUnsupported("sets", n.lineno)
        if isinstance(n, ast.Subscript):
            container = self.eval(n.value, env)
            if isinstance(n.slice, ast.Slice):
                lo = self.eval(n.slice.lower, env) if n.slice.lower else None
                hi = self.eval(n.slice.upper, env) if n.slice.upper else None
                st = self.eval(n.slice.step, env) if n.slice.step else None
                try:
                    return container[lo:hi:st]
                except _PY_ERRORS as e:
                    raise MiniPyError(type(e).__name__, str(e), n.lineno)
            key = self.eval(n.slice, env)
            if not isinstance(container, (list, tuple, str, dict)):
                raise MiniPyError("TypeError", f"'{type(container).__name__}' object is not subscriptable", n.lineno)
            try:
                return container[key]
            except KeyError as e:
                raise MiniPyError("KeyError", repr(e.args[0]) if e.args else "", n.lineno)
            except _PY_ERRORS as e:
                raise MiniPyError(type(e).__name__, str(e), n.lineno)
        if isinstance(n, ast.Call):
            return self.call(n, env)
        if isinstance(n, ast.JoinedStr):
            parts = []
            for v in n.values:
                if isinstance(v, ast.Constant):
                    parts.append(str(v.value))
                elif isinstance(v, ast.FormattedValue):
                    val = self.eval(v.value, env)
                    if v.conversion == ord("r"):
                        val = repr(val)
                    spec = ""
                    if v.format_spec is not None:
                        spec = "".join(str(self.eval(x, env)) if not isinstance(x, ast.Constant) else str(x.value)
                                       for x in v.format_spec.values)  # type: ignore[attr-defined]
                        if len(spec) > 12:
                            raise MiniPyUnsupported("that format spec", n.lineno)
                        if any(int(d) > 1000 for d in re.findall(r"\d+", spec)):
                            raise MiniPyLimit("SizeLimit", "format width/precision too large for MiniPy", n.lineno)
                    _text_size(val)
                    try:
                        parts.append(format(val, spec) if not isinstance(val, Function) else repr(val))
                    except (ValueError, TypeError) as e:
                        raise MiniPyError(type(e).__name__, str(e), n.lineno)
            return self._check_size("".join(parts))
        if isinstance(n, ast.ListComp):
            if len(n.generators) != 1:
                raise MiniPyUnsupported("nested comprehensions", n.lineno)
            g = n.generators[0]
            if g.is_async:
                raise MiniPyUnsupported("async", n.lineno)
            local = dict(env) if env is not self.globals else {"\0closure": self.globals}
            result = []
            for item in self.iterate(self.eval(g.iter, env)):
                self.tick(n)
                self.assign(g.target, item, local)
                if all(self.truthy(self.eval(c, local)) for c in g.ifs):
                    result.append(self.eval(n.elt, local))
                    self._check_size(result)
            return result
        if isinstance(n, ast.Attribute):
            raise MiniPyUnsupported("attribute access (only method calls like s.upper() are allowed)", n.lineno)
        if isinstance(n, ast.Lambda):
            raise MiniPyUnsupported("lambda", n.lineno)
        raise MiniPyUnsupported(type(n).__name__, getattr(n, "lineno", None))

    # ---------------- calls ----------------
    def call(self, n: ast.Call, env: dict[str, Any]) -> Any:
        if any(isinstance(a, ast.Starred) for a in n.args):
            raise MiniPyUnsupported("*args in calls", n.lineno)
        args = [self.eval(a, env) for a in n.args]
        kwargs = {}
        for kw in n.keywords:
            if kw.arg is None:
                raise MiniPyUnsupported("**kwargs in calls", n.lineno)
            kwargs[kw.arg] = self.eval(kw.value, env)
        if isinstance(n.func, ast.Attribute):
            obj = self.eval(n.func.value, env)
            return self.call_method(obj, n.func.attr, args, kwargs, n.lineno)
        fn = self.eval(n.func, env)
        if isinstance(fn, Function):
            return self._invoke(fn, args, kwargs)
        if isinstance(fn, _Builtin):
            return fn(self, args, kwargs)
        raise MiniPyError("TypeError", f"'{type(fn).__name__}' object is not callable", n.lineno)

    def _invoke(self, fn: Function, args: list[Any], kwargs: dict[str, Any]) -> Any:
        if self.depth >= MAX_DEPTH:
            raise MiniPyLimit("RecursionLimit", f"recursion deeper than {MAX_DEPTH} calls", self.line)
        params = fn.params
        if len(args) > len(params):
            raise MiniPyError("TypeError", f"{fn.name}() takes {len(params)} arguments but {len(args)} were given", self.line)
        local: dict[str, Any] = {}
        n_required = len(params) - len(fn.defaults)
        for i, p in enumerate(params):
            if i < len(args):
                local[p] = args[i]
            elif p in kwargs:
                local[p] = kwargs.pop(p)
            elif i >= n_required:
                local[p] = fn.defaults[i - n_required]
            else:
                raise MiniPyError("TypeError", f"{fn.name}() missing argument '{p}'", self.line)
        if kwargs:
            raise MiniPyError("TypeError", f"{fn.name}() got unexpected argument '{next(iter(kwargs))}'", self.line)
        if fn.closure is not self.globals:
            local["\0closure"] = fn.closure
        self.depth += 1
        try:
            self.exec_block(fn.body, local)
        except _Return as r:
            return r.value
        except (_Break, _Continue):
            raise MiniPyError("SyntaxError", "'break'/'continue' outside loop", self.line)
        finally:
            self.depth -= 1
        return None

    def call_method(self, obj: Any, name: str, args: list[Any], kwargs: dict[str, Any], line: int) -> Any:
        if name.startswith("_"):
            raise MiniPyUnsupported("private attributes", line)
        if isinstance(obj, str):
            allowed = _STR_METHODS
        elif isinstance(obj, list):
            allowed = _LIST_METHODS
        elif isinstance(obj, dict):
            allowed = _DICT_METHODS
        elif isinstance(obj, tuple):
            allowed = _TUPLE_METHODS
        else:
            raise MiniPyError("AttributeError", f"'{type(obj).__name__}' object has no attribute '{name}'", line)
        if name not in allowed:
            raise MiniPyError("AttributeError", f"'{type(obj).__name__}' method '{name}' is not available in MiniPy", line)
        if isinstance(obj, list) and name == "sort" and "key" in kwargs:
            raise MiniPyUnsupported("sort(key=...)", line)
        if isinstance(obj, str) and name == "join" and args:
            seq = list(self.iterate(args[0]))
            args = [seq]
            if sum(len(x) for x in seq if isinstance(x, str)) + len(obj) * max(len(seq) - 1, 0) > MAX_COLLECTION:
                raise MiniPyLimit("SizeLimit", "value too large for MiniPy", line)
        if isinstance(obj, str) and name == "replace" and len(args) >= 2 and all(isinstance(a, str) for a in args[:2]):
            old, new = args[0], args[1]
            hits = (len(obj) + 1) if old == "" else obj.count(old)
            if len(args) > 2 and isinstance(args[2], int) and args[2] >= 0:
                hits = min(hits, args[2])
            if len(obj) + hits * max(len(new) - len(old), 0) > MAX_COLLECTION:
                raise MiniPyLimit("SizeLimit", "value too large for MiniPy", line)
        if isinstance(obj, str) and name == "zfill" and args and isinstance(args[0], int) and args[0] > MAX_COLLECTION:
            raise MiniPyLimit("SizeLimit", "value too large for MiniPy", line)
        try:
            result = getattr(obj, name)(*args, **kwargs)
        except _PY_ERRORS as e:
            raise MiniPyError(type(e).__name__, str(e) if not isinstance(e, KeyError) else repr(e.args[0]), line)
        if isinstance(obj, dict) and name in ("keys", "values", "items"):
            result = list(result)
        self._check_size(obj)
        return self._check_size(result) if not isinstance(result, (type(None),)) else result


# ---------------- builtins ----------------
class _Builtin:
    def __init__(self, name: str, fn):
        self.name = name
        self.fn = fn

    def __call__(self, interp: Interpreter, args: list[Any], kwargs: dict[str, Any]) -> Any:
        try:
            return interp._check_size(self.fn(interp, *args, **kwargs))
        except MiniPyError:
            raise
        except TypeError as e:
            raise MiniPyError("TypeError", str(e).replace("<lambda>()", f"{self.name}()"), interp.line)
        except _PY_ERRORS as e:
            raise MiniPyError(type(e).__name__, str(e), interp.line)

    def __repr__(self) -> str:
        return f"<built-in function {self.name}>"


def _fmt(v: Any) -> str:
    if isinstance(v, Function):
        return repr(v)
    _text_size(v)
    return str(v)


def _print(interp: Interpreter, *args, sep=" ", end="\n"):
    text = str(sep).join(_fmt(a) for a in args) + str(end)
    interp.out_len += len(text)
    if interp.out_len > MAX_OUTPUT:
        raise MiniPyLimit("OutputLimit", f"program printed more than {MAX_OUTPUT} characters", interp.line)
    interp.out.append(text)
    return None


def _range(interp: Interpreter, *args):
    r = range(*args)
    if len(r) > MAX_COLLECTION * 5:
        raise MiniPyLimit("SizeLimit", "range too large for MiniPy", interp.line)
    return r


def _list(interp: Interpreter, x=()):
    return list(interp.iterate(x)) if not isinstance(x, dict) else list(x.keys())


def _sorted(interp: Interpreter, x, reverse=False):
    return sorted(interp.iterate(x), reverse=reverse)


def _sum(interp: Interpreter, x, start=0):
    items = list(interp.iterate(x))
    if not all(isinstance(v, (int, float)) for v in [start, *items]):
        raise MiniPyError("TypeError", "MiniPy's sum() adds numbers only", interp.line)
    return sum(items, start)


def _int(interp: Interpreter, x=0, base=None):
    if isinstance(x, str) and len(x) > 1000:
        raise MiniPyLimit("SizeLimit", "string too long to convert", interp.line)
    return int(x) if base is None else int(x, base)


_BUILTINS: dict[str, _Builtin] = {
    name: _Builtin(name, fn)
    for name, fn in {
        "print": _print,
        "len": lambda i, x: len(x),
        "range": _range,
        "int": _int,
        "float": lambda i, x=0.0: float(x),
        "str": lambda i, x="": _fmt(x),
        "bool": lambda i, x=False: bool(x),
        "abs": lambda i, x: abs(x),
        "min": lambda i, *a: min(*[list(i.iterate(a[0]))] if len(a) == 1 else a),
        "max": lambda i, *a: max(*[list(i.iterate(a[0]))] if len(a) == 1 else a),
        "sum": lambda i, x, start=0: _sum(i, x, start),
        "sorted": _sorted,
        "reversed": lambda i, x: list(reversed(list(i.iterate(x)))),
        "list": _list,
        "tuple": lambda i, x=(): tuple(i.iterate(x)),
        "dict": lambda i, x=None: dict(x) if x is not None else {},
        "enumerate": lambda i, x, start=0: list(enumerate(i.iterate(x), start)),
        "zip": lambda i, *xs: list(zip(*[i.iterate(x) for x in xs])),
        "round": lambda i, x, n=None: round(x, n) if n is not None else round(x),
        "type_name": lambda i, x: type(x).__name__,
        "isinstance": None,  # placeholder removed below
        "chr": lambda i, x: chr(x),
        "ord": lambda i, x: ord(x),
        "any": lambda i, x: any(i.iterate(x)),
        "all": lambda i, x: all(i.iterate(x)),
    }.items()
    if fn is not None
}


def run(source: str, *, trace: bool = False, max_steps: int = MAX_STEPS) -> RunOutcome:
    return Interpreter(trace=trace, max_steps=max_steps).run(source)
