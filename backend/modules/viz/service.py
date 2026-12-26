"""Visualization service: route prompt → template (GPT-OSS via schema, else keywords), compute frames, cache in SQLite,
and run optional Blender renders in a background, resource-aware job queue."""
from __future__ import annotations

import asyncio
import ctypes
import re
import hashlib
import json
import os
import shutil
import sys
import time
import uuid
from pathlib import Path
from typing import Any

from app.db import USER_ID, Database, iso, utcnow
from modules.llm.base import LLMError
from modules.viz import templates as T
from modules.viz.sims import ExprError
from modules.viz.trace import build_trace

MAX_FRAMES = 3000
ROUTER_SCHEMA = {
    "type": "object",
    "properties": {"template": {"type": "string"}, "params": {"type": "object"}, "title": {"type": "string"}},
    "required": ["template", "params"],
}
BLENDER_TEMPLATE = Path(__file__).resolve().parent / "blender_scene.py"


NUM_RE = re.compile(r"\d+(?:\.\d+)?")
TRANSLATE_SCHEMA = {
    "type": "object",
    "properties": {"steps": {"type": "array", "items": {"type": "object", "properties": {
        "caption": {"type": "string"}, "narration": {"type": "string"},
        "question": {"type": "string"}, "options": {"type": "array", "items": {"type": "string"}},
        "explanation": {"type": "string"}}, "required": ["caption", "narration"]}}},
    "required": ["steps"],
}
LANG_RULE = {
    "hinglish": "natural friendly Hinglish in Roman letters (Hindi mixed with English, like Indian students talk)",
    "hindi": "simple conversational Hindi in Devanagari script",
}


def _nums(text: str) -> list[str]:
    return sorted(NUM_RE.findall(text or ""))


def validate_translation(orig: list[dict], new: Any) -> list[dict] | None:
    """Accept only a faithful translation: same step count, same numbers in every field, options preserved."""
    if not isinstance(new, dict) or not isinstance(new.get("steps"), list) or len(new["steps"]) != len(orig):
        return None
    out = []
    for o, n in zip(orig, new["steps"]):
        if not isinstance(n, dict):
            return None
        step = dict(o)
        for key in ("caption", "narration"):
            t = str(n.get(key, "")).strip()
            if not t or len(t) > 3 * len(o[key]) + 80 or _nums(t) != _nums(o[key]):
                return None
            step[key] = t
        if "question" in o:
            q = dict(o["question"])
            qt, opts, ex = str(n.get("question", "")).strip(), n.get("options"), str(n.get("explanation", "")).strip()
            if not qt or _nums(qt) != _nums(q["prompt"]) or not isinstance(opts, list) or len(opts) != len(q["options"]):
                return None
            if any(_nums(str(a)) != _nums(b) for a, b in zip(opts, q["options"])):
                return None
            q["prompt"], q["options"] = qt, [str(a).strip()[:200] for a in opts]
            if ex and _nums(ex) == _nums(q["explanation"]):
                q["explanation"] = ex
            step["question"] = q
        out.append(step)
    return out


class VizProblem(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def memory_gb() -> tuple[float, float]:
    """(total, available) physical memory in GB, best effort, no extra dependencies."""
    try:
        if sys.platform == "win32":
            class MS(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            ms = MS()
            ms.dwLength = ctypes.sizeof(MS)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(ms))  # type: ignore[attr-defined]
            return ms.ullTotalPhys / 2**30, ms.ullAvailPhys / 2**30
        info = {}
        with open("/proc/meminfo") as f:
            for line in f:
                k, v = line.split(":", 1)
                info[k] = int(v.split()[0]) / 2**20
        return info.get("MemTotal", 0.0), info.get("MemAvailable", 0.0)
    except Exception:
        return 0.0, 0.0


def find_blender() -> str | None:
    env = os.environ.get("MENTOROS_BLENDER")
    if env and Path(env).is_file():
        return env
    from modules.voice.piper import safe_which
    exe = safe_which("blender")
    if exe:
        return exe
    if sys.platform == "win32":
        base = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Blender Foundation"
        cands = sorted(base.glob("Blender*/blender.exe"), reverse=True) if base.exists() else []
        if cands:
            return str(cands[0])
    return None


class VizService:
    MAX_JOBS = 5

    def __init__(self, db: Database, learning, queue, data_dir: Path):
        self.db = db
        self.learning = learning
        self.queue = queue
        self.dir = data_dir / "viz"
        self.dir.mkdir(exist_ok=True)
        self.jobs: dict[str, dict[str, Any]] = {}
        self.job_queue: asyncio.Queue | None = None
        self.worker: asyncio.Task | None = None
        self.procs: dict[str, asyncio.subprocess.Process] = {}

    # ---------------- catalog / capabilities ----------------
    def templates(self) -> list[dict[str, Any]]:
        return [{"template": t.name, "title": t.title, "engine": t.engine, "accuracy": t.accuracy,
                 "keywords": t.keywords[:6], "param_schema": t.param_schema} for t in T.TEMPLATES.values()]

    def capabilities(self) -> dict[str, Any]:
        total, avail = memory_gb()
        exe = find_blender()
        blender: dict[str, Any] = {"available": bool(exe)}
        if exe:
            blender["version"] = Path(exe).parent.name
        else:
            blender["detail"] = ("Blender isn't installed. 3D models still work interactively; install Blender 4.x "
                                 "(scripts\\install.ps1 -Blender) to render images/videos.")
        rec = "high" if avail >= 12 else "medium" if avail >= 4 else "low"
        if self.queue.busy:
            rec = "low" if rec != "high" else "medium"
        return {"blender": blender, "ffmpeg": bool(shutil.which("ffmpeg")), "recommended_quality": rec,
                "memory_gb": round(total, 1), "available_memory_gb": round(avail, 1)}

    # ---------------- generation ----------------
    async def _route_with_model(self, prompt: str) -> tuple[str, dict] | None:
        msgs = [{"role": "system", "content": "You choose the best visualization template for a learner's request. "
                 "Answer ONLY with JSON {\"template\": name, \"params\": {...}, \"title\": short title}. Use only template "
                 "names and parameter names from this catalog; leave params empty to use defaults; use \"none\" if nothing fits.\n"
                 + T.catalog_for_prompt()},
                {"role": "user", "content": prompt[:500]}]
        try:
            data = await self.learning.generate_json(msgs, ROUTER_SCHEMA, timeout=180)
        except (LLMError, ValueError, asyncio.TimeoutError, json.JSONDecodeError):
            return None
        name = str(data.get("template", "")).strip() if isinstance(data, dict) else ""
        if name not in T.TEMPLATES:
            return None
        params = data.get("params") if isinstance(data.get("params"), dict) else {}
        return name, params

    def _key(self, template: str, params: dict, quality: str) -> str:
        return hashlib.sha256(json.dumps([template, params, quality], sort_keys=True).encode()).hexdigest()[:24]

    def _public(self, row) -> dict[str, Any]:
        data = json.loads(row["data_json"])
        renders = [{"kind": r["kind"], "url": f"/api/viz/{row['id']}/files/{r['file']}", "quality": r["quality"],
                    "created_at": r["created_at"]}
                   for r in self.db.q("SELECT * FROM viz_renders WHERE viz_id=? ORDER BY id", (row["id"],))]
        return {**data, "id": row["id"], "topic": row["topic"], "router": row["router"], "created_at": row["created_at"],
                "renders": renders}

    def _store(self, template: str | None, topic: str, quality: str, params: dict, router: str, data: dict) -> dict:
        key = self._key(template or "text:" + topic, params, quality)
        row = self.db.q1("SELECT * FROM visualizations WHERE cache_key=?", (key,))
        if row:
            return self._public(row)
        vid = "viz_" + uuid.uuid4().hex[:12]
        self.db.x("INSERT INTO visualizations (id,user_id,cache_key,template,topic,quality,params_json,router,data_json,"
                  "created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                  (vid, USER_ID, key, template or "text", topic[:500], quality, json.dumps(params), router, json.dumps(data),
                   iso(utcnow())))
        return self._public(self.db.q1("SELECT * FROM visualizations WHERE id=?", (vid,)))

    def build(self, name: str, params: dict | None, quality: str, topic: str, router: str) -> dict[str, Any]:
        t = T.TEMPLATES[name]
        p = T.validate_params(t, params)
        key = self._key(name, p, quality)
        row = self.db.q1("SELECT * FROM visualizations WHERE cache_key=?", (key,))
        if row:
            return self._public(row)
        try:
            scene, frames, steps = t.build(p, quality)
        except ExprError as e:
            raise VizProblem(422, "invalid_params", f"Can't plot that: {e}")
        frames = frames[:MAX_FRAMES]
        for s in steps:
            s["frame"] = max(0, min(int(s["frame"]), len(frames) - 1)) if frames else 0
        title = t.title
        data = {"template": name, "title": title, "engine": t.engine, "accuracy": t.accuracy,
                "accuracy_note": t.accuracy_note, "quality": quality, "params": p, "param_schema": t.param_schema,
                "scene": scene, "frames": frames, "steps": steps, "fps": t.fps}
        return self._store(name, topic, quality, p, router, data)

    async def generate(self, prompt: str, quality: str, template: str | None, params: dict | None) -> dict[str, Any]:
        prompt = prompt.strip()[:500]
        if template:
            if template not in T.TEMPLATES:
                raise VizProblem(404, "unknown_template", f"Unknown template {template}")
            return self.build(template, params, quality, prompt or template, "keywords")
        name = T.keyword_route(prompt)
        router = "keywords"
        chosen_params: dict = {}
        # Ask GPT-OSS only when it adds something: no clear keyword match, or numbers/values to extract.
        # (A model call costs ~30-60 s on the target laptop; a clear "pendulum" request shouldn't wait for it.)
        if name is None or any(ch.isdigit() for ch in prompt):
            routed = await self._route_with_model(prompt)
            if routed:
                name, chosen_params = routed
                router = "model"
        if name:
            return self.build(name, chosen_params, quality, prompt, router)
        suggestions = ", ".join(t.title for t in list(T.TEMPLATES.values())[:8])
        data = {"template": "text", "title": "No animation yet for this topic", "engine": "text", "accuracy": "illustrative",
                "accuracy_note": "No visualization was generated.", "quality": quality, "params": {}, "param_schema": [],
                "scene": {}, "frames": [], "fps": 1, "fallback_reason": "No matching visualization template.",
                "steps": [{"frame": 0, "caption": "Let's explain it in words",
                           "narration": "I don't have an accurate animation for this topic yet, and I won't make up a "
                                        "picture that might be wrong. Ask me in Tutor chat and I'll explain it step by "
                                        f"step. Topics I can animate now: {suggestions}."}]}
        return self._store(None, prompt, quality, {}, router, data)

    async def translate(self, vid: str, language: str) -> dict[str, Any]:
        v = self.get(vid)
        if language == "english":
            return {"language": "english", "steps": v["steps"], "source": "original", "label": ""}
        if language not in LANG_RULE:
            raise VizProblem(422, "validation_error", "language must be english, hinglish or hindi")
        row = self.db.q1("SELECT data_json FROM visualizations WHERE id=?", (vid,))
        data = json.loads(row["data_json"])
        cached = (data.get("translations") or {}).get(language)
        if cached:
            return {"language": language, "steps": cached, "source": "model", "label": "AI-translated"}
        src = [{"caption": st["caption"], "narration": st["narration"],
                **({"question": st["question"]["prompt"], "options": st["question"]["options"],
                    "explanation": st["question"]["explanation"]} if "question" in st else {})} for st in v["steps"]]
        msgs = [{"role": "system", "content": (
                    "You translate the captions of a computed educational animation. Translate into "
                    f"{LANG_RULE[language]}. Keep EVERY number, symbol and formula exactly as written (digits stay digits). "
                    "Keep programming and science terms (loop, function, array, pointer, velocity, pendulum, CPU, ALU, "
                    "register, neuron) in English letters. Keep the meaning exact; don't add or remove facts. Keep the same "
                    "number of steps and the same number of options in the same order. Reply ONLY with JSON "
                    '{"steps": [{"caption", "narration", "question"?, "options"?, "explanation"?}]}.')},
                {"role": "user", "content": json.dumps({"steps": src}, ensure_ascii=False)}]
        for _ in range(2):
            try:
                out = await self.learning.generate_json(msgs, TRANSLATE_SCHEMA, timeout=300)
            except (LLMError, ValueError, asyncio.TimeoutError, json.JSONDecodeError):
                break
            steps = validate_translation(v["steps"], out)
            if steps:
                data.setdefault("translations", {})[language] = steps
                self.db.x("UPDATE visualizations SET data_json=? WHERE id=?", (json.dumps(data), vid))
                return {"language": language, "steps": steps, "source": "model", "label": "AI-translated"}
        raise VizProblem(503, "translation_unavailable", "Couldn't make a faithful translation right now (numbers or steps "
                         "didn't match). Showing the original English captions.")

    def get(self, vid: str) -> dict[str, Any]:
        row = self.db.q1("SELECT * FROM visualizations WHERE id=? AND user_id=?", (vid, USER_ID))
        if not row:
            raise VizProblem(404, "not_found", "Visualization not found")
        return self._public(row)

    def list(self) -> list[dict[str, Any]]:
        out = []
        for r in self.db.q("SELECT id, template, topic, data_json, created_at FROM visualizations WHERE user_id=? "
                           "ORDER BY created_at DESC, rowid DESC LIMIT 200", (USER_ID,)):
            d = json.loads(r["data_json"])
            out.append({"id": r["id"], "title": d["title"], "template": r["template"], "engine": d["engine"],
                        "created_at": r["created_at"]})
        return out

    def delete(self, vid: str) -> None:
        self.get(vid)
        with self.db.tx() as c:
            c.execute("DELETE FROM viz_renders WHERE viz_id=?", (vid,))
            c.execute("DELETE FROM visualizations WHERE id=?", (vid,))
        shutil.rmtree(self.dir / vid, ignore_errors=True)

    def with_params(self, vid: str, params: dict) -> dict[str, Any]:
        v = self.get(vid)
        if v["template"] not in T.TEMPLATES:
            raise VizProblem(409, "not_adjustable", "This visualization has no adjustable parameters.")
        return self.build(v["template"], {**v["params"], **(params or {})}, v["quality"], v["topic"], v["router"])

    def from_attempt(self, attempt_id: int) -> dict[str, Any]:
        a = self.db.q1("SELECT * FROM attempts WHERE id=? AND user_id=?", (attempt_id, USER_ID))
        if not a:
            raise VizProblem(404, "not_found", "Attempt not found")
        ex = json.loads(self.db.q1("SELECT body_json FROM exercises WHERE id=?", (a["exercise_id"],))["body_json"])
        if ex.get("kind") != "code":
            raise VizProblem(409, "not_code", "Visual traces are available for code exercises.")
        result = json.loads(a["result_json"])
        failing_idx = next((i for i, t in enumerate(result.get("tests", [])) if not t.get("passed")), 0)
        args, expected = ex["tests"][min(failing_idx, len(ex["tests"]) - 1)]
        solved = self.db.q1("SELECT 1 FROM attempts WHERE user_id=? AND exercise_id=? AND correct=1",
                            (USER_ID, a["exercise_id"]))
        reference = ex.get("solution") if solved else None
        scene, frames, steps = build_trace(a["answer"], reference, ex["function_name"], args, expected, ex["title"])
        data = {"template": "trace", "title": f"Your code vs {'a correct solution' if reference else 'the expected result'}: "
                f"{ex['title']}", "engine": "trace", "accuracy": "computed",
                "accuracy_note": "Computed: both traces come from actually running the code in MiniPy.", "quality": "medium",
                "params": {}, "param_schema": [], "scene": scene, "frames": frames, "steps": steps, "fps": 2}
        return self._store(None, f"attempt:{attempt_id}:{bool(reference)}", "medium", {}, "keywords", data)

    # ---------------- Blender render jobs ----------------
    def file_path(self, vid: str, name: str) -> Path:
        self.get(vid)
        p = (self.dir / vid / name).resolve()
        if p.parent != (self.dir / vid).resolve() or not p.is_file():
            raise VizProblem(404, "not_found", "File not found")
        return p

    def start_render(self, vid: str, quality: str, kind: str) -> dict[str, Any]:
        v = self.get(vid)
        if v["engine"] != "model3d":
            raise VizProblem(409, "not_renderable", "Blender rendering is available for 3D models.")
        if not find_blender():
            raise VizProblem(503, "blender_unavailable", self.capabilities()["blender"]["detail"])
        if sum(j["status"] in ("queued", "running") for j in self.jobs.values()) >= self.MAX_JOBS:
            raise VizProblem(429, "busy", f"{self.MAX_JOBS} renders are already waiting. Let one finish or cancel one first.")
        jid = "job_" + uuid.uuid4().hex[:10]
        job = {"id": jid, "viz_id": vid, "status": "queued", "progress": 0.0, "message": "Waiting to start…",
               "quality": quality, "kind": kind}
        self.jobs[jid] = job
        for old in [k for k, j in self.jobs.items() if j["status"] in ("done", "failed", "cancelled")][:-50]:
            del self.jobs[old]
        if self.job_queue is None:
            self.job_queue = asyncio.Queue()
        if self.worker is None or self.worker.done():
            self.worker = asyncio.create_task(self._work())
        self.job_queue.put_nowait(jid)
        return self.public_job(job)

    def public_job(self, job: dict) -> dict[str, Any]:
        out = {k: job[k] for k in ("id", "viz_id", "status", "progress", "message")}
        if job.get("render"):
            out["render"] = job["render"]
        return out

    def job(self, jid: str) -> dict[str, Any]:
        if jid not in self.jobs:
            raise VizProblem(404, "not_found", "Job not found")
        return self.public_job(self.jobs[jid])

    def cancel_job(self, jid: str) -> bool:
        job = self.jobs.get(jid)
        if not job or job["status"] in ("done", "failed", "cancelled"):
            return False
        job["status"] = "cancelled"
        job["message"] = "Cancelled"
        proc = self.procs.get(jid)
        if proc and proc.returncode is None:
            proc.kill()
        return True

    async def _work(self) -> None:
        assert self.job_queue is not None
        while True:
            jid = await self.job_queue.get()
            job = self.jobs.get(jid)
            if not job or job["status"] == "cancelled":
                continue
            # resource guard: never render while the LLM is generating or memory is tight
            waited = 0
            while True:
                _, avail = memory_gb()
                if job["status"] == "cancelled":
                    break
                if not self.queue.busy and (avail == 0.0 or avail >= 2.5):
                    break
                job["message"] = ("Waiting for the AI to finish so your laptop stays responsive…" if self.queue.busy
                                  else f"Waiting for free memory ({avail:.1f} GB available)…")
                await asyncio.sleep(1.0)
                waited += 1
                if waited > 1800:
                    job["status"], job["message"] = "failed", "Timed out waiting for resources."
                    break
            if job["status"] == "cancelled":
                continue
            if job["status"] != "failed":
                try:
                    await self._render(job)
                except Exception as e:  # never kill the worker
                    job["status"], job["message"] = "failed", f"Render failed: {str(e)[:200]}"
            if job["status"] == "failed":
                self._keep_failed(job)

    # A render that failed is kept until it is retried or dismissed, also over a restart.
    def _keep_failed(self, job: dict) -> None:
        self.db.x("INSERT OR REPLACE INTO failed_jobs (id,kind,target,params_json,reason,failed_at) VALUES (?,?,?,?,?,?)",
                  (job["id"], "render", job["viz_id"], json.dumps({"quality": job["quality"], "kind": job["kind"]}), job["message"][:300], iso(utcnow())))
        self.db.x("DELETE FROM failed_jobs WHERE id NOT IN (SELECT id FROM failed_jobs ORDER BY failed_at DESC LIMIT 50)")

    def failed_jobs(self) -> list[dict[str, Any]]:
        return [{"id": r["id"], "viz_id": r["target"], "reason": r["reason"], "failed_at": r["failed_at"], **json.loads(r["params_json"])}
                for r in self.db.q("SELECT * FROM failed_jobs ORDER BY failed_at DESC")]

    def retry_failed(self, jid: str) -> dict[str, Any]:
        r = self.db.q1("SELECT * FROM failed_jobs WHERE id=?", (jid,))
        if not r:
            raise VizProblem(404, "not_found", "That failed job doesn't exist.")
        job = self.start_render(r["target"], **json.loads(r["params_json"]))
        self.db.x("DELETE FROM failed_jobs WHERE id=?", (jid,))
        return job

    def dismiss_failed(self, jid: str) -> None:
        self.db.x("DELETE FROM failed_jobs WHERE id=?", (jid,))

    async def close(self) -> None:
        if self.worker:
            self.worker.cancel()
        for p in list(self.procs.values()):
            if p.returncode is None:
                p.kill()

    async def _render(self, job: dict) -> None:
        exe = find_blender()
        v = self.get(job["viz_id"])
        out_dir = self.dir / v["id"]
        out_dir.mkdir(parents=True, exist_ok=True)
        spec = {"parts": v["scene"]["parts"], "camera": v["scene"]["camera"], "quality": job["quality"],
                "kind": job["kind"], "title": v["title"]}
        spec_path = out_dir / f"{job['id']}.json"
        spec_path.write_text(json.dumps(spec))
        stamp = time.strftime("%Y%m%d-%H%M%S")
        out_name = f"render-{job['quality']}-{stamp}.{'png' if job['kind'] == 'png' else 'mp4'}"
        threads = str(max(1, (os.cpu_count() or 2) // 2))
        cmd = [exe, "--background", "--factory-startup", "-noaudio", "--threads", threads, "--python-exit-code", "1",
               "--python", str(BLENDER_TEMPLATE), "--", str(spec_path), str(out_dir / out_name)]
        kwargs: dict[str, Any] = {"stdout": asyncio.subprocess.PIPE, "stderr": asyncio.subprocess.STDOUT,
                                  "cwd": str(out_dir)}
        if sys.platform == "win32":
            kwargs["creationflags"] = 0x00004000 | 0x08000000  # BELOW_NORMAL_PRIORITY_CLASS | CREATE_NO_WINDOW
        else:
            kwargs["preexec_fn"] = lambda: os.nice(10)
        job["status"], job["message"] = "running", "Starting Blender…"
        proc = await asyncio.create_subprocess_exec(*cmd, **kwargs)
        self.procs[job["id"]] = proc
        timeout = {"low": 180, "medium": 300, "high": 2400}[job["quality"]] * (3 if job["kind"] == "mp4" else 1)
        t0 = time.monotonic()
        tail: list[str] = []
        try:
            assert proc.stdout is not None
            while True:
                left = timeout - (time.monotonic() - t0)
                if left <= 0:
                    proc.kill()
                    job["status"], job["message"] = "failed", "Render timed out (try low quality)."
                    return
                try:
                    line = await asyncio.wait_for(proc.stdout.readline(), timeout=left)
                except asyncio.TimeoutError:
                    continue
                if not line:
                    break
                s = line.decode("utf-8", "replace").strip()
                tail = (tail + [s])[-8:]
                if s.startswith("MENTOROS_PROGRESS "):
                    try:
                        job["progress"] = max(0.0, min(1.0, float(s.split()[1])))
                        job["message"] = " ".join(s.split()[2:]) or "Rendering…"
                    except ValueError:
                        pass
            await proc.wait()
        finally:
            self.procs.pop(job["id"], None)
            spec_path.unlink(missing_ok=True)
        if job["status"] == "cancelled":
            (out_dir / out_name).unlink(missing_ok=True)
            return
        if proc.returncode != 0 or not (out_dir / out_name).exists():
            job["status"], job["message"] = "failed", "Blender failed: " + " | ".join(tail)[-300:]
            return
        now = iso(utcnow())
        self.db.x("INSERT INTO viz_renders (viz_id,kind,quality,file,created_at) VALUES (?,?,?,?,?)",
                  (v["id"], job["kind"], job["quality"], out_name, now))
        job["status"], job["progress"], job["message"] = "done", 1.0, "Done"
        job["render"] = {"kind": job["kind"], "url": f"/api/viz/{v['id']}/files/{out_name}", "quality": job["quality"],
                         "created_at": now}
