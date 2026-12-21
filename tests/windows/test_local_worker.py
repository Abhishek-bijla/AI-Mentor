import io
import json
from unittest.mock import Mock

from tools import local_worker


def test_disconnected_queue_runs_local_verification_without_quota(tmp_path, monkeypatch):
    monkeypatch.setattr(local_worker, "network_disconnected", lambda: True)
    quota = Mock(side_effect=AssertionError("offline work must not read remote quota"))
    monkeypatch.setattr(local_worker, "read_quota", quota)
    model = {"name": local_worker.MODEL, "digest": "installed-model-digest"}
    open_ollama = Mock(return_value=io.BytesIO(json.dumps({"models": [model]}).encode()))
    monkeypatch.setattr(local_worker.OLLAMA, "open", open_ollama)
    verify = Mock()
    monkeypatch.setattr(local_worker, "run_verification", verify)

    state = tmp_path / "state"
    local_worker.run_queue(tmp_path, tmp_path / "codex.exe", state, check_only=False)

    assert verify.call_args.args[:3] == (tmp_path, state, model["digest"])
    assert verify.call_args.kwargs == {"offline": True}
    quota.assert_not_called()


def test_connected_queue_still_pauses_at_quota_reserve(tmp_path, monkeypatch):
    monkeypatch.setattr(local_worker, "network_disconnected", lambda: False)
    monkeypatch.setattr(local_worker, "read_quota", lambda _: [
        {"windowDurationMins": 300, "usedPercent": 95},
    ])
    verify = Mock()
    monkeypatch.setattr(local_worker, "run_verification", verify)

    state = tmp_path / "state"
    local_worker.run_queue(tmp_path, tmp_path / "codex.exe", state, check_only=False)

    checkpoint = json.loads((state / "worker-status.json").read_text(encoding="utf-8"))
    assert checkpoint["stage"] == "paused"
    assert checkpoint["windows"][0]["remainingPercent"] == 5
    verify.assert_not_called()


def test_offline_signoff_updates_only_proven_tasks(tmp_path):
    docs = tmp_path / "docs"
    docs.mkdir()
    checklist = docs / "RELEASE_CHECKLIST.md"
    board = tmp_path / "TASKS.md"
    waiting = chr(0x23F3)
    passed = chr(0x2705)
    checklist.write_text("".join(
        f"| {number} | Check | Command | {evidence} | {mark} |\n"
        for number in range(1, 16)
        for evidence, mark in [
            ("reports/verification-offline.md", waiting) if number == 13
            else ("Test report", waiting if number == 14 else passed)
        ]
    ), encoding="utf-8")
    board.write_text(
        "| W-2 | Offline | Codex | C2 | DOING |\n"
        "| W-3 | Local release | Codex | W-2 | DOING |\n"
        "| Other | Unrelated | Claude | W-2 | DOING |\n", encoding="utf-8",
    )

    local_worker.record_offline_signoff(tmp_path)

    assert f"verification-offline.md | {passed} |" in checklist.read_text(encoding="utf-8")
    assert "DONE (reports/verification-offline.md)" in board.read_text(encoding="utf-8")
    assert "| W-3 | Local release | Codex | W-2 | DOING |" in board.read_text(encoding="utf-8")

    checklist.write_text(checklist.read_text(encoding="utf-8").replace(waiting, passed), encoding="utf-8")
    local_worker.record_offline_signoff(tmp_path)

    complete = board.read_bytes()
    assert b"DONE (15/15 local release checks in docs/RELEASE_CHECKLIST.md)" in complete
    assert b"| Other | Unrelated | Claude | W-2 | DOING |" in complete
    local_worker.record_offline_signoff(tmp_path)
    assert board.read_bytes() == complete
