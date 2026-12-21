"""Computed simulations: function plots (safe expression evaluator), projectile + pendulum physics (exact formula /
RK4), a tiny CPU (fetch-decode-execute), and neural-network forward propagation."""
from __future__ import annotations

import ast
import math
from typing import Any

Frames = list[dict[str, Any]]
Steps = list[dict[str, Any]]


# ------------------------------------------------------------------ safe math expressions
class ExprError(ValueError):
    pass


_FUNCS = {"sin": math.sin, "cos": math.cos, "tan": math.tan, "exp": math.exp, "log": math.log, "sqrt": math.sqrt,
          "abs": abs, "floor": math.floor, "ceil": math.ceil}
_CONSTS = {"pi": math.pi, "e": math.e}


def compile_expr(src: str, allowed_names: set[str]):
    """Parse y = f(x) safely: numbers, + - * / ** %, unary -, whitelisted functions/constants and variable names."""
    src = src.strip().replace("^", "**")
    if src.lower().startswith("y="):
        src = src[2:]
    if len(src) > 120:
        raise ExprError("expression too long")
    try:
        tree = ast.parse(src, mode="eval")
    except SyntaxError:
        raise ExprError(f"can't read '{src}'")

    def check(n: ast.AST) -> None:
        if isinstance(n, ast.Expression):
            check(n.body)
        elif isinstance(n, ast.Constant):
            if not isinstance(n.value, (int, float)) or isinstance(n.value, bool):
                raise ExprError("only numbers allowed")
        elif isinstance(n, ast.Name):
            if n.id not in allowed_names and n.id not in _CONSTS:
                raise ExprError(f"unknown name '{n.id}'")
        elif isinstance(n, ast.BinOp):
            if not isinstance(n.op, (ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow, ast.Mod)):
                raise ExprError("operator not allowed")
            check(n.left)
            check(n.right)
        elif isinstance(n, ast.UnaryOp):
            if not isinstance(n.op, (ast.USub, ast.UAdd)):
                raise ExprError("operator not allowed")
            check(n.operand)
        elif isinstance(n, ast.Call):
            if not isinstance(n.func, ast.Name) or n.func.id not in _FUNCS or n.keywords or len(n.args) != 1:
                raise ExprError("function not allowed")
            check(n.args[0])
        else:
            raise ExprError(f"'{type(n).__name__}' not allowed")

    check(tree)
    body = tree.body

    def ev(n: ast.AST, env: dict[str, float]) -> float:
        if isinstance(n, ast.Constant):
            return float(n.value)
        if isinstance(n, ast.Name):
            return env[n.id] if n.id in env else _CONSTS[n.id]
        if isinstance(n, ast.UnaryOp):
            v = ev(n.operand, env)
            return -v if isinstance(n.op, ast.USub) else v
        if isinstance(n, ast.Call):
            return float(_FUNCS[n.func.id](ev(n.args[0], env)))
        a, b = ev(n.left, env), ev(n.right, env)
        if isinstance(n.op, ast.Pow):
            if abs(b) > 50 or abs(a) > 1e6:
                raise OverflowError
            return a ** b
        if isinstance(n.op, ast.Add):
            return a + b
        if isinstance(n.op, ast.Sub):
            return a - b
        if isinstance(n.op, ast.Mult):
            return a * b
        if isinstance(n.op, ast.Div):
            return a / b
        return a % b

    def f(env: dict[str, float]) -> float | None:
        try:
            v = ev(body, env)
            if isinstance(v, complex) or v is None or math.isnan(v) or math.isinf(v) or abs(v) > 1e9:
                return None
            return v
        except (ZeroDivisionError, ValueError, OverflowError, TypeError):
            return None
    return f


def plot(params: dict, quality: str) -> tuple[dict, Frames, Steps]:
    exprs = [e.strip() for e in str(params.get("expression", "a*x**2 + b*x + c")).split(";") if e.strip()][:3]
    env0 = {k: float(params.get(k, d)) for k, d in (("a", 1.0), ("b", 0.0), ("c", 0.0))}
    xmin, xmax = float(params.get("xmin", -5)), float(params.get("xmax", 5))
    if not xmin < xmax:
        xmin, xmax = -5.0, 5.0
    n = {"low": 80, "medium": 200, "high": 400}[quality]
    fns = [(e, compile_expr(e, {"x", "a", "b", "c"})) for e in exprs]
    series, ys = [], []
    for e, f in fns:
        pts = []
        for i in range(n + 1):
            x = xmin + (xmax - xmin) * i / n
            y = f({**env0, "x": x})
            if y is not None:
                pts.append([round(x, 5), round(y, 5)])
                ys.append(y)
        series.append({"label": f"y = {e}", "points": pts})
    if not ys:
        raise ExprError("the expression has no real values in this range")
    ylo, yhi = min(ys), max(ys)
    pad = (yhi - ylo) * 0.1 or 1.0
    scene = {"x_range": [xmin, xmax], "y_range": [round(ylo - pad, 4), round(yhi + pad, 4)], "expressions": exprs}
    frames: Frames = []
    steps: Steps = []
    # reveal progressively (draw from left to right), then annotate features of the first curve
    k = 8
    for j in range(1, k + 1):
        frames.append({"series": [{"label": s["label"], "points": s["points"][: max(2, len(s["points"]) * j // k)]}
                                  for s in series]})
    steps.append({"frame": 0, "caption": f"Plotting {series[0]['label']}",
                  "narration": f"We draw {series[0]['label']} from x = {xmin:g} to x = {xmax:g} by computing y for many x values."})
    markers = []
    pts = series[0]["points"]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if y0 == 0 or (y0 < 0 < y1) or (y0 > 0 > y1):
            xr = x0 if y0 == 0 else x0 - y0 * (x1 - x0) / (y1 - y0)
            markers.append({"x": round(xr, 3), "y": 0, "label": f"root x≈{xr:.2f}"})
    if len(pts) > 2:
        i_min = min(range(len(pts)), key=lambda i: pts[i][1])
        i_max = max(range(len(pts)), key=lambda i: pts[i][1])
        for i, lab in ((i_min, "lowest"), (i_max, "highest")):
            if 0 < i < len(pts) - 1:
                markers.append({"x": pts[i][0], "y": pts[i][1], "label": f"{lab} point ({pts[i][0]:.2f}, {pts[i][1]:.2f})"})
    frames.append({"series": series, "markers": markers[:6]})
    steps.append({"frame": len(frames) - 1, "caption": "Key points",
                  "narration": ("Where the curve crosses the x-axis, y is zero: these are the roots. " if any(
                      m["label"].startswith("root") for m in markers) else "This curve never crosses the x-axis here. ")
                  + "Try moving the sliders for a, b and c and watch the shape change."})
    return scene, frames, steps


# ------------------------------------------------------------------ physics
def projectile(params: dict, quality: str) -> tuple[dict, Frames, Steps]:
    v0 = max(1.0, min(100.0, float(params.get("speed", 20))))
    ang = math.radians(max(1.0, min(89.0, float(params.get("angle", 45)))))
    g = max(0.5, min(30.0, float(params.get("gravity", 9.81))))
    vx, vy0 = v0 * math.cos(ang), v0 * math.sin(ang)
    t_flight = 2 * vy0 / g
    rng = vx * t_flight
    h_max = vy0 ** 2 / (2 * g)
    n = {"low": 40, "medium": 80, "high": 160}[quality]
    frames: Frames = []
    trail: list[list[float]] = []
    for i in range(n + 1):
        t = t_flight * i / n
        x, y = vx * t, max(0.0, vy0 * t - 0.5 * g * t * t)
        vy = vy0 - g * t
        trail.append([round(x, 3), round(y, 3)])
        ke, pe = 0.5 * (vx * vx + vy * vy), g * y
        frames.append({"t": round(t, 3), "bodies": [{"id": "ball", "x": round(x, 3), "y": round(y, 3), "vx": round(vx, 3),
                                                       "vy": round(vy, 3)}],
                       "energy": {"kinetic": round(ke, 3), "potential": round(pe, 3), "total": round(ke + pe, 3)},
                       "vectors": [{"body": "ball", "dx": round(vx, 3), "dy": round(vy, 3), "label": "v", "kind": "velocity"},
                                   {"body": "ball", "dx": round(vx, 3), "dy": 0, "label": "vx", "kind": "component"},
                                   {"body": "ball", "dx": 0, "dy": round(vy, 3), "label": "vy", "kind": "component"},
                                   {"body": "ball", "dx": 0, "dy": round(-g, 3), "label": "g", "kind": "force"}],
                       "trail": trail[:: max(1, len(trail) // 60)] + [trail[-1]],
                       "readouts": {"x (m)": round(x, 2), "y (m)": round(y, 2),
                                    "speed (m/s)": round(math.hypot(vx, vy), 2)}})
    top = n // 2
    scene = {"kind": "projectile", "bounds": {"xmin": 0, "xmax": round(rng * 1.05 + 1, 2), "ymin": 0,
                                              "ymax": round(h_max * 1.25 + 1, 2)}, "units": "m"}
    steps = [
        {"frame": 0, "caption": "Launch", "narration": f"A ball is launched at {v0:g} metres per second, {math.degrees(ang):.0f} "
         f"degrees up. Horizontal speed stays {vx:.1f} m/s the whole time (no air resistance). Only vertical speed changes."},
        {"frame": top // 2, "caption": "Gravity slows it", "narration": f"Gravity ({g:g} m/s²) reduces the upward speed every "
         "second, so the path curves into a parabola."},
        {"frame": top, "caption": f"Highest point: {h_max:.1f} m", "narration": f"At the top, vertical speed is zero. "
         f"Max height = v₀² sin²θ / 2g = {h_max:.2f} m, reached at t = {t_flight / 2:.2f} s.",
         "question": {"prompt": "At the highest point, what is the ball's vertical velocity?",
                      "options": ["Maximum", "Zero", f"{vx:.1f} m/s", "Equal to g"], "answer_index": 1,
                      "explanation": "Going up it slows down; at the very top vertical velocity is momentarily zero."}},
        {"frame": n, "caption": f"Lands at {rng:.1f} m", "narration": f"It lands after {t_flight:.2f} s, {rng:.2f} m away. "
         "Range = v₀² sin2θ / g. Try 45 degrees for the longest range on flat ground."},
    ]
    return scene, frames, steps


def pendulum(params: dict, quality: str) -> tuple[dict, Frames, Steps]:
    L = max(0.1, min(10.0, float(params.get("length", 1.0))))
    th = math.radians(max(1.0, min(170.0, float(params.get("angle", 30)))))
    g = max(0.5, min(30.0, float(params.get("gravity", 9.81))))
    damping = max(0.0, min(2.0, float(params.get("damping", 0.0))))
    w = 0.0
    T_small = 2 * math.pi * math.sqrt(L / g)
    duration = 2.5 * T_small
    n = {"low": 60, "medium": 120, "high": 240}[quality]
    dt_frame = duration / n
    sub = 20
    h = dt_frame / sub

    def acc(theta, omega):
        return -(g / L) * math.sin(theta) - damping * omega

    frames: Frames = []
    t = 0.0
    for i in range(n + 1):
        x, y = L * math.sin(th), -L * math.cos(th)
        v_t = L * w  # tangential speed
        ke, pe = 0.5 * v_t * v_t, g * (y + L)  # per kg, zero potential at the lowest point
        frames.append({"t": round(t, 3), "bodies": [{"id": "bob", "x": round(x, 4), "y": round(y, 4),
                                                      "vx": round(v_t * math.cos(th), 4), "vy": round(v_t * math.sin(th), 4)}],
                       "energy": {"kinetic": round(ke, 4), "potential": round(pe, 4), "total": round(ke + pe, 4)},
                       "vectors": [{"body": "bob", "dx": round(v_t * math.cos(th), 4), "dy": round(v_t * math.sin(th), 4),
                                    "label": "v", "kind": "velocity"},
                                   {"body": "bob", "dx": 0, "dy": round(-g * 0.1, 4), "label": "mg", "kind": "force"}],
                       "readouts": {"angle (°)": round(math.degrees(th), 1),
                                    "angular speed (rad/s)": round(w, 3)}})
        for _ in range(sub):  # RK4 integration of θ'' = -(g/L) sin θ - c θ'
            k1t, k1w = w, acc(th, w)
            k2t, k2w = w + h * k1w / 2, acc(th + h * k1t / 2, w + h * k1w / 2)
            k3t, k3w = w + h * k2w / 2, acc(th + h * k2t / 2, w + h * k2w / 2)
            k4t, k4w = w + h * k3w, acc(th + h * k3t, w + h * k3w)
            th += h * (k1t + 2 * k2t + 2 * k3t + k4t) / 6
            w += h * (k1w + 2 * k2w + 2 * k3w + k4w) / 6
            t += h
    scene = {"kind": "pendulum", "pivot": [0, 0], "bounds": {"xmin": -L * 1.2, "xmax": L * 1.2, "ymin": -L * 1.2, "ymax": 0.2},
             "units": "m"}
    steps = [
        {"frame": 0, "caption": "Release", "narration": f"A {L:g} metre pendulum is let go from {float(params.get('angle', 30)):g} "
         "degrees. Gravity pulls the bob back toward the middle."},
        {"frame": n // 10, "caption": "Fastest at the bottom", "narration": "Height turns into speed: the bob is fastest at the "
         "lowest point and stops for an instant at each end."},
        {"frame": n // 2, "caption": f"Period ≈ {T_small:.2f} s", "narration": f"For small swings, one full swing takes "
         f"T = 2π√(L/g) = {T_small:.2f} seconds. It doesn't depend on the bob's mass.",
         "question": {"prompt": "If you make the string 4 times longer, the period becomes…",
                      "options": ["4× longer", "2× longer", "the same", "half"], "answer_index": 1,
                      "explanation": "T ∝ √L, and √4 = 2."}},
        {"frame": n * 3 // 4, "caption": "Energy swaps back and forth", "narration": "Watch the bars: potential energy at the "
         "ends turns into kinetic energy at the bottom and back. Without damping the total stays the same; with damping it "
         "slowly drains away as heat."},
        {"frame": n, "caption": "Computed with RK4", "narration": "These frames come from solving the real pendulum equation "
         "numerically, so large angles and damping are handled correctly too."},
    ]
    return scene, frames, steps


# ------------------------------------------------------------------ CPU fetch-decode-execute
PROGRAMS = {
    "add_two_numbers": ["LOAD A, [6]", "LOAD B, [7]", "ADD A, B", "STORE A, [8]", "OUT A", "HALT"],
    "countdown": ["LOADI A, 3", "OUT A", "DEC A", "JNZ A, 1", "HALT"],
}
MEM_INIT = {"add_two_numbers": {6: 5, 7: 7}, "countdown": {}}


def cpu(params: dict, quality: str) -> tuple[dict, Frames, Steps]:
    name = str(params.get("program", "add_two_numbers"))
    if name not in PROGRAMS:
        name = "add_two_numbers"
    prog = PROGRAMS[name]
    mem = [0] * 10
    for a, v in MEM_INIT[name].items():
        mem[a] = v
    if name == "add_two_numbers":
        mem[6], mem[7] = int(params.get("x", 5)) % 256, int(params.get("y", 7)) % 256
    regs = {"A": 0, "B": 0}
    pc, ir, out = 0, "", []
    flags = {"zero": False}
    frames: Frames = []
    steps: Steps = []
    explain = {"LOAD": "copies a value from memory into a register", "LOADI": "puts a number straight into a register",
               "ADD": "the ALU adds two registers", "STORE": "copies a register back into memory",
               "OUT": "sends a value to the output", "DEC": "the ALU subtracts 1", "JNZ": "jumps back if the value isn't zero",
               "HALT": "stops the CPU"}

    def snap(phase, active):
        return {"phase": phase, "pc": pc, "ir": ir, "registers": dict(regs), "memory": list(mem), "flags": dict(flags),
                "active": active, "output": list(out)}

    steps.append({"frame": 0, "caption": "The CPU loop", "narration": "A CPU repeats three steps forever: fetch the next "
                  "instruction from memory, decode what it means, and execute it. The program counter, PC, remembers "
                  "where we are."})
    for _ in range(60):
        if pc >= len(prog):
            break
        ir = prog[pc]
        first = len(steps) < 4
        if first:
            steps.append({"frame": len(frames), "caption": f"Fetch: PC={pc}", "narration": f"Fetch: read instruction {pc}, "
                          f"'{ir}', into the instruction register."})
        frames.append(snap("fetch", ["pc", "ir", f"prog:{pc}"]))
        op, *rest = ir.replace(",", " ").split()
        args = rest
        frames.append(snap("decode", ["ir", "cu"]))
        if first:
            steps.append({"frame": len(frames) - 1, "caption": f"Decode: {op}", "narration": f"Decode: {op} {explain[op]}."})
        nxt = pc + 1
        active = ["cu"]
        if op == "LOAD":
            addr = int(args[1].strip("[]"))
            regs[args[0]] = mem[addr]
            active += [f"reg:{args[0]}", f"mem:{addr}"]
        elif op == "LOADI":
            regs[args[0]] = int(args[1])
            active += [f"reg:{args[0]}"]
        elif op == "ADD":
            regs[args[0]] = (regs[args[0]] + regs[args[1]]) % 256
            active += ["alu", f"reg:{args[0]}", f"reg:{args[1]}"]
        elif op == "DEC":
            regs[args[0]] = (regs[args[0]] - 1) % 256
            flags["zero"] = regs[args[0]] == 0
            active += ["alu", f"reg:{args[0]}"]
        elif op == "STORE":
            addr = int(args[1].strip("[]"))
            mem[addr] = regs[args[0]]
            active += [f"reg:{args[0]}", f"mem:{addr}"]
        elif op == "OUT":
            out.append(regs[args[0]])
            active += [f"reg:{args[0]}", "out"]
        elif op == "JNZ":
            if regs[args[0]] != 0:
                nxt = int(args[1])
            active += [f"reg:{args[0]}", "pc"]
        elif op == "HALT":
            frames.append(snap("execute", ["cu"]))
            steps.append({"frame": len(frames) - 1, "caption": "HALT", "narration": f"HALT stops the CPU. Output: "
                          f"{', '.join(map(str, out)) or 'nothing'}."})
            break
        frames.append(snap("execute", active))
        if len(steps) < 6:
            steps.append({"frame": len(frames) - 1, "caption": f"Execute: {ir}", "narration": f"Execute: {ir}."})
        pc = nxt
    scene = {"program": [{"addr": i, "text": t} for i, t in enumerate(prog)], "memory_size": len(mem), "name": name}
    if len(steps) > 3:
        steps[3]["question"] = {"prompt": "Which part of the CPU does the actual adding?",
                                "options": ["Program counter", "ALU", "Memory", "Instruction register"], "answer_index": 1,
                                "explanation": "The Arithmetic Logic Unit (ALU) performs arithmetic and logic operations."}
    return scene, frames, steps


# ------------------------------------------------------------------ neural network forward propagation
def neural(params: dict, quality: str) -> tuple[dict, Frames, Steps]:
    x1, x2 = float(params.get("x1", 1.0)), float(params.get("x2", 0.5))
    act = str(params.get("activation", "sigmoid"))
    act = act if act in ("sigmoid", "relu") else "sigmoid"
    layers = [2, 3, 1]
    W = [[[0.5, -0.4], [0.3, 0.8], [-0.6, 0.2]], [[0.7, -0.5, 0.9]]]
    B = [[0.1, -0.2, 0.05], [0.0]]

    def f(z):
        return 1 / (1 + math.exp(-z)) if act == "sigmoid" else max(0.0, z)

    acts: list[list[float | None]] = [[x1, x2], [None] * 3, [None]]
    frames: Frames = [{"activations": [list(a) for a in acts], "active": None}]
    steps: Steps = [{"frame": 0, "caption": "Inputs", "narration": f"Two inputs, {x1:g} and {x2:g}, enter the network. Each "
                     "neuron multiplies its inputs by weights, adds a bias, then applies an activation function."}]
    for li in range(1, len(layers)):
        for j in range(layers[li]):
            prev = acts[li - 1]
            z = sum(W[li - 1][j][k] * float(prev[k]) for k in range(len(prev))) + B[li - 1][j]
            a = f(z)
            terms = " + ".join(f"{W[li - 1][j][k]:g}×{float(prev[k]):.2f}" for k in range(len(prev)))
            formula = f"z = {terms} + {B[li - 1][j]:g} = {z:.3f};  a = {act}(z) = {a:.3f}"
            frames.append({"activations": [list(x) for x in acts], "active": [li, j], "z": round(z, 4), "formula": formula})
            acts[li][j] = round(a, 4)
            frames.append({"activations": [list(x) for x in acts], "active": [li, j], "z": round(z, 4), "formula": formula})
            if li == 1 and j == 0:
                steps.append({"frame": len(frames) - 2, "caption": "Weighted sum", "narration": f"First hidden neuron: "
                              f"{formula}. A bigger weight means that input matters more."})
    steps.append({"frame": len(frames) - 1, "caption": f"Output = {acts[-1][0]:.3f}",
                  "narration": f"The output neuron combines the hidden neurons the same way. The final output is "
                               f"{acts[-1][0]:.3f}. That's forward propagation: left to right, layer by layer.",
                  "question": {"prompt": "What does an activation function do?",
                               "options": ["Stores the weights", "Turns the weighted sum into the neuron's output",
                                           "Picks the input", "Trains the network"], "answer_index": 1,
                               "explanation": f"It transforms z into the neuron's output; here {act}."}})
    scene = {"layers": layers, "weights": W, "biases": B, "activation": act, "input": [x1, x2]}
    return scene, frames, steps
