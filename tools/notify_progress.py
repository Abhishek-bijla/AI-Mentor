"""Show MentorOS task-board progress as a Windows notification."""
from datetime import datetime
import json
import os
from pathlib import Path
import subprocess


POWERSHELL = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$icon = [System.Windows.Forms.NotifyIcon]::new()
try {
    $icon.Icon = [System.Drawing.SystemIcons]::Information
    $icon.Text = 'MentorOS progress'
    $icon.Visible = $true
    $icon.ShowBalloonTip(8000, 'MentorOS progress', $env:MENTOROS_PROGRESS_MESSAGE,
        [System.Windows.Forms.ToolTipIcon]::Info)
    $until = (Get-Date).AddSeconds(9)
    while ((Get-Date) -lt $until) {
        [System.Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 100
    }
} finally {
    $icon.Dispose()
}
"""


def main():
    root = Path(__file__).resolve().parents[1]
    worker = Path(os.environ["LOCALAPPDATA"]) / "MentorOS" / "Worker"
    board = (root / "TASKS.md").read_text(encoding="utf-8")
    rows = [line.strip("|").split("|") for line in board.splitlines() if line.startswith("|")]
    tasks = {
        row[0].strip(): row[-1].strip() for row in rows
        if len(row) == 5 and row[0].strip() not in {"ID", "---"}
    }
    completed = {task for task, status in tasks.items() if status == "DONE" or status.startswith("DONE (")}
    progress = "Task board unavailable."
    if tasks:
        progress = f"{len(completed) / len(tasks):.0%} verified ({len(completed)}/{len(tasks)} tasks)."
    status = (root / "STATUS.md").read_text(encoding="utf-8")
    latest = next((line[3:] for line in status.splitlines() if line.startswith("## Checkpoint ")), "")
    release_gate = "W-3" if "W-2" in completed else "W-2"
    detail = tasks.get(release_gate, "")
    message = "\n".join(part for part in (progress, detail, latest) if part)[:240]
    env = os.environ.copy()
    env["MENTOROS_PROGRESS_MESSAGE"] = message
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-STA", "-Command", POWERSHELL],
        env=env, capture_output=True, text=True, timeout=24,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    worker.mkdir(parents=True, exist_ok=True)
    (worker / "progress-notification.json").write_text(json.dumps({
        "checkedAt": datetime.now().astimezone().isoformat(),
        "message": message,
        "exitCode": result.returncode,
        "error": result.stderr.strip(),
    }, indent=2) + "\n", encoding="utf-8")
    raise SystemExit(result.returncode)


if __name__ == "__main__":
    main()
