"""Offline speech-to-text with faster-whisper (https://github.com/SYSTRAN/faster-whisper, MIT).

Optional: if the package or a local model is missing, the API reports "not_available" and the UI hides the mic.
The model is loaded ONLY from data/models/whisper/<name>/ (CTranslate2 format) with hub access disabled, so it never
downloads anything at runtime. scripts/install.ps1 -Voice fetches it once at install time.
Recorded audio is written to a temp file inside data/tmp, transcribed, and deleted immediately; it is never stored."""
from __future__ import annotations

import os
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Callable

from modules.voice.piper import VoiceError

MAX_AUDIO_BYTES = 15 * 1024 * 1024
MAX_SECONDS = 120.0
RETRY_LOAD_S = 60.0
MODEL_PREFERENCE = ("small", "base", "medium", "large-v3", "tiny")
LANG = {"english": "en", "hindi": "hi", "hinglish": None, "auto": None}


def _default_factory(path: str):
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    from faster_whisper import WhisperModel  # optional dependency

    threads = max(1, min(8, (os.cpu_count() or 4) // 2))
    return WhisperModel(path, device="cpu", compute_type="int8", cpu_threads=threads, local_files_only=True)


class SpeechToText:
    def __init__(self, data_dir: Path, factory: Callable[[str], Any] | None = None):
        self.models_dir = data_dir / "models" / "whisper"
        self.tmp_dir = data_dir / "tmp"
        self._factory = factory or _default_factory
        self._model = None
        self._model_name: str | None = None
        self._lock = threading.Lock()
        self._load_error: str | None = None
        self._load_failed_at = 0.0

    # -------- discovery --------
    def _find_model(self) -> Path | None:
        if not self.models_dir.is_dir():
            return None
        want = os.environ.get("MENTOROS_WHISPER_MODEL", "").strip()
        names = [want] if want else []
        names += [n for n in MODEL_PREFERENCE if n not in names]
        for n in names:
            p = self.models_dir / n
            if n and p.is_dir() and (p / "model.bin").is_file():
                return p
        return None

    def _package_ok(self) -> bool:
        if self._factory is not _default_factory:
            return True
        try:
            import importlib.util
            return importlib.util.find_spec("faster_whisper") is not None
        except (ImportError, ValueError):
            return False

    def status(self) -> dict[str, Any]:
        if not self._package_ok():
            return {"available": False, "detail": "faster-whisper is not installed (scripts\\install.ps1 -Voice adds it)."}
        p = self._find_model()
        if p is None:
            return {"available": False, "detail": f"No speech model in {self.models_dir} (scripts\\install.ps1 -Voice "
                                                   "downloads one once)."}
        if self._load_error and time.monotonic() - self._load_failed_at < RETRY_LOAD_S:
            return {"available": False, "detail": self._load_error, "model": p.name}
        return {"available": True, "model": p.name, "loaded": self._model is not None}

    # -------- transcription --------
    def _ensure_model(self):
        if self._model is not None:
            return self._model
        p = self._find_model()
        if p is None or not self._package_ok():
            raise VoiceError(503, "stt_unavailable", self.status()["detail"])
        if self._load_error and time.monotonic() - self._load_failed_at < RETRY_LOAD_S:
            raise VoiceError(503, "stt_unavailable", self._load_error)
        try:
            self._model = self._factory(str(p))
            self._model_name = p.name
            self._load_error = None
        except Exception as e:  # corrupt model, missing DLL... retried after RETRY_LOAD_S (e.g. once the model is fixed)
            self._load_error = f"Could not load speech model: {type(e).__name__}"
            self._load_failed_at = time.monotonic()
            raise VoiceError(503, "stt_unavailable", self._load_error) from e
        return self._model

    def warm_up(self) -> bool:
        """Load the model once in the background so the first call turn doesn't pay the load time."""
        if self._model is not None:
            return True
        if not self._lock.acquire(blocking=False):
            return False  # a transcription is already loading/using it
        try:
            self._ensure_model()
            return True
        except VoiceError:
            return False
        finally:
            self._lock.release()

    def transcribe(self, audio: bytes, language: str = "auto", suffix: str = ".webm") -> dict[str, Any]:
        if not audio:
            raise VoiceError(422, "validation_error", "No audio received.")
        if len(audio) > MAX_AUDIO_BYTES:
            raise VoiceError(413, "audio_too_large", "Recording is too long (max about 2 minutes).")
        if language not in LANG:
            raise VoiceError(422, "validation_error", "language must be auto, english, hindi or hinglish")
        if suffix not in (".webm", ".ogg", ".wav", ".mp4", ".m4a"):
            suffix = ".webm"
        if not (audio.startswith((b"\x1aE\xdf\xa3", b"OggS", b"RIFF")) or audio[4:8] == b"ftyp"):
            raise VoiceError(422, "audio_unreadable", "That isn't a sound recording this app can read.")
        if not self._lock.acquire(timeout=1):
            raise VoiceError(409, "stt_busy", "Still listening to your previous message — try again in a moment.")
        try:
            model = self._ensure_model()
            self.tmp_dir.mkdir(parents=True, exist_ok=True)
            fd, tmp = tempfile.mkstemp(suffix=suffix, dir=self.tmp_dir)
            t0 = time.monotonic()
            try:
                with os.fdopen(fd, "wb") as f:
                    f.write(audio)
                code = LANG[language]
                if language == "hinglish":  # tuning knob for code-mixed speech: "hi", "en" or unset (auto-detect)
                    code = os.environ.get("MENTOROS_STT_HINGLISH_LANG", "").strip() or None
                    if code not in (None, "hi", "en"):
                        code = None
                vad = os.environ.get("MENTOROS_STT_VAD", "1").strip() != "0"
                try:
                    segments, info = model.transcribe(tmp, language=code, beam_size=1, vad_filter=vad,
                                                      temperature=0.0, condition_on_previous_text=False)
                    if float(getattr(info, "duration", 0) or 0) > MAX_SECONDS + 1:
                        raise VoiceError(413, "audio_too_large", "Recording is too long (max about 2 minutes).")
                    text = " ".join(s.text.strip() for s in segments if s.text and s.text.strip())
                except VoiceError:
                    raise
                except Exception as e:  # undecodable audio etc.
                    raise VoiceError(422, "audio_unreadable", f"Couldn't understand that recording ({type(e).__name__}).") from e
            finally:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
            return {"text": text[:4000], "language": getattr(info, "language", code or "") or "",
                    "duration_s": round(float(getattr(info, "duration", 0) or 0), 2),
                    "elapsed_s": round(time.monotonic() - t0, 2), "model": self._model_name or ""}
        finally:
            self._lock.release()
