"""Offline neural text-to-speech with Piper (https://github.com/rhasspy/piper, MIT).
Piper is a fixed TTS program: we pass it plain text on stdin; no learner code is executed.
Install (Windows): put piper.exe (+ its DLLs/espeak-ng-data) in data/piper/ and voices (*.onnx + *.onnx.json) in
data/voices/. scripts/setup.ps1 -Voice does this."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

VOICE_ID = re.compile(r"^[A-Za-z0-9_.\-]{1,120}$")

def safe_which(name: str) -> str | None:
    """shutil.which without Windows' implicit current-directory search (so a planted exe in the launch folder
    can't be picked up)."""
    os.environ["NoDefaultCurrentDirectoryInExePath"] = "1"
    found = shutil.which(name)
    if found and sys.platform == "win32" and Path(found).resolve().parent == Path.cwd().resolve():
        return None
    return found



class VoiceError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


class Piper:
    def __init__(self, data_dir: Path):
        self.voices_dir = data_dir / "voices"
        self.voices_dir.mkdir(exist_ok=True)
        self.piper_dir = data_dir / "piper"

    def exe(self) -> str | None:
        env = os.environ.get("MENTOROS_PIPER")
        if env and Path(env).is_file():
            return env
        for name in ("piper.exe", "piper"):
            p = self.piper_dir / name
            if p.is_file():
                return str(p)
        return safe_which("piper")

    def voices(self) -> list[dict[str, str]]:
        out = []
        for onnx in sorted(self.voices_dir.glob("*.onnx")):
            meta: dict[str, Any] = {}
            cfg = onnx.with_suffix(".onnx.json")
            if cfg.exists():
                try:
                    meta = json.loads(cfg.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    meta = {}
            lang = (meta.get("language") or {}).get("code") or onnx.stem.split("-")[0]
            name = onnx.stem.replace("_", " ").replace("-", " · ")
            out.append({"id": onnx.stem, "name": name, "language": lang})
        return out

    def catalog(self) -> dict[str, Any]:
        exe, voices = self.exe(), self.voices()
        detail = None
        if not exe:
            detail = "Piper is not installed (see docs/VOICE.md). Using your computer's built-in offline voices."
        elif not voices:
            detail = "Piper is installed but no voices were found in data/voices."
        return {"piper": {"available": bool(exe and voices), "voices": voices, **({"detail": detail} if detail else {})}}

    def speak(self, text: str, voice_id: str, rate: float) -> bytes:
        exe = self.exe()
        voices = {v["id"] for v in self.voices()}
        if not exe or not voices:
            raise VoiceError(503, "voice_unavailable", "Piper voice engine is not installed.")
        vid = voice_id or sorted(voices)[0]
        if not VOICE_ID.match(vid) or vid not in voices:
            raise VoiceError(404, "voice_not_found", f"Voice '{voice_id}' is not installed.")
        clean = re.sub(r"\s+", " ", text).strip()
        if not clean:
            raise VoiceError(422, "validation_error", "Nothing to say.")
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / "out.wav"
            cmd = [exe, "--model", str(self.voices_dir / f"{vid}.onnx"), "--output_file", str(out),
                   "--length_scale", f"{1.0 / max(0.5, min(rate, 2.0)):.3f}", "--sentence_silence", "0.25"]
            try:
                proc = subprocess.run(cmd, input=clean.encode("utf-8"), capture_output=True, timeout=90,
                                      cwd=str(Path(exe).parent), shell=False)
            except subprocess.TimeoutExpired:
                raise VoiceError(504, "voice_timeout", "Speech synthesis took too long.")
            if proc.returncode != 0 or not out.exists():
                raise VoiceError(500, "voice_failed", "Piper failed: " + proc.stderr.decode("utf-8", "replace")[-200:])
            return out.read_bytes()
