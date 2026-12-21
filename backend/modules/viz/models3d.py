"""Curated, detailed, labeled 3D models built from primitives (rendered by Three.js in the UI, or by Blender from the
same spec). Shapes are ILLUSTRATIVE (simplified, not to scale), but the MOTION is computed: e.g. the engine's piston,
connecting rod and valves follow exact slider-crank kinematics and 4-stroke valve timing.

Frame transform semantics (contract 1.5): for a part P with base position B, a frame transform {position: T, rotation: R}
means  M_P = Translate(T) · RotateAbout(B, R)  (Euler XYZ, radians), applied to the part's base pose; parts with
attached_to = P are moved by M_P too (so they orbit P's base position)."""
from __future__ import annotations

import math
from typing import Any

PI2 = math.pi / 2
METAL = {"metalness": 0.9, "roughness": 0.3}
STEEL = {"metalness": 0.85, "roughness": 0.25}
COPPER = {"metalness": 0.95, "roughness": 0.35}
PLASTIC = {"metalness": 0.0, "roughness": 0.55}
GLASSY = {"metalness": 0.0, "roughness": 0.05, "opacity": 0.35}


def _p(id_, name, desc, shape, size, pos, color, explode, rot=(0.0, 0.0, 0.0), material=None, attached_to=None,
       smooth=True) -> dict[str, Any]:
    d = {"id": id_, "name": name, "description": desc, "shape": shape, "size": list(size), "position": list(pos),
         "rotation": list(rot), "color": color, "explode": list(explode), "smooth": smooth}
    if material:
        d["material"] = dict(material)
    if attached_to:
        d["attached_to"] = attached_to
    return d


def _r(v: float) -> float:
    return round(v, 4)


# ------------------------------------------------------------------ DC motor
def _dc_motor_parts() -> list[dict]:
    parts = [
        _p("housing", "Housing (stator frame)", "The steel case. It holds the magnets and also carries their magnetic field "
           "around the outside (the 'return path').", "cylinder", [1.5, 2.4], [0, 0, 0], "#8b949e", [0, 0, -2.6], (PI2, 0, 0),
           {**METAL, "opacity": 0.45}),
        _p("endcap", "End cap with bearing", "Closes the motor and holds the front bearing so the shaft spins smoothly.",
           "cylinder", [1.52, 0.12], [0, 0, -1.26], "#6b7280", [0, 0, -3.6], (PI2, 0, 0), METAL),
        _p("bearing_front", "Front bearing", "A ring of tiny balls that lets the shaft turn with very little friction.",
           "torus", [0.2, 0.06], [0, 0, -1.26], "#d1d5db", [0, 0, -3.9], (0, 0, 0), STEEL),
        _p("magnet_n", "Permanent magnet (N)", "A curved magnet glued inside the housing. With the S magnet it makes a steady "
           "magnetic field across the rotor.", "box", [0.3, 1.5, 1.8], [-1.08, 0, 0], "#dc2626", [-1.7, 0, 0], (0, 0, 0),
           PLASTIC),
        _p("magnet_s", "Permanent magnet (S)", "The opposite pole. Field lines go from N, through the rotor, to S.", "box",
           [0.3, 1.5, 1.8], [1.08, 0, 0], "#2563eb", [1.7, 0, 0], (0, 0, 0), PLASTIC),
        _p("shaft", "Shaft", "The steel rod at the centre. Everything in the rotor is fixed to it and turns with it.",
           "cylinder", [0.11, 4.2], [0, 0, 0.6], "#e5e7eb", [0, 0, 1.4], (PI2, 0, 0), STEEL),
        _p("core", "Armature core (laminated iron)", "Thin stacked iron sheets. Iron concentrates the magnetic field through "
           "the coils; the thin layers reduce wasted heat (eddy currents).", "cylinder", [0.72, 1.6], [0, 0, 0],
           "#4b5563", [0, 0, 1.4], (PI2, 0, 0), METAL, "shaft"),
    ]
    for k in range(3):  # copper windings wrapped around the iron core (rings along the shaft)
        parts.append(_p(f"coil{k + 1}", f"Coil winding {k + 1}", "Copper wire wound around the core. Current through it in the "
                        "magnetic field feels a force F = B·I·L; forces on opposite sides make a turning effect (torque).",
                        "torus", [0.76, 0.07], [0, 0, _r(-0.55 + 0.55 * k)], "#b87333", [0, 0, 1.4], (0, 0, 0), COPPER,
                        "shaft"))
    for k in range(6):  # commutator segments
        ang = k * math.pi / 3
        parts.append(_p(f"comm{k + 1}", "Commutator segment" if k else "Commutator", "Copper segments around the shaft. "
                        "As the rotor turns, the brushes touch different segments, reversing the current in each coil "
                        "every half turn so the torque always pushes the same way.", "box", [0.14, 0.08, 0.34],
                        [_r(0.28 * math.cos(ang)), _r(0.28 * math.sin(ang)), 1.45], "#d97706", [0, 0, 2.2],
                        (0, 0, ang), COPPER, "shaft"))
    parts += [
        _p("brush_a", "Carbon brush (+)", "A carbon block pressed by a spring onto the commutator. It carries current in.",
           "box", [0.2, 0.26, 0.3], [0, 0.48, 1.45], "#111827", [0, 1.2, 2.2], (0, 0, 0), {"metalness": 0.0, "roughness": 0.9}),
        _p("brush_b", "Carbon brush (−)", "The return path: current leaves the coil through this brush.", "box",
           [0.2, 0.26, 0.3], [0, -0.48, 1.45], "#111827", [0, -1.2, 2.2], (0, 0, 0), {"metalness": 0.0, "roughness": 0.9}),
        _p("spring_a", "Brush spring", "Keeps the brush pressed on the commutator as the carbon slowly wears down.",
           "cylinder", [0.05, 0.3], [0, 0.75, 1.45], "#9ca3af", [0, 1.6, 2.2], (0, 0, 0), STEEL),
        _p("terminal", "Power terminals", "Where the battery wires connect: + to one brush, − to the other.", "box",
           [0.5, 0.12, 0.12], [0, 1.0, 1.45], "#facc15", [0, 1.9, 2.2], (0, 0, 0), COPPER),
    ]
    return parts


def _dc_motor_frames(quality: str) -> tuple[list[dict], list[dict]]:
    per = {"low": 6, "medium": 12, "high": 24}[quality]
    spin_frames = {"low": 48, "medium": 96, "high": 192}[quality]
    plan = [("housing", 0.0, None, "Meet the DC motor", "A DC motor turns electrical energy into spinning motion. Let's "
             "look inside.", ["housing", "shaft", "terminal"]),
            (None, 1.0, None, "Exploded view", "Pulled apart you can see every part. Click any part to learn what it does.",
             ["magnet_n", "magnet_s", "core", "comm1", "brush_a"]),
            ("magnet_n", 1.0, None, "Magnets make a field", "The two permanent magnets make a steady magnetic field across "
             "the middle.", ["magnet_n", "magnet_s"]),
            ("coil1", 1.0, None, "Current + field = force", "Current flowing in a coil inside that field feels a force, F = "
             "B·I·L. The force on one side points up, on the other side down: that's a turning effect.", ["coil1", "core"]),
            ("comm1", 0.6, None, "The commutator keeps it turning", "Every half turn the commutator swaps which way current "
             "flows in the coil, so the push always turns the rotor the same way.", ["comm1", "brush_a", "brush_b"]),
            ]
    frames, steps = [], []
    prev = 0.0
    for i, (focus, ex, cut, cap, nar, labels) in enumerate(plan):
        steps.append({"frame": len(frames), "caption": cap, "narration": nar})
        for k in range(1, per + 1):
            frames.append({"focus": focus, "exploded": round(prev + (ex - prev) * k / per, 3), "cut": cut,
                           "caption_parts": labels})
        prev = ex
    # assembled + running: the rotor spins (computed rotation about the shaft axis)
    steps.append({"frame": len(frames), "caption": "Running", "narration": "Put it back together and switch it on: the "
                  "rotor, coils and commutator all spin together on the shaft.",
                  "question": {"prompt": "What does the commutator do?", "options": ["Makes the magnetic field",
                               "Reverses the coil current every half turn", "Cools the motor", "Measures the speed"],
                               "answer_index": 1, "explanation": "Reversing the current keeps the torque in one direction."}})
    for k in range(per):
        frames.append({"focus": None, "exploded": round(prev * (1 - (k + 1) / per), 3), "cut": None, "caption_parts": []})
    for k in range(spin_frames):
        ang = 4 * math.pi * k / spin_frames  # two full turns
        frames.append({"focus": None, "exploded": 0.0, "cut": None, "caption_parts": ["shaft", "comm1"],
                       "transforms": {"shaft": {"rotation": [0, 0, _r(ang)]}}})
    steps.append({"frame": len(frames), "caption": "Cross-section", "narration": "Cutting through the middle shows the rotor "
                  "sitting between the magnets, with a small air gap."})
    for k in range(per):
        frames.append({"focus": "core", "exploded": 0.0, "cut": 0.0, "caption_parts": ["core", "magnet_n", "magnet_s"]})
    return frames, steps


# ------------------------------------------------------------------ four-stroke engine (slider-crank kinematics)
CRANK_C = (0.0, -1.4)   # crank centre (x, y)
CRANK_R = 0.45          # crank radius
ROD_L = 1.6             # connecting-rod length
PISTON_H = 0.55
VALVE_LIFT = 0.16


def _piston_y(theta: float) -> float:
    """Piston-pin height above crank centre for crank angle theta (0 = top dead centre)."""
    return CRANK_R * math.cos(theta) + math.sqrt(ROD_L ** 2 - (CRANK_R * math.sin(theta)) ** 2)


def _engine_parts() -> list[dict]:
    cx, cy = CRANK_C
    tdc_pin_y = cy + _piston_y(0.0)
    return [
        _p("cylinder", "Cylinder", "The tube where the fuel burns. Its smooth walls guide the piston.", "cylinder",
           [0.8, 2.4], [0, tdc_pin_y - 0.25, 0], "#9ca3af", [0, 0, -2.2], (0, 0, 0), {**METAL, "opacity": 0.3}),
        _p("head", "Cylinder head", "Closes the top of the cylinder and holds the valves and the spark plug.", "box",
           [1.9, 0.35, 1.9], [0, tdc_pin_y + 1.12, 0], "#6b7280", [0, 1.6, 0], (0, 0, 0), METAL),
        _p("piston", "Piston", "Pushed down by the burning gas: this is where heat becomes motion.", "cylinder",
           [0.74, PISTON_H], [0, tdc_pin_y + 0.15, 0], "#cbd5e1", [0, 0.9, 0], (0, 0, 0), METAL),
        _p("ring", "Piston ring", "Seals the gap between piston and cylinder so the gas can't leak past.", "torus",
           [0.74, 0.03], [0, tdc_pin_y + 0.33, 0], "#334155", [0, 1.1, 0], (PI2, 0, 0), STEEL, "piston"),
        _p("rod", "Connecting rod", "Links the piston to the crankshaft. It turns up-and-down motion into rotation.", "box",
           [0.16, ROD_L, 0.2], [0, cy + _piston_y(0.0) / 2 + CRANK_R / 2, 0], "#64748b", [1.6, 0, 0], (0, 0, 0), STEEL),
        _p("crank", "Crankshaft", "The main rotating shaft. The rod pushes its offset pin round, like a cyclist's pedal.",
           "cylinder", [0.18, 2.0], [cx, cy, 0], "#374151", [0, -1.4, 0], (PI2, 0, 0), STEEL),
        _p("web", "Crank arm", "Holds the crank pin off-centre so the rod can turn the shaft.", "box",
           [0.3, CRANK_R + 0.25, 0.14], [cx, cy + CRANK_R / 2, -0.2], "#4b5563", [0, -1.4, -0.4], (0, 0, 0), STEEL, "crank"),
        _p("crankpin", "Crank pin", "The offset pin where the connecting rod attaches.", "cylinder", [0.09, 0.4],
           [cx, cy + CRANK_R, -0.1], "#e5e7eb", [0, -1.4, -0.4], (PI2, 0, 0), STEEL, "crank"),
        _p("counterweight", "Counterweight", "Balances the crank so the engine runs smoothly without shaking.", "box",
           [0.55, 0.3, 0.14], [cx, cy - 0.28, -0.2], "#4b5563", [0, -1.8, -0.4], (0, 0, 0), STEEL, "crank"),
        _p("intake", "Intake valve", "Opens to let the air–fuel mixture in during the intake stroke.", "cone", [0.17, 0.45],
           [-0.32, tdc_pin_y + 0.8, 0], "#16a34a", [-1.3, 1.6, 0], (math.pi, 0, 0), STEEL),
        _p("exhaust", "Exhaust valve", "Opens to push the burnt gases out during the exhaust stroke.", "cone", [0.17, 0.45],
           [0.32, tdc_pin_y + 0.8, 0], "#ea580c", [1.3, 1.6, 0], (math.pi, 0, 0), STEEL),
        _p("spring_i", "Valve spring", "Snaps the valve shut again after the camshaft lets go.", "torus", [0.12, 0.03],
           [-0.32, tdc_pin_y + 1.42, 0], "#a1a1aa", [-1.3, 2.2, 0], (PI2, 0, 0), STEEL, "intake"),
        _p("spark", "Spark plug", "Makes a tiny lightning spark that ignites the squeezed mixture.", "cylinder", [0.07, 0.55],
           [0, tdc_pin_y + 1.25, 0], "#eab308", [0, 2.6, 0], (0, 0, 0), {"metalness": 0.6, "roughness": 0.4}),
    ]


def _engine_transforms(theta: float, parts: dict[str, dict]) -> dict[str, dict]:
    """Exact slider-crank kinematics + 4-stroke valve timing for crank angle theta (radians, 0..4π)."""
    cx, cy = CRANK_C
    py = cy + _piston_y(theta)
    pin = (cx + CRANK_R * math.sin(theta), cy + CRANK_R * math.cos(theta))
    phi = math.asin(CRANK_R * math.sin(theta) / ROD_L)  # rod angle from vertical
    piston_base = parts["piston"]["position"][1]
    rod_base = parts["rod"]["position"]
    rod_center = ((pin[0] + 0) / 2, (pin[1] + py) / 2)
    cycle = math.degrees(theta) % 720
    lift_i = VALVE_LIFT * math.sin(math.radians(cycle) / 1) if 0 <= cycle < 180 else 0.0
    lift_e = VALVE_LIFT * math.sin(math.radians(cycle - 540)) if 540 <= cycle < 720 else 0.0
    return {
        "crank": {"rotation": [0, 0, _r(-theta)]},
        "piston": {"position": [0, _r(py + 0.15 - piston_base), 0]},
        "rod": {"position": [_r(rod_center[0] - rod_base[0]), _r(rod_center[1] - rod_base[1]), 0], "rotation": [0, 0, _r(phi)]},
        "intake": {"position": [0, _r(-abs(lift_i)), 0]},
        "exhaust": {"position": [0, _r(-abs(lift_e)), 0]},
    }


def _engine_frames(quality: str, parts_list: list[dict]) -> tuple[list[dict], list[dict]]:
    parts = {p["id"]: p for p in parts_list}
    per = {"low": 6, "medium": 12, "high": 24}[quality]
    cyc = {"low": 72, "medium": 144, "high": 288}[quality]  # frames for one full 4-stroke cycle (720°)
    frames, steps = [], []
    steps.append({"frame": 0, "caption": "One cylinder of a petrol engine",
                  "narration": "This is one cylinder of a four-stroke petrol engine. Let's open it up first."})
    for k in range(1, per + 1):
        frames.append({"focus": "cylinder", "exploded": round(k / per, 3), "cut": None,
                       "caption_parts": ["piston", "rod", "crank", "intake", "exhaust", "spark"]})
    steps.append({"frame": len(frames), "caption": "Back together, cut open", "narration": "Now we put it back together and "
                  "cut it open so you can watch the inside move."})
    for k in range(per):
        frames.append({"focus": None, "exploded": round(1 - (k + 1) / per, 3), "cut": 0.0, "caption_parts": []})
    stroke_names = [("1. Intake", "Intake: the piston moves down and the intake valve opens, sucking in air and fuel.",
                     ["intake", "piston"]),
                    ("2. Compression", "Compression: both valves close and the piston moves up, squeezing the mixture.",
                     ["piston", "head"]),
                    ("3. Power", "Power: the spark plug fires. The burning gas expands and shoves the piston down hard. "
                     "This is the only stroke that makes work.", ["spark", "piston", "rod"]),
                    ("4. Exhaust", "Exhaust: the exhaust valve opens and the piston pushes the burnt gas out.",
                     ["exhaust", "piston"])]
    for c in range(cyc + 1):
        theta = 4 * math.pi * c / cyc
        stroke = min(3, int(math.degrees(theta) // 180))
        if c in (0, cyc // 4, cyc // 2, 3 * cyc // 4):
            name, nar, _ = stroke_names[stroke]
            q = None
            if stroke == 2:
                q = {"prompt": "In which stroke does the engine produce work?", "options": ["Intake", "Compression", "Power",
                     "Exhaust"], "answer_index": 2, "explanation": "Only the power stroke pushes the piston with burning gas."}
            steps.append({"frame": len(frames), "caption": name, "narration": nar, **({"question": q} if q else {})})
        frames.append({"focus": None, "exploded": 0.0, "cut": 0.0, "caption_parts": stroke_names[stroke][2],
                       "transforms": _engine_transforms(theta, parts)})
    steps.append({"frame": len(frames) - 1, "caption": "Two turns per cycle", "narration": "One complete cycle takes two full "
                  "turns of the crankshaft (720 degrees). The piston positions here are computed from the real crank "
                  "geometry."})
    return frames, steps


# ------------------------------------------------------------------ human eye (anatomy, illustrative)
def _eye_parts() -> list[dict]:
    return [
        _p("sclera", "Sclera (white of the eye)", "The tough white outer layer that protects the eye and keeps its shape.",
           "sphere", [1.2], [0, 0, 0], "#f8fafc", [0, 0, -1.6], (0, 0, 0), {"metalness": 0, "roughness": 0.6, "opacity": 0.35}),
        _p("cornea", "Cornea", "The clear dome at the front. It does most of the focusing (bending) of light.", "sphere",
           [0.55], [0, 0, 0.95], "#bae6fd", [0, 0, 1.6], (0, 0, 0), GLASSY),
        _p("iris", "Iris", "The coloured ring. Its muscles make the pupil bigger in dim light and smaller in bright light.",
           "torus", [0.42, 0.1], [0, 0, 1.0], "#7c3aed", [0, 0, 1.2], (0, 0, 0), PLASTIC),
        _p("pupil", "Pupil", "The hole in the middle of the iris that lets light in.", "cylinder", [0.3, 0.02],
           [0, 0, 1.03], "#020617", [0, 0, 1.25], (PI2, 0, 0), {"metalness": 0, "roughness": 1}),
        _p("lens", "Lens", "Fine-tunes the focus. Tiny muscles make it fatter for near objects and thinner for far ones.",
           "sphere", [0.36], [0, 0, 0.65], "#fde68a", [0, 0, 0.7], (0, 0, 0), {"metalness": 0, "roughness": 0.1,
                                                                             "opacity": 0.7}),
        _p("vitreous", "Vitreous humour", "Clear jelly filling the eyeball and keeping it round.", "sphere", [1.08],
           [0, 0, 0], "#e0f2fe", [0, 0, -0.4], (0, 0, 0), {"metalness": 0, "roughness": 0.2, "opacity": 0.15}),
        _p("retina", "Retina", "The light-sensitive layer at the back. Its rods and cones turn light into nerve signals.",
           "torus", [0.75, 0.1], [0, 0, -0.85], "#f43f5e", [0, 0, -2.2], (0, 0, 0), PLASTIC),
        _p("fovea", "Fovea", "A tiny spot on the retina packed with cones, for sharp colour vision (what you look straight at).",
           "sphere", [0.09], [0, 0, -1.12], "#facc15", [0, 0, -2.5], (0, 0, 0), {"metalness": 0, "roughness": 0.4,
                                                                             "emissive": "#713f12"}),
        _p("optic_nerve", "Optic nerve", "A cable of about a million nerve fibres carrying the signals to the brain.",
           "cylinder", [0.22, 1.4], [0.25, 0, -1.75], "#fca5a5", [0.6, 0, -3.4], (PI2, 0, 0), PLASTIC),
        _p("muscle_top", "Eye muscle", "Six muscles like this one move the eye up, down and sideways.", "box",
           [0.3, 0.12, 1.6], [0, 1.15, -0.3], "#b91c1c", [0, 1.4, 0], (0, 0, 0), PLASTIC),
        _p("ray_top", "Light ray", "Light from an object, bent by the cornea and lens…", "cylinder", [0.015, 2.2],
           [0, 0.28, 2.0], "#fde047", [0, 0, 0], (PI2 + 0.12, 0, 0), {"metalness": 0, "roughness": 1, "emissive": "#facc15"}),
        _p("ray_bottom", "Light ray", "…so that the rays meet on the retina, at the fovea.", "cylinder", [0.015, 2.2],
           [0, -0.28, 2.0], "#fde047", [0, 0, 0], (PI2 - 0.12, 0, 0), {"metalness": 0, "roughness": 1, "emissive": "#facc15"}),
    ]


def _eye_frames(quality: str) -> tuple[list[dict], list[dict]]:
    per = {"low": 6, "medium": 12, "high": 24}[quality]
    plan = [("sclera", 0.0, None, "The human eye", "This is a simplified model of the human eye. Click any part.",
             ["sclera", "cornea", "iris", "optic_nerve"]),
            ("cornea", 0.0, 0.0, "Light gets in", "Light passes through the clear cornea, then through the pupil, the hole in "
             "the iris.", ["cornea", "iris", "pupil"]),
            ("lens", 0.0, 0.0, "Focusing", "The cornea does most of the bending; the lens fine-tunes it so the image lands "
             "sharply on the retina.", ["lens", "ray_top", "ray_bottom"]),
            ("retina", 0.0, 0.0, "Turning light into signals", "The retina's rods and cones turn light into electrical "
             "signals. The image is actually upside down; your brain flips it.", ["retina", "fovea"]),
            ("optic_nerve", 1.0, None, "Off to the brain", "The optic nerve carries the signals to the brain, which builds "
             "the picture you see.", ["optic_nerve", "retina", "muscle_top"])]
    frames, steps, prev = [], [], 0.0
    for i, (focus, ex, cut, cap, nar, labels) in enumerate(plan):
        q = None
        if i == 3:
            q = {"prompt": "Which part does MOST of the focusing?", "options": ["Lens", "Cornea", "Retina", "Iris"],
                 "answer_index": 1, "explanation": "The cornea bends light the most; the lens adjusts focus for near/far."}
        steps.append({"frame": len(frames), "caption": cap, "narration": nar, **({"question": q} if q else {})})
        for k in range(1, per + 1):
            frames.append({"focus": focus, "exploded": round(prev + (ex - prev) * k / per, 3), "cut": cut,
                           "caption_parts": labels})
        prev = ex
    return frames, steps


MODELS: dict[str, dict[str, Any]] = {
    "dc_motor": {"title": "DC motor (labeled, exploded, running)", "camera": [4.5, 3.0, 5.0], "cross_section_axis": "z",
                 "parts": _dc_motor_parts, "frames": lambda q, parts: _dc_motor_frames(q)},
    "piston_engine": {"title": "Four-stroke engine (computed piston motion)", "camera": [4.2, 2.2, 5.0],
                      "cross_section_axis": "z", "parts": _engine_parts, "frames": _engine_frames},
    "human_eye": {"title": "Human eye (labeled anatomy)", "camera": [3.6, 1.6, 3.4], "cross_section_axis": "x",
                  "parts": _eye_parts, "frames": lambda q, parts: _eye_frames(q)},
}


def build_model(name: str, quality: str) -> tuple[dict, list[dict], list[dict], str]:
    m = MODELS[name]
    parts = m["parts"]()
    scene = {"parts": parts, "camera": m["camera"], "cross_section_axis": m["cross_section_axis"],
             "environment": "studio", "segments": {"low": 16, "medium": 32, "high": 64}[quality]}
    frames, steps = m["frames"](quality, parts)
    return scene, frames, steps, m["title"]
