"""Registry of visualization templates. The LLM may only choose one of these names and fill parameters that are then
validated against param_schema; frames are always computed by the template's own code."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Callable

from modules.viz import algorithms as alg
from modules.viz import models3d, sims


@dataclass
class Template:
    name: str
    title: str
    engine: str
    accuracy: str
    accuracy_note: str
    keywords: list[str]
    param_schema: list[dict[str, Any]]
    build: Callable[[dict, str], tuple[dict, list, list]]
    fps: int = 2
    teaches: str = ""

    def defaults(self) -> dict[str, Any]:
        return {p["name"]: p["default"] for p in self.param_schema}


def num(name, label, default, lo, hi, step=1.0):
    return {"name": name, "label": label, "kind": "number", "min": lo, "max": hi, "step": step, "default": default}


def text(name, label, default):
    return {"name": name, "label": label, "kind": "text", "default": default}


def choice(name, label, default, choices):
    return {"name": name, "label": label, "kind": "choice", "choices": choices, "default": default}


ALG_NOTE = "Computed: every frame comes from actually running the algorithm on these values."
SIM_NOTE = "Computed: positions come from the physics equations (no air resistance)."


def _wrap_alg(fn):
    return lambda params, quality: fn(params)


def _model(name):
    def b(params, quality):
        scene, frames, steps, _ = models3d.build_model(name, quality)
        return scene, frames, steps
    return b


TEMPLATES: dict[str, Template] = {t.name: t for t in [
    Template("binary_search", "Binary search", "array", "computed", ALG_NOTE,
             ["binary search", "search sorted", "divide and conquer search", "log n search", "binary"],
             [text("values", "Sorted values (comma separated)", "3,8,12,17,23,31,42,56,64,77"), num("target", "Find", 42, -999, 999)],
             _wrap_alg(alg.binary_search), 1, "searching a sorted list by halving"),
    Template("bubble_sort", "Bubble sort", "array", "computed", ALG_NOTE, ["bubble sort", "sorting", "sort", "swap"],
             [text("values", "Values", "29,10,14,37,13,5,22")], _wrap_alg(alg.bubble_sort), 4, "bubble sort"),
    Template("insertion_sort", "Insertion sort", "array", "computed", ALG_NOTE, ["insertion sort", "insert sort"],
             [text("values", "Values", "12,11,13,5,6,3")], _wrap_alg(alg.insertion_sort), 3, "insertion sort"),
    Template("selection_sort", "Selection sort", "array", "computed", ALG_NOTE, ["selection sort", "select sort", "minimum sort"],
             [text("values", "Values", "64,25,12,22,11")], _wrap_alg(alg.selection_sort), 3, "selection sort"),
    Template("stack", "Stack (LIFO)", "structure", "computed", ALG_NOTE, ["stack", "lifo", "push pop", "call stack"],
             [text("operations", "Operations", "push 5, push 8, push 2, pop, push 7, pop")], _wrap_alg(alg.stack), 1,
             "the stack data structure"),
    Template("queue", "Queue (FIFO)", "structure", "computed", ALG_NOTE, ["queue", "fifo", "enqueue", "dequeue"],
             [text("operations", "Operations", "enqueue A, enqueue B, enqueue C, dequeue, enqueue D, dequeue")],
             _wrap_alg(alg.queue), 1, "the queue data structure"),
    Template("linked_list", "Linked list", "structure", "computed", ALG_NOTE, ["linked list", "node next", "pointer list"],
             [text("values", "Values", "4,9,15"), num("insert", "Insert value", 12, -999, 999)], _wrap_alg(alg.linked_list), 1,
             "singly linked lists and insertion"),
    Template("bst", "Binary search tree", "structure", "computed", ALG_NOTE,
             ["binary search tree", "bst", "binary tree", "tree insert", "tree"],
             [text("values", "Insert order", "50,30,70,20,40,60,80"), num("find", "Search for", 60, -999, 999)],
             _wrap_alg(alg.bst), 1, "binary search trees"),
    Template("function_plot", "Function plot", "plot", "computed",
             "Computed: points are calculated from the formula.",
             ["graph", "plot", "function", "parabola", "quadratic", "equation", "sine", "sin", "cos", "curve", "slope"],
             [text("expression", "y = (use x, a, b, c; ';' for several)", "a*x**2 + b*x + c"),
              num("a", "a", 1, -10, 10, 0.1), num("b", "b", 0, -10, 10, 0.1), num("c", "c", -2, -10, 10, 0.1),
              num("xmin", "x from", -5, -100, 100), num("xmax", "x to", 5, -100, 100)],
             sims.plot, 4, "graphs of functions"),
    Template("projectile", "Projectile motion", "physics", "computed", SIM_NOTE,
             ["projectile", "throw", "ball thrown", "trajectory", "parabolic motion", "launch angle", "range"],
             [num("speed", "Launch speed (m/s)", 20, 1, 100), num("angle", "Angle (°)", 45, 1, 89),
              num("gravity", "Gravity (m/s²)", 9.81, 0.5, 30, 0.01)], sims.projectile, 20, "projectile motion"),
    Template("pendulum", "Simple pendulum", "physics", "computed",
             "Computed: solved numerically (RK4) from θ'' = −(g/L)·sinθ − c·θ'.",
             ["pendulum", "oscillation", "swing", "simple harmonic", "shm", "period"],
             [num("length", "Length (m)", 1, 0.1, 10, 0.1), num("angle", "Start angle (°)", 30, 1, 170),
              num("gravity", "Gravity (m/s²)", 9.81, 0.5, 30, 0.01), num("damping", "Damping", 0, 0, 2, 0.05)],
             sims.pendulum, 24, "pendulum physics"),
    Template("cpu_cycle", "How a CPU runs a program", "cpu", "computed",
             "Computed: a tiny teaching CPU actually executes this program (real CPUs are far more complex).",
             ["cpu", "processor", "fetch decode execute", "instruction cycle", "how computer runs", "alu", "register",
              "machine code", "assembly"],
             [choice("program", "Program", "add_two_numbers", ["add_two_numbers", "countdown"]),
              num("x", "First number", 5, 0, 255), num("y", "Second number", 7, 0, 255)], sims.cpu, 1,
             "the fetch-decode-execute cycle"),
    Template("neural_forward", "Neural network: forward pass", "neural", "computed",
             "Computed: every activation is calculated from the weights shown (a tiny 2-3-1 network).",
             ["neural network", "neuron", "forward propagation", "deep learning", "perceptron", "activation", "ai model"],
             [num("x1", "Input x1", 1.0, -5, 5, 0.1), num("x2", "Input x2", 0.5, -5, 5, 0.1),
              choice("activation", "Activation", "sigmoid", ["sigmoid", "relu"])], sims.neural, 2,
             "forward propagation in neural networks"),
    Template("dc_motor", models3d.MODELS["dc_motor"]["title"], "model3d", "illustrative",
             "Illustrative: simplified shapes show the parts and how they fit; not to scale.",
             ["motor", "dc motor", "electric motor", "armature", "commutator", "electromagnet"], [], _model("dc_motor"), 24,
             "how a DC motor works"),
    Template("piston_engine", models3d.MODELS["piston_engine"]["title"], "model3d", "illustrative",
             "Illustrative shapes (not to scale); the piston, rod, crank and valve motion is computed from slider-crank geometry.",
             ["engine", "piston", "four stroke", "combustion engine", "petrol engine", "crankshaft", "car engine"], [],
             _model("piston_engine"), 24, "four-stroke engines"),
    Template("human_eye", models3d.MODELS["human_eye"]["title"], "model3d", "illustrative",
             "Illustrative: simplified anatomy (shapes and sizes are approximate); labels and functions are accurate.",
             ["eye", "human eye", "vision", "retina", "cornea", "lens of the eye", "how we see", "optic nerve"], [],
             _model("human_eye"), 12, "how the human eye works"),
]}


def keyword_route(prompt: str) -> str | None:
    p = " " + re.sub(r"[^a-z0-9 ]+", " ", prompt.lower()) + " "
    best, score = None, 0
    for t in TEMPLATES.values():
        for kw in t.keywords:
            if f" {kw} " in p or (len(kw) > 5 and kw in p):
                s = len(kw)
                if s > score:
                    best, score = t.name, s
    return best


def validate_params(t: Template, raw: dict[str, Any] | None) -> dict[str, Any]:
    out = t.defaults()
    for spec in t.param_schema:
        if not raw or spec["name"] not in raw:
            continue
        v = raw[spec["name"]]
        if spec["kind"] == "number":
            try:
                v = float(v)
            except (TypeError, ValueError):
                continue
            if v != v:  # NaN
                continue
            v = max(spec["min"], min(spec["max"], v))
            if float(spec.get("step", 1)).is_integer() and float(spec["default"]).is_integer():
                v = int(round(v))
        elif spec["kind"] == "choice":
            if v not in spec["choices"]:
                continue
        else:
            v = re.sub(r"[^\w\s,.;+\-*/()^%]", "", str(v))[:120]
        out[spec["name"]] = v
    return out


def catalog_for_prompt() -> str:
    lines = []
    for t in TEMPLATES.values():
        ps = ", ".join(f"{p['name']} ({p['kind']}{', ' + str(p.get('min')) + '..' + str(p.get('max')) if p['kind'] == 'number' else ''}"
                       f"{', one of ' + '/'.join(p['choices']) if p['kind'] == 'choice' else ''}; default {p['default']})"
                       for p in t.param_schema) or "none"
        lines.append(f"- {t.name}: {t.teaches}. params: {ps}")
    return "\n".join(lines)
