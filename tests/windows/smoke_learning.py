"""Exercise MiniPy grading, XP idempotency and persistence through API v1.

Start MentorOS with a fresh, isolated test data directory. Supply two distinct
curated code exercises from unlocked lessons and UTF-8 files with runnable
wrong and correct answers. Both answers should reach the grader's tests.

    python tests/windows/smoke_learning.py --state data/smoke.json submit --skill SKILL --exercise CORRECT_ID --wrong-exercise WRONG_ID --wrong wrong.py --correct correct.py

Stop the backend, start a new process using the same data directory, then run:

    python tests/windows/smoke_learning.py --state data/smoke.json after-restart

Set VITE_MENTOROS_TOKEN for dev mode, or use the token served in the UI.
"""
import argparse
import json
import os
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


class SmokeFailure(Exception):
    """A smoke test precondition or contract check failed."""


def require(condition, message):
    if not condition:
        raise SmokeFailure(message)


class TokenParser(HTMLParser):
    token = None

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "meta" and attributes.get("name") == "mentoros-token":
            self.token = attributes.get("content")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class MentorApi:
    def __init__(self, port):
        self.origin = f"http://127.0.0.1:{port}"
        self.opener = build_opener(ProxyHandler({}), NoRedirect())
        self.token = None
        health = self.json("/api/health")
        require(health["api_version"] == "1", "MentorOS API version 1 is required")
        require(health["db_ok"], "MentorOS reports that SQLite is unavailable")
        require(health["features"]["code_runner"] == "minipy", "MiniPy is unavailable")

        self.token = os.environ.get("VITE_MENTOROS_TOKEN")
        if not self.token:
            parser = TokenParser()
            parser.feed(self.read("/").decode("utf-8"))
            self.token = parser.token
        require(self.token, "No UI token found. In dev mode, set VITE_MENTOROS_TOKEN")

    def read(self, path, body=None, *, method=None, content_type="application/json"):
        headers = {}
        if self.token:
            headers["X-MentorOS-Token"] = self.token
        if body is not None:
            headers["Content-Type"] = content_type
        request = Request(self.origin + path, data=body, headers=headers, method=method)
        try:
            with self.opener.open(request, timeout=20) as response:
                return response.read()
        except HTTPError as error:
            error.close()
            raise SmokeFailure(f"{path} returned HTTP {error.code}") from None
        except URLError as error:
            raise SmokeFailure(f"{path} failed at {self.origin}: {error.reason}") from None

    def json(self, path, payload=None):
        body = None if payload is None else json.dumps(payload).encode("utf-8")
        try:
            return json.loads(self.read(path, body))
        except ValueError:
            raise SmokeFailure(f"{path} returned an invalid JSON response") from None


def lesson_exercise(api, skill_id, exercise_id):
    lesson = api.json(f"/api/skills/{quote(skill_id, safe='')}/lesson")
    for exercise in lesson["exercises"]:
        if exercise["id"] == exercise_id:
            return exercise
    raise SmokeFailure("The selected exercise is missing from the lesson")


def xp_ledger(api):
    events = api.json("/api/xp/ledger")
    by_key = {event["event_key"]: event for event in events}
    require(len(by_key) == len(events), "XP ledger contains duplicate event keys")
    return by_key


def submit_attempt(api, exercise_id, answer):
    attempt = api.json("/api/learning/attempts", {
        "exercise_id": exercise_id,
        "answer": answer,
        "duration_ms": 3000,
    })
    require(attempt["exercise_id"] == exercise_id, "Attempt references another exercise")
    require(attempt["aid_level"] == 0, "Expected an unaided attempt")
    return attempt


def snapshot(api, skill_id, exercise_id):
    progress = api.json("/api/progress")
    exercise = lesson_exercise(api, skill_id, exercise_id)
    skill = next((skill for skill in progress["skills"] if skill["id"] == skill_id), None)
    require(skill is not None, "Progress does not include the selected skill")
    return {
        "skill_id": skill_id,
        "exercise_id": exercise_id,
        "xp_total": progress["xp_total"],
        "attempts_total": progress["attempts_total"],
        "skill_xp": skill["xp"],
        "exercises_solved": skill["exercises_solved"],
        "solved": exercise["solved"],
        "exercise_attempts": exercise["attempts"],
        "ledger": xp_ledger(api),
    }


def submit(api, args):
    require(not args.state.exists(), "Choose a state file that does not exist")
    require(args.state.parent.is_dir(), "The state file's parent directory must exist")
    wrong = args.wrong.read_text(encoding="utf-8-sig")
    correct = args.correct.read_text(encoding="utf-8-sig")
    require(wrong.strip() and correct.strip(), "Supply two non-empty answer files")

    before = snapshot(api, args.skill, args.exercise)
    require(before["attempts_total"] == before["xp_total"] == 0 and not before["ledger"],
            "Use a fresh, isolated MentorOS test profile with zero attempts and XP")
    require(args.wrong_exercise != args.exercise, "Choose two distinct exercises")
    wrong_skill = args.wrong_skill or args.skill
    for skill_id, exercise_id in ((wrong_skill, args.wrong_exercise), (args.skill, args.exercise)):
        exercise = lesson_exercise(api, skill_id, exercise_id)
        require(exercise["source"] == "curated" and exercise["kind"] == "code"
                and exercise["xp_value"] > 0, "Choose curated MiniPy code exercises with XP")
        require(not exercise["solved"] and exercise["attempts"] == exercise["hints_used"] == 0,
                "Both test exercises must be unsolved, unattempted and unaided")

    failed = submit_attempt(api, args.wrong_exercise, wrong)
    require(failed["first_attempt"] and not failed["correct"], "Expected a wrong first attempt")
    require(0 <= failed["score"] < 1 and any(not row["passed"] for row in failed["tests"]),
            "The wrong answer must fail at least one deterministic test")
    require(not failed["xp_awarded"] and not xp_ledger(api), "The wrong answer earned XP")

    passed = submit_attempt(api, args.exercise, correct)
    require(passed["first_attempt"] and passed["correct"] and passed["score"] == 1,
            "Expected a fully correct first attempt on the second exercise")
    require(passed["tests"] and all(row["passed"] for row in passed["tests"]),
            "The correct answer must pass every deterministic test")
    awards = passed["xp_awarded"]
    events = {event["event_key"]: event for event in awards}
    require(events and len(events) == len(awards) and all(event["amount"] > 0 for event in awards),
            "The verified solve must return positive XP with unique event keys")
    awarded_xp = sum(event["amount"] for event in awards)
    solved = snapshot(api, args.skill, args.exercise)
    require(solved["ledger"] == events and solved["xp_total"] == awarded_xp,
            "Progress and the XP ledger must match the solve awards")
    require(solved["solved"] and solved["exercises_solved"] == before["exercises_solved"] + 1
            and solved["skill_xp"] > before["skill_xp"], "The verified solve must advance the skill")

    replay = submit_attempt(api, args.exercise, correct)
    require(replay["correct"] == passed["correct"] and replay["score"] == passed["score"]
            and replay["tests"] == passed["tests"], "Repeating the same answer changed its grade")
    require(not replay["xp_awarded"], "Repeating the correct answer earned more XP")
    after = snapshot(api, args.skill, args.exercise)
    for field in ("ledger", "xp_total", "skill_xp", "solved", "exercises_solved"):
        require(after[field] == solved[field], f"Retry changed {field}")
    require(after["attempts_total"] >= 2 and after["exercise_attempts"] >= 1,
            "Attempt counters must include the failed attempt and verified solve")

    with args.state.open("x", encoding="utf-8") as state_file:
        json.dump(after, state_file, indent=2)
        state_file.write("\n")
    print("PASS: deterministic grades and XP idempotency. Restart MentorOS using the same test data.")


def after_restart(api, args):
    expected = json.loads(args.state.read_text(encoding="utf-8"))
    actual = snapshot(api, expected["skill_id"], expected["exercise_id"])
    changed = [field for field in actual if actual[field] != expected[field]]
    require(not changed, f"State differs after restart: {', '.join(changed)}")
    print("PASS: XP ledger, progress and attempt counters match the pre-restart snapshot.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--state", type=Path, required=True)
    commands = parser.add_subparsers(dest="command", required=True)
    before = commands.add_parser("submit", help="check grading and XP using a fresh test profile")
    before.add_argument("--skill", required=True, help="skill for the correct-answer exercise")
    before.add_argument("--exercise", required=True, help="exercise receiving the correct answer")
    before.add_argument("--wrong-skill", help="skill for the wrong-answer exercise, defaults to --skill")
    before.add_argument("--wrong-exercise", required=True, help="exercise receiving the wrong answer")
    before.add_argument("--wrong", type=Path, required=True)
    before.add_argument("--correct", type=Path, required=True)
    commands.add_parser("after-restart", help="check state after restarting the same test profile")
    args = parser.parse_args()
    try:
        api = MentorApi(args.port)
        if args.command == "submit":
            submit(api, args)
        else:
            after_restart(api, args)
    except (SmokeFailure, OSError, ValueError, KeyError) as error:
        print(f"FAIL: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
