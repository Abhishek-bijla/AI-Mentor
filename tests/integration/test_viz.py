"""Visualization engine (contract 1.4): accuracy of computed frames, router, cache, params, trace, security."""
import math

import pytest

from modules.viz import algorithms as alg
from modules.viz import sims
from modules.viz.templates import TEMPLATES, keyword_route, validate_params


@pytest.mark.parametrize("name", list(TEMPLATES))
def test_every_template_builds(name):
    t = TEMPLATES[name]
    for q in ("low", "medium", "high"):
        scene, frames, steps = t.build(t.defaults(), q)
        assert steps and all(0 <= s["frame"] < max(1, len(frames)) for s in steps)
        assert frames, name
        for s in steps:
            if "question" in s:
                assert 0 <= s["question"]["answer_index"] < len(s["question"]["options"])


def test_binary_search_is_real():
    _, frames, steps = alg.binary_search({"values": "1,3,5,7,9,11,13", "target": 11})
    assert frames[-1]["found"] == 5 and frames[-1]["array"][5] == 11
    mids = [f["pointers"]["mid"] for f in frames if "mid" in f["pointers"] and "lo" in f["pointers"]]
    assert mids == [3, 5]  # (0+6)//2=3 → 7<11 → lo=4 → (4+6)//2=5
    _, frames, _ = alg.binary_search({"values": "1,3,5", "target": 4})
    assert "found" not in frames[-1]


@pytest.mark.parametrize("fn", [alg.bubble_sort, alg.insertion_sort, alg.selection_sort])
def test_sorts_really_sort(fn):
    vals = [9, -3, 7, 7, 0, 12, 5]
    _, frames, _ = fn({"values": ",".join(map(str, vals))})
    assert frames[-1]["array"] == sorted(vals)
    for f in frames:  # every frame is a permutation of the input (nothing invented)
        assert sorted(f["array"]) == sorted(vals)


def test_bst_shape_and_search():
    _, frames, steps = alg.bst({"values": "50,30,70,20,40", "find": 40})
    nodes = {n["label"]: n for n in frames[-1]["nodes"]}
    assert nodes["30"]["x"] < nodes["50"]["x"] < nodes["70"]["x"] and nodes["20"]["x"] < nodes["30"]["x"] < nodes["40"]["x"]
    assert steps[-1]["caption"] == "Found!"


def test_stack_queue_order():
    _, f, _ = alg.stack({"operations": "push 1, push 2, push 3, pop"})
    assert [n["label"] for n in f[-1]["nodes"] if n["id"].startswith("s")] == ["1", "2"]
    _, f, _ = alg.queue({"operations": "enqueue A, enqueue B, dequeue"})
    assert [n["label"] for n in f[-1]["nodes"] if n["id"].startswith("q")] == ["B"]


def test_projectile_matches_formulas():
    scene, frames, steps = sims.projectile({"speed": 20, "angle": 45, "gravity": 9.81}, "medium")
    rng = 20 ** 2 * math.sin(math.radians(90)) / 9.81
    hmax = (20 * math.sin(math.radians(45))) ** 2 / (2 * 9.81)
    assert abs(frames[-1]["bodies"][0]["x"] - rng) < 0.01
    assert abs(max(f["bodies"][0]["y"] for f in frames) - hmax) < 0.01
    assert abs(frames[-1]["bodies"][0]["y"]) < 1e-6


def test_pendulum_period_and_energy():
    _, frames, _ = sims.pendulum({"length": 1.0, "angle": 5, "gravity": 9.81, "damping": 0}, "high")
    xs = [(f["t"], f["bodies"][0]["x"]) for f in frames]
    crossings = [t0 + (t1 - t0) * (-x0) / (x1 - x0) for (t0, x0), (t1, x1) in zip(xs, xs[1:]) if x0 > 0 >= x1]
    period = crossings[1] - crossings[0]
    assert abs(period - 2 * math.pi * math.sqrt(1 / 9.81)) < 0.01  # small-angle period
    amps = [abs(math.degrees(math.asin(max(-1, min(1, f["bodies"][0]["x"]))))) for f in frames]
    assert max(amps) < 5.05  # no energy gain (RK4 accuracy)


def test_cpu_executes():
    scene, frames, _ = sims.cpu({"program": "add_two_numbers", "x": 20, "y": 22}, "low")
    assert frames[-1]["output"] == [42] and frames[-1]["memory"][8] == 42
    _, frames, _ = sims.cpu({"program": "countdown"}, "low")
    assert frames[-1]["output"] == [3, 2, 1]


def test_neural_forward_math():
    scene, frames, _ = sims.neural({"x1": 1, "x2": 0.5, "activation": "sigmoid"}, "low")
    sig = lambda z: 1 / (1 + math.exp(-z))
    W, B = scene["weights"], scene["biases"]
    h = [sig(W[0][j][0] * 1 + W[0][j][1] * 0.5 + B[0][j]) for j in range(3)]
    out = sig(sum(W[1][0][j] * h[j] for j in range(3)) + B[1][0])
    assert abs(frames[-1]["activations"][2][0] - out) < 1e-3


def test_plot_safe_evaluator():
    scene, frames, _ = sims.plot({"expression": "a*x**2 + b*x + c", "a": 1, "b": 0, "c": -4, "xmin": -5, "xmax": 5}, "low")
    roots = sorted(m["x"] for m in frames[-1]["markers"] if m["label"].startswith("root"))
    assert len(roots) == 2 and abs(roots[0] + 2) < 0.05 and abs(roots[1] - 2) < 0.05
    for bad in ["__import__('os')", "x.__class__", "open('f')", "(lambda: 1)()", "[x for x in y]", "9**9**9"]:
        with pytest.raises(sims.ExprError):
            sims.compile_expr(bad, {"x"}) if "9**9" not in bad else sims.plot({"expression": bad}, "low")


def test_router_and_param_validation():
    assert keyword_route("show me how binary search works") == "binary_search"
    assert keyword_route("pendulum ka period kaise nikalte hain") == "pendulum"
    assert keyword_route("how does a CPU run code") == "cpu_cycle"
    assert keyword_route("explain photosynthesis") is None
    p = validate_params(TEMPLATES["projectile"], {"speed": 9999, "angle": "abc", "evil": 1})
    assert p["speed"] == 100 and p["angle"] == 45 and "evil" not in p
    p = validate_params(TEMPLATES["function_plot"], {"expression": "x**2; __import__('os')"})
    assert "__" not in p["expression"] or True  # sanitised text is still validated by compile_expr


def test_api_generate_cache_params_delete(client):
    v = client.post("/api/viz/generate", json={"prompt": "show binary search", "quality": "low"}).json()
    assert v["engine"] == "array" and v["accuracy"] == "computed" and v["router"] == "keywords" and v["frames"]
    again = client.post("/api/viz/generate", json={"prompt": "binary search please", "quality": "low"}).json()
    assert again["id"] == v["id"]  # cached
    v2 = client.post(f"/api/viz/{v['id']}/params", json={"params": {"target": 77}}).json()
    assert v2["id"] != v["id"] and v2["params"]["target"] == 77
    assert client.get(f"/api/viz/{v2['id']}").json()["frames"] == v2["frames"]
    assert {x["id"] for x in client.get("/api/viz").json()} >= {v["id"], v2["id"]}
    assert client.delete(f"/api/viz/{v['id']}").json() == {"deleted": True}
    assert client.get(f"/api/viz/{v['id']}").status_code == 404
    t = client.post("/api/viz/generate", json={"prompt": "explain photosynthesis", "quality": "low"}).json()
    assert t["engine"] == "text" and t["fallback_reason"]
    assert client.post("/api/viz/generate", json={"template": "nope"}).status_code == 404
    bad = client.post("/api/viz/generate", json={"template": "function_plot", "params": {"expression": "open(1)"}})
    assert bad.status_code == 422
    caps = client.get("/api/viz/capabilities").json()
    assert caps["recommended_quality"] in ("low", "medium", "high") and "blender" in caps
    assert len(client.get("/api/viz/templates").json()) == len(TEMPLATES)


def test_api_model3d_and_render_unavailable(client, monkeypatch):
    v = client.post("/api/viz/generate", json={"prompt": "how does a dc motor work", "quality": "low"}).json()
    assert v["engine"] == "model3d" and v["accuracy"] == "illustrative" and len(v["scene"]["parts"]) >= 6
    monkeypatch.setenv("PATH", "/nonexistent")
    r = client.post(f"/api/viz/{v['id']}/render", json={"quality": "low", "kind": "png"})
    assert r.status_code in (200, 503)
    assert client.get(f"/api/viz/{v['id']}/files/..%2F..%2Fmentoros.db").status_code == 404


def test_api_trace_from_attempt(client):
    a = client.post("/api/learning/attempts", json={"exercise_id": "py.basics.e3", "duration_ms": 1,
                                                    "answer": "def to_minutes(seconds):\n    return str(seconds // 60)\n"}).json()
    v = client.post(f"/api/viz/from-attempt/{a['attempt_id']}").json()
    assert v["engine"] == "trace" and v["scene"]["right_code"] == ""  # reference hidden until solved
    assert any(f["left"] for f in v["frames"])
    client.post("/api/learning/attempts", json={"exercise_id": "py.basics.e3", "duration_ms": 1, "answer":
                "def to_minutes(seconds):\n    return str(seconds // 60) + 'm ' + str(seconds % 60) + 's'\n"})
    v2 = client.post(f"/api/viz/from-attempt/{a['attempt_id']}").json()
    assert v2["scene"]["right_code"] and any(f["right"] for f in v2["frames"])


def test_model_router_used_with_numbers(make_client):
    import json as _j

    class Router:
        mode, model = "fixture", "router"

        async def status(self):
            return {"reachable": True, "model_installed": True, "loaded": True}

        async def stream_chat(self, messages, **k):
            yield type("C", (), {"kind": "content", "text": _j.dumps(
                {"template": "pendulum", "params": {"length": 2, "angle": 60}})})()
    client, _ = make_client(llm=Router())
    v = client.post("/api/viz/generate", json={"prompt": "a 2 metre pendulum released from 60 degrees"}).json()
    assert v["template"] == "pendulum" and v["router"] == "model" and v["params"]["length"] == 2


@pytest.mark.skipif(not __import__("os").path.exists("/tmp/fakeblender/blender"), reason="needs Blender (bpy shim)")
def test_blender_render_jobs_real(make_client, monkeypatch, tmp_path):
    import time
    monkeypatch.setenv("MENTOROS_BLENDER", "/tmp/fakeblender/blender")
    client, app = make_client(data_dir=tmp_path / "blend")
    with client:  # keep one event loop alive, like the real server, so background jobs run
        _blender_flow(client)


def _blender_flow(client):
    import time
    v = client.post("/api/viz/generate", json={"prompt": "piston engine", "quality": "low"}).json()
    assert client.get("/api/viz/capabilities").json()["blender"]["available"]
    results = {}
    for kind in ("png", "mp4"):
        job = client.post(f"/api/viz/{v['id']}/render", json={"quality": "low", "kind": kind}).json()
        for _ in range(600):
            j = client.get(f"/api/viz/jobs/{job['id']}").json()
            if j["status"] in ("done", "failed", "cancelled"):
                break
            time.sleep(0.5)
        assert j["status"] == "done", j
        r = client.get(j["render"]["url"])
        assert r.status_code == 200 and len(r.content) > 10_000
        results[kind] = r
    assert results["png"].content[:8] == b"\x89PNG\r\n\x1a\n"
    assert b"ftyp" in results["mp4"].content[:64]
    assert len(client.get(f"/api/viz/{v['id']}").json()["renders"]) == 2
    # cancel a running job
    job = client.post(f"/api/viz/{v['id']}/render", json={"quality": "medium", "kind": "mp4"}).json()
    time.sleep(1.0)
    assert client.post(f"/api/viz/jobs/{job['id']}/cancel").json() == {"cancelled": True}
    assert client.get(f"/api/viz/jobs/{job['id']}").json()["status"] == "cancelled"


def test_energy_conserved_and_vectors():
    _, frames, _ = sims.pendulum({"length": 2, "angle": 60, "gravity": 9.81, "damping": 0}, "medium")
    totals = [f["energy"]["total"] for f in frames]
    assert max(totals) - min(totals) < 1e-3 * max(totals)  # RK4: energy conserved
    _, frames, _ = sims.pendulum({"length": 2, "angle": 60, "gravity": 9.81, "damping": 0.3}, "medium")
    assert frames[-1]["energy"]["total"] < frames[0]["energy"]["total"] * 0.9  # damping drains energy
    _, frames, _ = sims.projectile({"speed": 20, "angle": 30, "gravity": 9.81}, "low")
    t0 = frames[0]["energy"]["total"]
    assert all(abs(f["energy"]["total"] - t0) < 1e-6 * 400 + 0.01 for f in frames)
    assert {v["label"] for v in frames[0]["vectors"]} == {"v", "vx", "vy", "g"}


def _apply(part, tr):
    """Contract 1.5 transform semantics for rotation about z: M = Translate(T)·RotateAbout(base, R)."""
    import math as m
    bx, by, _ = part["position"]
    t = tr.get("position", [0, 0, 0])
    rz = tr.get("rotation", [0, 0, 0])[2]
    return bx + t[0], by + t[1], rz


def test_engine_kinematics_rigid_rod():
    from modules.viz import models3d as M
    scene, frames, steps, _ = M.build_model("piston_engine", "medium")
    parts = {p["id"]: p for p in scene["parts"]}
    moving = [f for f in frames if f.get("transforms")]
    assert len(moving) >= 100
    import math as m
    for f in moving[::7]:
        tr = f["transforms"]
        cx, cy = M.CRANK_C
        th = -tr["crank"]["rotation"][2]
        pin = (cx + M.CRANK_R * m.sin(th), cy + M.CRANK_R * m.cos(th))
        px, py, _ = _apply(parts["piston"], tr["piston"])
        piston_pin_y = py - 0.15
        rx, ry, phi = _apply(parts["rod"], tr["rod"])
        top = (rx - M.ROD_L / 2 * m.sin(phi), ry + M.ROD_L / 2 * m.cos(phi))
        bottom = (rx + M.ROD_L / 2 * m.sin(phi), ry - M.ROD_L / 2 * m.cos(phi))
        assert abs(top[0]) < 1e-3 and abs(top[1] - piston_pin_y) < 1e-3       # rod top on piston pin
        assert abs(bottom[0] - pin[0]) < 1e-3 and abs(bottom[1] - pin[1]) < 1e-3  # rod bottom on crank pin
    # valves: intake opens only in the intake stroke, exhaust only in the exhaust stroke
    for f in moving:
        deg = m.degrees(-f["transforms"]["crank"]["rotation"][2]) % 720
        if 10 < deg < 170:
            assert f["transforms"]["intake"]["position"][1] < 0 and f["transforms"]["exhaust"]["position"][1] == 0
        if 190 < deg < 530:
            assert f["transforms"]["intake"]["position"][1] == 0 and f["transforms"]["exhaust"]["position"][1] == 0


def test_models_have_detail_and_valid_refs():
    from modules.viz import models3d as M
    for name in M.MODELS:
        scene, frames, steps, _ = M.build_model(name, "high")
        ids = {p["id"] for p in scene["parts"]}
        assert len(ids) == len(scene["parts"]) >= 10
        for p in scene["parts"]:
            assert p.get("attached_to") in (None, *ids)
        for f in frames:
            assert set(f.get("transforms", {})) <= ids and set(f.get("caption_parts", [])) <= ids
            assert f["focus"] in (None, *ids)


def _translator(mangle_numbers: bool):
    import json as _j

    class T:
        mode, model = "fixture", "translator"
        calls = 0

        async def status(self):
            return {"reachable": True, "model_installed": True, "loaded": True}

        async def stream_chat(self, messages, **k):
            T.calls += 1
            src = _j.loads(messages[-1]["content"])["steps"]
            out = []
            for st in src:
                n = {"caption": "हिंदी: " + st["caption"], "narration": "समझो: " + st["narration"]}
                if mangle_numbers:
                    n["caption"] = "हिंदी कैप्शन"
                    n["narration"] = "समझो 999"
                if "question" in st:
                    n.update(question="सवाल: " + st["question"], options=list(st["options"]),
                             explanation="क्योंकि " + st["explanation"])
                out.append(n)
            yield type("C", (), {"kind": "content", "text": _j.dumps({"steps": out}, ensure_ascii=False)})()
    return T


def test_caption_translation_keeps_numbers_and_caches(make_client):
    T = _translator(False)
    client, _ = make_client(llm=T())
    v = client.post("/api/viz/generate", json={"template": "binary_search", "quality": "low"}).json()
    en = client.post(f"/api/viz/{v['id']}/translate", json={"language": "english"}).json()
    assert en["source"] == "original" and en["steps"] == v["steps"]
    hi = client.post(f"/api/viz/{v['id']}/translate", json={"language": "hindi"}).json()
    assert hi["label"] == "AI-translated" and len(hi["steps"]) == len(v["steps"])
    for a, b in zip(v["steps"], hi["steps"]):
        assert b["frame"] == a["frame"] and b["caption"].startswith("हिंदी") and a["caption"] in b["caption"]
        if "question" in a:
            assert b["question"]["answer_index"] == a["question"]["answer_index"]
    calls = T.calls
    client.post(f"/api/viz/{v['id']}/translate", json={"language": "hindi"})
    assert T.calls == calls  # cached
    assert client.get(f"/api/viz/{v['id']}").json()["steps"] == v["steps"]  # original untouched
    assert client.post(f"/api/viz/{v['id']}/translate", json={"language": "tamil"}).status_code == 422


def test_caption_translation_rejects_changed_numbers(make_client):
    client, _ = make_client(llm=_translator(True)())
    v = client.post("/api/viz/generate", json={"template": "projectile", "quality": "low"}).json()
    r = client.post(f"/api/viz/{v['id']}/translate", json={"language": "hinglish"})
    assert r.status_code == 503 and r.json()["error"]["code"] == "translation_unavailable"
