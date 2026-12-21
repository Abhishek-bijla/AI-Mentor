"""Check signed-in Codex quota before advancing the local MentorOS Windows queue."""
import argparse
import json
from datetime import datetime, timezone
import os
from pathlib import Path
from queue import Empty, Queue
import shutil
import socket
import subprocess
import sys
from threading import Thread
import time
from urllib.request import build_opener, ProxyHandler


MODEL = "gpt-oss:20b"
RESERVE_PERCENT = 5
VERIFY_RETRY_SECONDS = 30 * 60
OLLAMA = build_opener(ProxyHandler({}))


def read_quota(codex):
    replies = Queue()

    def read_stdout(pipe):
        for line in pipe:
            try:
                reply = json.loads(line)
            except ValueError:
                continue
            if isinstance(reply, dict) and reply.get("id") in (1, 2):
                replies.put(reply)
        replies.put({})

    with subprocess.Popen([codex, "app-server"], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          encoding="utf-8", errors="replace", creationflags=subprocess.CREATE_NO_WINDOW) as server:
        Thread(target=read_stdout, args=(server.stdout,), daemon=True).start()

        def send(**message):
            print(json.dumps(message), file=server.stdin, flush=True)

        try:
            send(id=1, method="initialize", params={
                "clientInfo": {"name": "mentoros_local_quota", "version": "1.0.0"}
            })
            if "result" not in replies.get(timeout=15):
                raise RuntimeError("Quota connection unavailable")
            send(method="initialized")
            send(id=2, method="account/rateLimits/read")
            limits = replies.get(timeout=15)["result"]["rateLimits"]
            windows = [limits[key] for key in ("primary", "secondary") if limits.get(key)]
            if not any(window.get("windowDurationMins") == 300 for window in windows):
                raise RuntimeError("Five-hour quota window unavailable")
            for window in windows:
                used = window["usedPercent"]
                if type(used) not in (float, int) or not 0 <= used <= 100:
                    raise RuntimeError("Invalid account quota")
            return windows
        finally:
            server.kill()


def write_json(path, payload):
    partial = path.with_suffix(".tmp")
    partial.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    os.replace(partial, path)


def window_status(windows):
    return [
        {"minutes": item["windowDurationMins"], "remainingPercent": 100 - item["usedPercent"],
         "resetAt": item.get("resetsAt")}
        for item in windows
    ]


def network_disconnected():
    script = (
        "$ErrorActionPreference = 'Stop'; "
        "$physical = @(Get-NetAdapter -Physical -IncludeHidden | Where-Object Status -eq 'Up'); "
        "$routes = @(Get-NetRoute -PolicyStore ActiveStore | "
        "Where-Object { $_.DestinationPrefix -in '0.0.0.0/0', '::/0' }); "
        "if ($physical.Count -or $routes.Count) { exit 1 }; exit 0"
    )
    result = subprocess.run(["powershell.exe", "-NoProfile", "-Command", script],
                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, timeout=25, creationflags=subprocess.CREATE_NO_WINDOW)
    return result.returncode == 0


def record_offline_signoff(project):
    checklist = project / "docs" / "RELEASE_CHECKLIST.md"
    board = project / "TASKS.md"
    if not checklist.is_file() or not board.is_file():
        return

    with checklist.open(encoding="utf-8", newline="") as file:
        original = file.read()
    rows = original.splitlines(keepends=True)
    for i, row in enumerate(rows):
        if row.startswith("| 13 |") and "verification-offline.md" in row and row.split("|")[-2].strip().startswith("\u23f3"):
            detail, status = row.rsplit(" | ", 1)
            rows[i] = detail + " | \u2705 |" + status[status.index("|") + 1:]
            updated = "".join(rows)
            partial = checklist.with_suffix(".worker.tmp")
            with partial.open("w", encoding="utf-8", newline="") as file:
                file.write(updated)
            os.replace(partial, checklist)
            break

    gates = {cells[1].strip(): cells[-2].strip() for row in rows
             if len(cells := row.split("|")) == 7 and cells[1].strip().isdigit()}
    if gates.get("13") != "\u2705":
        return
    proven = {"W-2": "reports/verification-offline.md"}
    if set(gates) == {str(number) for number in range(1, 16)} and all(mark == "\u2705" for mark in gates.values()):
        proven["W-3"] = "15/15 local release checks in docs/RELEASE_CHECKLIST.md"

    with board.open(encoding="utf-8", newline="") as file:
        original = file.read()
    rows = original.splitlines(keepends=True)
    for i, row in enumerate(rows):
        fields = row.split("|")
        if len(fields) != 7:
            continue
        evidence = proven.get(fields[1].strip())
        if evidence and fields[-2].strip().startswith("DOING"):
            fields[-2] = f" DONE ({evidence}) "
            rows[i] = "|".join(fields)
    updated = "".join(rows)
    if updated != original:
        partial = board.with_suffix(".worker.tmp")
        with partial.open("w", encoding="utf-8", newline="") as file:
            file.write(updated)
        os.replace(partial, board)


def run_verification(project, state_dir, digest, save, *, offline=False):
    script = project / "scripts" / "verify.ps1"
    required = (script, project / ".venv" / "Scripts" / "python.exe",
                project / "apps" / "desktop" / "dist" / "index.html")
    if not all(path.is_file() for path in required):
        save("waiting-app", "W-2 is waiting for the installed Windows app and built UI.")
        return
    report_dir = project / "reports"
    mode = "offline" if offline else "connected"
    record = report_dir / ("scheduled-verification-offline.json" if offline else "scheduled-verification.json")
    summary = report_dir / ("verification-offline.md" if offline else "verification.md")
    smoke_dir = report_dir / "offline" if offline else report_dir
    evidence = (summary, smoke_dir / "smoke-all.json", smoke_dir / "smoke-persist-check.json")
    if record.is_file():
        previous = json.loads(record.read_text(encoding="utf-8"))
        if previous.get("digest") == digest:
            if previous.get("passed") and all(path.is_file() for path in evidence):
                if offline:
                    record_offline_signoff(project)
                save("checkpoint", f"W-2 {mode} smoke passed. See {summary.name}.")
                return
            if not previous.get("passed") and time.time() - record.stat().st_mtime < VERIFY_RETRY_SECONDS:
                reconnected = offline and summary.is_file() and (
                    "| offline: network disconnected at finish | FAIL |"
                    in summary.read_text(encoding="utf-8-sig")
                )
                if not reconnected:
                    save("retry", f"W-2 {mode} smoke failed. Details are in the worker verification log.")
                    return

    if not offline:
        with OLLAMA.open("http://127.0.0.1:11434/api/ps", timeout=5) as response:
            if json.load(response)["models"]:
                save("waiting-idle", "W-2 will run when Ollama has no loaded model.")
                return
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    log_path = state_dir / ("verification-offline.log" if offline else "verification.log")
    save("running", f"W-2 is running the {mode} GPT-OSS workflow against a disposable profile.")
    with log_path.open("wb") as log:
        args = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "RemoteSigned", "-File",
                script, "-SkipBenchmark", "-Model", MODEL, "-Port", str(port)]
        if offline:
            args.extend(("-Offline", "-ScheduledOffline"))
        with subprocess.Popen(args, cwd=project, stdin=subprocess.DEVNULL, stdout=log,
                              stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW) as process:
            try:
                exit_code = process.wait(timeout=45 * 60)
            except subprocess.TimeoutExpired:
                subprocess.run(["taskkill.exe", "/T", "/F", "/PID", str(process.pid)],
                               stdout=log, stderr=subprocess.STDOUT, check=False,
                               creationflags=subprocess.CREATE_NO_WINDOW)
                exit_code = -1
    passed = exit_code == 0 and all(path.is_file() for path in evidence)
    write_json(record, {"digest": digest, "passed": passed, "exitCode": exit_code,
                        "checkedUtc": datetime.now(timezone.utc).isoformat()})
    if passed:
        if offline:
            record_offline_signoff(project)
        save("checkpoint", f"W-2 {mode} smoke passed. See {summary.name}.")
    else:
        save("retry", f"W-2 {mode} smoke returned {exit_code}. See the worker verification log.")


def benchmark_matches(report, digest):
    runs = report.get("runs", [])
    return (
        report.get("installed_model", {}).get("digest") == digest
        and report.get("context") == 4096
        and report.get("think") == "low"
        and len(runs) == 3
        and all(type(run.get("first_visible_text_seconds")) in (int, float) for run in runs)
    )


def run_queue(project, codex, state_dir, check_only):
    state_dir.mkdir(parents=True, exist_ok=True)
    status_file = state_dir / "worker-status.json"
    status = {"checkedUtc": datetime.now(timezone.utc).isoformat()}

    def save(stage, detail):
        status.update(stage=stage, detail=detail, updatedUtc=datetime.now(timezone.utc).isoformat())
        write_json(status_file, status)
        print(f"{stage}: {detail}", flush=True)

    # The disconnected run uses only local Ollama and cannot read account quota.
    if not check_only and network_disconnected():
        with OLLAMA.open("http://127.0.0.1:11434/api/tags", timeout=5) as response:
            models = json.load(response)["models"]
        digest = next((model.get("digest") for model in models if model["name"] == MODEL), None)
        if not digest:
            save("waiting-ollama", "W-2 requires the installed model before it can run offline.")
            return
        status["modelDigest"] = digest
        run_verification(project, state_dir, digest, save, offline=True)
        return

    try:
        windows = window_status(read_quota(codex))
    except (OSError, Empty, RuntimeError, KeyError, TypeError, ValueError):
        save("waiting-quota", "Account quota unavailable. Retry on next check.")
        return
    status["windows"] = windows
    if any(window["remainingPercent"] <= RESERVE_PERCENT for window in windows):
        save("paused", "An account window has 5% or less available. Retry on next check.")
        return
    if check_only:
        save("ready", "Account quota is above the reserve.")
        return

    try:
        with OLLAMA.open("http://127.0.0.1:11434/api/tags", timeout=5) as response:
            models = json.load(response)["models"]
    except (OSError, ValueError, KeyError):
        save("waiting-ollama", "C2 is waiting for the installed local Ollama service.")
        return
    installed = next((model for model in models if model["name"] == MODEL), None)
    if installed is None:
        ollama = Path(os.environ["LOCALAPPDATA"]) / "Programs" / "Ollama" / "ollama.exe"
        if not ollama.is_file():
            save("waiting-ollama", "The local installer has not made the Ollama CLI available.")
            return
        if shutil.disk_usage(project).free < 20 * 2**30:
            save("waiting-disk", "C2 requires at least 20 GiB free on the project drive.")
            return
        save("running", "C2 is downloading gpt-oss:20b through local Ollama.")
        result = subprocess.run([ollama, "pull", MODEL], stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                timeout=7200, creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode:
            save("retry", f"C2 model pull returned exit code {result.returncode}.")
            return
        save("checkpoint", "C2 download exited successfully. Verify the digest on the next check.")
        return

    digest = installed.get("digest")
    if not digest:
        save("retry", "C2 is waiting for a model digest.")
        return
    status["modelDigest"] = digest
    record = project / "reports" / "scheduled-benchmark.json"
    if record.is_file():
        previous = json.loads(record.read_text(encoding="utf-8"))
        if benchmark_matches(previous, digest):
            run_verification(project, state_dir, digest, save)
            return

    with OLLAMA.open("http://127.0.0.1:11434/api/ps", timeout=5) as response:
        if json.load(response)["models"]:
            save("waiting-idle", "C3 will run when Ollama has no loaded model.")
            return
    save("running", "C3 is collecting three local model timing runs at context 4096.")
    temporary = state_dir / "benchmark-pending.json"
    try:
        with (state_dir / "benchmark.log").open("wb") as log:
            result = subprocess.run(
                [sys.executable, project / "tests" / "windows" / "benchmark_ollama.py",
                 "--context", "4096", "--output", temporary],
                cwd=project, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
                timeout=1200, creationflags=subprocess.CREATE_NO_WINDOW,
            )
        if result.returncode:
            save("retry", f"C3 benchmark returned exit code {result.returncode}. See benchmark.log.")
            return
        report = json.loads(temporary.read_text(encoding="utf-8"))
        if not benchmark_matches(report, digest):
            raise RuntimeError("Incomplete benchmark")
        write_json(record, report)
        save("checkpoint", "C3 timing report saved. Paging review remains pending.")
    finally:
        temporary.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("codex", type=Path)
    parser.add_argument("state_dir", type=Path)
    parser.add_argument("--check-only", action="store_true")
    args = parser.parse_args()
    try:
        run_queue(args.project, args.codex, args.state_dir, args.check_only)
    except (OSError, RuntimeError, subprocess.TimeoutExpired, KeyError, ValueError) as error:
        write_json(args.state_dir / "worker-status.json", {
            "stage": "retry", "errorType": type(error).__name__,
            "updatedUtc": datetime.now(timezone.utc).isoformat(),
        })
        raise SystemExit(f"MentorOS worker will retry ({type(error).__name__})") from None
