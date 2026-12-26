"""Learning workflows: lessons, hints, attempts (deterministic grading → evidence → XP), reviews,
generated practice, and schema-validated LLM feedback."""
from __future__ import annotations

import asyncio
import json
import random
import re
import uuid
from typing import Any

from pydantic import BaseModel, ValidationError

from app.db import USER_ID, Database, iso, parse_iso, utcnow
from modules.game import engine
from modules.llm.base import GenerationQueue, LLMError
from modules.minipy.interpreter import run as minipy_run
from modules.tutor import prompts
from modules.tutor.grading import ERROR_PREREQ, grade


class ApiProblem(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


DEFAULT_CHARACTER = {
    "name": "Aiko", "personality": "calm_friend", "hair_style": "long", "hair_color": "#2b2d42",
    "eye_color": "#4f7cff", "skin_tone": "#f6d7c3", "outfit_color": "#4f46e5", "accessory": "none",
}


class FeedbackModel(BaseModel):
    summary: str
    misconception: str
    next_step: str
    encouragement: str


def extract_json(text: str) -> Any:
    text = text.strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        raise ValueError("no JSON object in model output")
    return json.loads(m.group(0))


class Learning:
    def __init__(self, db: Database, llm, queue: GenerationQueue):
        self.db = db
        self.llm = llm
        self.queue = queue

    # ---------------- settings ----------------
    def settings(self) -> dict[str, Any]:
        return {
            "explanation_style": self.db.get_setting("explanation_style", "simple"),
            "num_ctx": self.db.get_setting("num_ctx", 4096),
            "think_level": self.db.get_setting("think_level", "low"),
            "tts_enabled": self.db.get_setting("tts_enabled", True),
            "learner_name": self.db.get_setting("learner_name", ""),
            "voice_engine": self.db.get_setting("voice_engine", "auto"),
            "voice_id": self.db.get_setting("voice_id", ""),
            "voice_preset": self.db.get_setting("voice_preset", "calm_friend"),
            "voice_rate": self.db.get_setting("voice_rate", 0.9),
            "voice_pitch": self.db.get_setting("voice_pitch", 1.0),
            "character": {**DEFAULT_CHARACTER, **self.db.get_setting("character", {})},
            "language": self.db.get_setting("language", "auto"),
            "low_memory": self.db.get_setting("low_memory", False),
        }

    def context_size(self) -> int:
        """Low-memory mode caps the context, frees the model a minute after use and skips voice warm-up."""
        n = int(self.db.get_setting("num_ctx", 4096))
        return min(n, 3072) if self.db.get_setting("low_memory", False) else n

    def keep_alive(self) -> str:
        return "1m" if self.db.get_setting("low_memory", False) else "30m"

    # ---------------- exercises ----------------
    def _exercise(self, exercise_id: str) -> tuple[dict, Any]:
        row = self.db.q1("SELECT * FROM exercises WHERE id=?", (exercise_id,))
        if not row:
            raise ApiProblem(404, "not_found", f"Exercise {exercise_id} not found")
        return json.loads(row["body_json"]), row

    def public_exercise(self, body: dict, row) -> dict[str, Any]:
        hints = self.db.q1("SELECT used FROM hint_usage WHERE user_id=? AND exercise_id=?", (USER_ID, row["id"]))
        stats = self.db.q1("SELECT COUNT(*) n, COALESCE(MAX(correct),0) solved FROM attempts WHERE user_id=? AND exercise_id=?",
                           (USER_ID, row["id"]))
        curated = row["source"] == "curated"
        out: dict[str, Any] = {
            "id": row["id"], "skill_id": row["skill_id"], "title": body["title"], "kind": row["kind"],
            "difficulty": row["difficulty"], "prompt": body["prompt"], "hints_total": len(body.get("hints", [])),
            "hints_used": hints["used"] if hints else 0, "solved": bool(stats["solved"]), "attempts": stats["n"],
            "is_transfer": bool(row["is_transfer"]), "source": row["source"],
            "xp_value": engine.XP[row["difficulty"]] if curated and not row["is_review"] else 0,
        }
        if row["kind"] == "code":
            out["starter_code"] = body.get("starter_code", "")
            out["function_name"] = body["function_name"]
        if row["kind"] == "predict_output":
            out["code"] = body["code"]
        if row["kind"] == "mcq":
            out["options"] = body["options"]
        return out

    def _require_unlocked(self, skill_id: str) -> dict:
        try:
            s = engine.skill_summary(self.db, skill_id)
        except KeyError:
            raise ApiProblem(404, "not_found", f"Skill {skill_id} not found")
        if s["state"] == "locked":
            raise ApiProblem(403, "skill_locked", "This skill is locked. Reach 'proficient' in its prerequisites first: "
                             + ", ".join(s["prerequisites"]))
        return s

    def lesson(self, skill_id: str) -> dict[str, Any]:
        self._require_unlocked(skill_id)
        les = self.db.q1("SELECT body_json FROM lessons WHERE skill_id=?", (skill_id,))
        body = json.loads(les["body_json"])
        rows = self.db.q("SELECT * FROM exercises WHERE skill_id=? AND source='curated' AND is_review=0 ORDER BY sort_order",
                         (skill_id,))
        return {"skill_id": skill_id, "title": body["title"], "analogy": body["analogy"],
                "explanation": body["explanation"], "worked_example": body["worked_example"],
                "exercises": [self.public_exercise(json.loads(r["body_json"]), r) for r in rows]}

    def hint(self, exercise_id: str) -> dict[str, Any]:
        body, row = self._exercise(exercise_id)
        self._require_unlocked(row["skill_id"])
        hints = body.get("hints", [])
        with self.db.tx() as c:
            r = c.execute("SELECT used FROM hint_usage WHERE user_id=? AND exercise_id=?", (USER_ID, exercise_id)).fetchone()
            used = r["used"] if r else 0
            if used < len(hints):
                used += 1
                c.execute("INSERT INTO hint_usage VALUES (?,?,?,?) ON CONFLICT(user_id,exercise_id) DO UPDATE SET "
                          "used=excluded.used, updated_at=excluded.updated_at", (USER_ID, exercise_id, used, iso(utcnow())))
        return {"exercise_id": exercise_id, "hint_index": used, "hints_total": len(hints),
                "hint": hints[used - 1] if used else "No hints for this exercise.", "exhausted": used >= len(hints)}

    def mark_aided(self, exercise_id: str) -> None:
        """Chatting about an exercise counts as one level of aid."""
        if not self.db.q1("SELECT 1 FROM exercises WHERE id=?", (exercise_id,)):
            return
        self.db.x("INSERT INTO hint_usage VALUES (?,?,1,?) ON CONFLICT(user_id,exercise_id) DO UPDATE SET "
                  "used=MAX(used,1), updated_at=excluded.updated_at", (USER_ID, exercise_id, iso(utcnow())))

    # ---------------- attempts ----------------
    def _diagnose(self, c, g, skill_id: str) -> dict[str, Any]:
        diag = {"category": g.category, "detail": g.detail}
        if g.line:
            diag["line"] = g.line
        if g.confirm_question:
            diag["confirm_question"] = g.confirm_question
        if g.category in ("none", "inefficiency"):
            return diag
        prereqs = engine.prerequisites(c)
        mapped = ERROR_PREREQ.get(g.error_name or "")
        if mapped and mapped != skill_id and mapped in engine.ancestors(skill_id, prereqs):
            name = c.execute("SELECT name FROM skills WHERE id=?", (mapped,)).fetchone()["name"]
            diag["category"] = "prerequisite"
            diag["detail"] = f"{g.detail} This usually comes from the earlier skill '{name}'. A quick review of it may help."
        recent = c.execute("SELECT category FROM error_events WHERE user_id=? AND skill_id=? ORDER BY id DESC LIMIT 10",
                           (USER_ID, skill_id)).fetchall()
        same = sum(1 for r in recent if r["category"] in (g.category, diag["category"]))
        if same >= 2:
            diag["category"] = "repeated"
            diag["detail"] = f"This is the same kind of mistake ({g.category}) {same + 1} times recently. " + diag["detail"]
        return diag

    def attempt(self, exercise_id: str, answer: str, duration_ms: int, *, context: str = "lesson",
                review_id: int | None = None) -> dict[str, Any]:
        body, row = self._exercise(exercise_id)
        skill_id = row["skill_id"]
        self._require_unlocked(skill_id)
        if row["is_review"] and context != "review":
            raise ApiProblem(409, "review_only", "This exercise is reserved for spaced review.")
        if len(answer) > 20_000:
            raise ApiProblem(422, "validation_error", "Answer is too long.")
        duration_ms = max(0, min(int(duration_ms), 3 * 3600 * 1000))
        g = grade(body, answer, reference_steps=body.get("reference_steps"))
        curated = row["source"] == "curated"
        xp_events: list[dict] = []
        review_due = None
        with self.db.tx() as c:
            hu = c.execute("SELECT used FROM hint_usage WHERE user_id=? AND exercise_id=?", (USER_ID, exercise_id)).fetchone()
            aid = hu["used"] if hu else 0
            prior = c.execute("SELECT COUNT(*) n, COALESCE(SUM(1-correct),0) fails FROM attempts WHERE user_id=? AND exercise_id=?",
                              (USER_ID, exercise_id)).fetchone()
            first = prior["n"] == 0 if context != "review" else True
            diag = self._diagnose(c, g, skill_id)
            result = {"tests": g.tests, "diagnosis": diag, "output": g.output, "steps": g.steps}
            cur = c.execute(
                "INSERT INTO attempts (user_id,exercise_id,skill_id,answer,correct,score,aid_level,first_attempt,duration_ms,"
                "difficulty,context,result_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (USER_ID, exercise_id, skill_id, answer, int(g.correct), g.score, aid, int(first), duration_ms,
                 row["difficulty"], context, json.dumps(result), iso(utcnow())))
            attempt_id = cur.lastrowid
            if not g.correct:
                c.execute("INSERT INTO error_events (user_id,attempt_id,skill_id,category,detail,created_at) VALUES (?,?,?,?,?,?)",
                          (USER_ID, attempt_id, skill_id, diag["category"], diag["detail"][:500], iso(utcnow())))
                if diag["category"] == "repeated":
                    note = f"Repeated {g.category} mistakes in {skill_id}: {g.detail[:160]}"
                    if not c.execute("SELECT 1 FROM memory_items WHERE user_id=? AND kind='misconception' AND skill_id=? "
                                     "AND content LIKE ?", (USER_ID, skill_id, f"Repeated {g.category}%")).fetchone():
                        c.execute("INSERT INTO memory_items (user_id,kind,content,skill_id,created_at) VALUES (?,?,?,?,?)",
                                  (USER_ID, "misconception", note, skill_id, iso(utcnow())))
            if g.correct and curated and context == "lesson":
                base = engine.XP[row["difficulty"]]
                amount = base if aid == 0 else base // 2
                label = "unaided" if aid == 0 else f"aided ({aid} hint{'s' if aid != 1 else ''}, half XP)"
                ev = engine.award(c, f"solve:{exercise_id}", amount,
                                  f"Verified {row['difficulty']} solve: {body['title']} ({label})", skill_id)
                if ev:
                    xp_events.append(ev)
                if prior["fails"] > 0 and aid == 0:
                    ev = engine.award(c, f"selfcorrect:{exercise_id}", engine.XP_SELF_CORRECT,
                                      f"Fixed your own mistake: {body['title']}", skill_id)
                    if ev:
                        xp_events.append(ev)
                if first and aid == 0 and g.score >= 0.8:
                    engine.add_evidence(c, skill_id, "fresh_pass", exercise_id, attempt_id)
                review_due = engine.ensure_review(c, skill_id)
        out = {
            "attempt_id": attempt_id, "exercise_id": exercise_id, "correct": g.correct, "score": g.score,
            "tests": g.tests, "diagnosis": diag, "aid_level": aid, "first_attempt": first, "xp_awarded": xp_events,
            "skill": engine.skill_summary(self.db, skill_id),
        }
        if review_due:
            out["review_scheduled_for"] = review_due
        if g.output is not None:
            out["output"] = g.output
        if g.steps is not None:
            out["steps"] = g.steps
        return out

    # ---------------- reviews ----------------
    def _review_item(self, r) -> dict[str, Any]:
        body, row = self._exercise(r["exercise_id"])
        name = self.db.q1("SELECT name FROM skills WHERE id=?", (r["skill_id"],))["name"]
        return {"id": r["id"], "skill_id": r["skill_id"], "skill_name": name, "due_at": r["due_at"],
                "interval_days": engine.REVIEW_INTERVALS[min(r["interval_index"], len(engine.REVIEW_INTERVALS) - 1)],
                "exercise": self.public_exercise(body, row)}

    def reviews_due(self) -> list[dict[str, Any]]:
        rows = self.db.q("SELECT * FROM review_schedule WHERE user_id=? AND status='pending' AND due_at<=? ORDER BY due_at",
                         (USER_ID, iso(utcnow())))
        return [self._review_item(r) for r in rows]

    def reviews_upcoming(self) -> list[dict[str, Any]]:
        rows = self.db.q("SELECT r.*, s.name FROM review_schedule r JOIN skills s ON s.id=r.skill_id WHERE r.user_id=? AND "
                         "r.status='pending' AND r.due_at>? ORDER BY r.due_at", (USER_ID, iso(utcnow())))
        return [{"id": r["id"], "skill_id": r["skill_id"], "skill_name": r["name"], "due_at": r["due_at"],
                 "interval_days": engine.REVIEW_INTERVALS[min(r["interval_index"], len(engine.REVIEW_INTERVALS) - 1)]}
                for r in rows]

    def complete_review(self, review_id: int, answer: str, duration_ms: int) -> dict[str, Any]:
        r = self.db.q1("SELECT * FROM review_schedule WHERE id=? AND user_id=?", (review_id, USER_ID))
        if not r:
            raise ApiProblem(404, "not_found", "Review not found")
        if r["status"] != "pending":
            raise ApiProblem(409, "already_completed", "This review was already completed.")
        if not engine.is_due(r["due_at"]):
            raise ApiProblem(409, "not_due", f"This review isn't due until {r['due_at']}. Delayed recall only counts when due.")
        res = self.attempt(r["exercise_id"], answer, duration_ms, context="review", review_id=review_id)
        xp: list[dict] = []
        with self.db.tx() as c:
            if res["correct"]:
                c.execute("UPDATE review_schedule SET status='passed', completed_at=? WHERE id=?", (iso(utcnow()), review_id))
                engine.add_evidence(c, r["skill_id"], "delayed_recall", f"review:{review_id}", res["attempt_id"])
                ev = engine.award(c, f"retention:{review_id}", engine.XP_RETENTION,
                                  "Delayed recall: you remembered it days later", r["skill_id"])
                if ev:
                    xp.append(ev)
                nxt = r["interval_index"] + 1
            else:
                c.execute("UPDATE review_schedule SET status='failed', completed_at=? WHERE id=?", (iso(utcnow()), review_id))
                nxt = 0
            due = engine.schedule_review(c, r["skill_id"], nxt)
        return {"review_id": review_id, "correct": res["correct"], "tests": res["tests"], "diagnosis": res["diagnosis"],
                "xp_awarded": xp, "next_due_at": due,
                "next_interval_days": engine.REVIEW_INTERVALS[min(nxt, len(engine.REVIEW_INTERVALS) - 1)],
                "skill": engine.skill_summary(self.db, r["skill_id"])}

    # ---------------- LLM helpers ----------------
    async def generate_json(self, messages: list[dict[str, str]], schema: dict, *, timeout: float = 600) -> Any:
        request_id = uuid.uuid4().hex[:12]
        ev = self.queue.register(request_id)
        try:
            if not await self.queue.acquire(ev):
                raise LLMError("cancelled", "cancelled")
            try:
                s = self.settings()
                text = []

                async def collect():
                    async for ch in self.llm.stream_chat(messages, think=s["think_level"], num_ctx=self.context_size(), keep_alive=self.keep_alive(),
                                                         format=schema):
                        if ch.kind == "content":
                            text.append(ch.text)

                await asyncio.wait_for(collect(), timeout=timeout)
                return extract_json("".join(text))
            finally:
                self.queue.release()
        finally:
            self.queue.release_id(request_id)

    async def feedback(self, attempt_id: int) -> dict[str, Any]:
        a = self.db.q1("SELECT * FROM attempts WHERE id=? AND user_id=?", (attempt_id, USER_ID))
        if not a:
            raise ApiProblem(404, "not_found", "Attempt not found")
        body, _ = self._exercise(a["exercise_id"])
        result = json.loads(a["result_json"])
        diag = result["diagnosis"]
        failing = [t for t in result["tests"] if not t["passed"]][:3]
        memory = [m["content"] for m in self.db.q(
            "SELECT content FROM memory_items WHERE user_id=? AND (skill_id=? OR skill_id IS NULL) ORDER BY id DESC LIMIT 5",
            (USER_ID, a["skill_id"]))]
        s = self.settings()
        sys = prompts.system_prompt("analyst", s["explanation_style"], s["learner_name"], memory, None, None,
                                    s["character"], s["language"])
        user = (f"Exercise: {body['title']}\nTask: {body['prompt']}\n"
                + (f"Program shown:\n```python\n{body['code']}\n```\n" if body.get("code") else "")
                + f"Learner's answer:\n```\n{a['answer'][:3000]}\n```\n"
                f"Deterministic result (authoritative, do not contradict): correct={bool(a['correct'])}, score={a['score']}, "
                f"diagnosis={diag['category']}: {diag['detail']}\nFailing tests: {json.dumps(failing)}\n\n"
                "Reply ONLY with a JSON object with keys summary, misconception, next_step, encouragement. "
                "Each value is 1-3 short sentences, written in the language the LANGUAGE rule asks for (if it says 'auto', "
                "use English unless the learner's answer or name suggests Hindi/Hinglish). If the answer is correct, misconception may say 'None'. "
                "Do not include the full solution.")
        msgs = [{"role": "system", "content": sys}, {"role": "user", "content": user}]
        last_err = ""
        for _ in range(2):
            try:
                data = await self.generate_json(msgs, prompts.FEEDBACK_SCHEMA)
                fb = FeedbackModel.model_validate(data)
                return {"attempt_id": attempt_id, "source": "model", **fb.model_dump()}
            except (ValueError, ValidationError, json.JSONDecodeError) as e:
                last_err = str(e)[:120]
                continue
            except (LLMError, asyncio.TimeoutError) as e:
                last_err = getattr(e, "message", "timeout")
                break
        return {"attempt_id": attempt_id, "source": "fallback",
                "summary": ("Correct. Nicely done." if a["correct"] else f"Not yet: {diag['detail']}"),
                "misconception": "None" if a["correct"] else diag["category"],
                "next_step": diag.get("confirm_question") or ("Try the next exercise unaided." if a["correct"]
                                                              else "Take the next hint, or trace the smallest failing input by hand."),
                "encouragement": f"(The AI explanation wasn't available: {last_err}.) Every mistake you fix "
                                 "yourself earns +30 XP."}

    # ---------------- generated practice ----------------
    def _store_generated(self, skill_id: str, kind: str, difficulty: str, body: dict) -> dict[str, Any]:
        eid = f"gen.{skill_id}.{uuid.uuid4().hex[:8]}"
        body = {**body, "id": eid, "kind": kind, "difficulty": difficulty}
        self.db.x("INSERT INTO exercises (id,skill_id,kind,difficulty,source,is_transfer,is_review,sort_order,body_json,"
                  "created_at) VALUES (?,?,?,?, 'generated',0,0,999,?,?)",
                  (eid, skill_id, kind, difficulty, json.dumps(body), iso(utcnow())))
        row = self.db.q1("SELECT * FROM exercises WHERE id=?", (eid,))
        return self.public_exercise(body, row)

    @staticmethod
    def _verify_practice_code(code: str) -> str | None:
        if len(code) > 800 or code.count("\n") > 20:
            return None
        out = minipy_run(code, max_steps=5000)
        if not out.ok or not out.output.strip() or out.output.count("\n") > 12 or len(out.output) > 400:
            return None
        return out.output

    def _variant(self, skill_id: str) -> dict | None:
        rows = self.db.q("SELECT body_json FROM exercises WHERE skill_id=? AND source='curated' AND kind='predict_output'",
                         (skill_id,))
        rng = random.Random()
        for r in rng.sample(list(rows), len(rows)):
            src = json.loads(r["body_json"])
            for _ in range(10):
                code = re.sub(r"(?<![\w.\"'])(\d+)(?![\w.])",
                              lambda m: str(max(0, int(m.group(1)) + rng.choice([-2, -1, 1, 2, 3]))), src["code"])
                if code == src["code"]:
                    continue
                exp = self._verify_practice_code(code)
                if exp:
                    return {"title": f"Variant: {src['title']}", "prompt": "What does this program print?", "code": code,
                            "expected_output": exp, "hints": ["Trace it line by line and write down each variable's value.",
                                                              "Use Run (MiniPy) with trace only after you've guessed."]}
        return None

    async def practice(self, skill_id: str) -> dict[str, Any]:
        self._require_unlocked(skill_id)
        name = self.db.q1("SELECT name FROM skills WHERE id=?", (skill_id,))["name"]
        if skill_id.startswith("py."):
            msgs = [{"role": "system", "content": prompts.BASE},
                    {"role": "user", "content": (
                        f"Create ONE new beginner 'predict the output' Python exercise for the skill '{name}'. "
                        "Use only: variables, arithmetic, if/else, for/while loops, range, lists, dicts, strings, "
                        "functions and print. No imports, classes, input() or files. At most 10 lines; it must print "
                        "1-6 short lines. Reply ONLY with JSON: {\"title\": str, \"prompt\": str, \"code\": str}.")}]
            try:
                data = await self.generate_json(msgs, prompts.PRACTICE_SCHEMA, timeout=300)
                code = str(data.get("code", ""))
                exp = self._verify_practice_code(code)
                if exp:
                    return self._store_generated(skill_id, "predict_output", "easy", {
                        "title": str(data.get("title", "Practice"))[:80], "prompt": "What does this program print?",
                        "code": code, "expected_output": exp,
                        "hints": ["Trace it line by line.", "Track each variable's value after every line."]})
            except (LLMError, ValueError, asyncio.TimeoutError, json.JSONDecodeError):
                pass
            v = self._variant(skill_id)
            if v:
                return self._store_generated(skill_id, "predict_output", "easy", v)
        raise ApiProblem(503, "practice_unavailable", "Couldn't generate a verified practice problem for this skill right now.")
