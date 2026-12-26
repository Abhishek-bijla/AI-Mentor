"""Optional on-device English speech, installed separately from the app."""
from __future__ import annotations

import io
import re
import threading
import unicodedata
import wave
import zipfile
from importlib.util import find_spec
from pathlib import Path

from .piper import VoiceError

# A voice made here by mixing two voices of the local pack: Heart's warmth with some of Bella's liveliness.
BLENDS = {"mix_aiko": (("af_heart", 0.6), ("af_bella", 0.4))}
VOICES = {
    "kokoro-aiko": ("Aiko · sweet and lively", "mix_aiko", "en-us"),
    "kokoro-heart": ("Heart · warm", "af_heart", "en-us"),
    "kokoro-bella": ("Bella · expressive", "af_bella", "en-us"),
    "kokoro-nova": ("Nova · clear", "af_nova", "en-us"),
    "kokoro-sarah": ("Sarah · steady", "af_sarah", "en-us"),
    "kokoro-adam": ("Adam · grounded", "am_adam", "en-us"),
    "kokoro-michael": ("Michael · friendly", "am_michael", "en-us"),
    "kokoro-emma": ("Emma · bright", "bf_emma", "en-gb"),
    "kokoro-george": ("George · measured", "bm_george", "en-gb"),
    # Hindi voices: listed only when they are present in the local voices pack (see pack_voices()).
    "kokoro-hindi-alpha": ("Alpha · Hindi", "hf_alpha", "hi"),
    "kokoro-hindi-beta": ("Beta · Hindi", "hf_beta", "hi"),
    "kokoro-hindi-omega": ("Omega · Hindi", "hm_omega", "hi"),
    "kokoro-hindi-psi": ("Psi · Hindi", "hm_psi", "hi"),
}


# English words inside a Hindi sentence come back marked "(en)…(hi)". Left in, the voice reads the marks out loud.
_LANGUAGE_MARK = re.compile(r"\([a-z]{2,3}(?:-[a-z]+)?\)")


class KokoroVoice:
    def __init__(self, data_dir: Path):
        self.model_path = data_dir / "kokoro" / "kokoro-v1.0.onnx"
        self.voice_path = data_dir / "kokoro" / "voices-v1.0.bin"
        self._lock = threading.Lock()
        self._engine = None

    def available(self) -> bool:
        return self.model_path.is_file() and self.voice_path.is_file() and find_spec("kokoro_onnx") is not None

    def pack_voices(self) -> set[str]:
        """Voice names inside the local voices pack (an .npz zip: one '<name>.npy' per voice). Cached by mtime."""
        try:
            mtime = self.voice_path.stat().st_mtime
        except OSError:
            return set()
        cached = getattr(self, "_pack_cache", None)
        if cached and cached[0] == mtime:
            return cached[1]
        try:
            with zipfile.ZipFile(self.voice_path) as z:
                names = {n[:-4] for n in z.namelist() if n.endswith(".npy")}
        except (OSError, zipfile.BadZipFile):
            names = set()
        self._pack_cache = (mtime, names)
        return names

    @staticmethod
    def _parts(name: str) -> list[str]:
        return [part for part, _ in BLENDS.get(name, ((name, 1.0),))]

    def usable_voices(self) -> dict:
        """Curated voices that this installation can actually speak (unknown pack format → English set only)."""
        pack = self.pack_voices()
        return {k: v for k, v in VOICES.items() if (all(name in pack for name in self._parts(v[1])) if pack else v[2] != "hi")}

    def catalog(self) -> dict:
        available = self.available()
        return {
            "available": available,
            "loaded": self._engine is not None,
            "voices": [
                {"id": key, "name": name, "language": language}
                for key, (name, _, language) in self.usable_voices().items()
            ] if available else [],
        }

    def warm_up(self) -> bool:
        """Load the engine once (first synthesis is otherwise ~3 s slower). Safe to call from a background thread."""
        if not self.available() or self._engine is not None:
            return self._engine is not None
        voices = self.usable_voices()
        if not voices:
            return False
        try:
            self.speak("Hello.", next(iter(voices)), 1.0)
        except VoiceError:
            return False
        return self._engine is not None

    def speak(self, text: str, voice_id: str, rate: float) -> bytes:
        if voice_id not in VOICES or voice_id not in self.usable_voices():
            raise VoiceError(404, "voice_not_found", "This Kokoro voice is not available.")
        if not self.available():
            raise VoiceError(503, "voice_unavailable", "Kokoro voice engine is not installed.")
        clean = re.sub(r"\s+", " ", text).strip()
        if not clean:
            raise VoiceError(422, "validation_error", "Nothing to say.")
        _, voice, language = VOICES[voice_id]
        try:
            import numpy as np
            import onnxruntime as ort
            from kokoro_onnx import Kokoro

            with self._lock:
                if self._engine is None:
                    options = ort.SessionOptions()
                    options.intra_op_num_threads = 4
                    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
                    class KokoroV1Session(ort.InferenceSession):
                        def run(self, output_names, input_feed, run_options=None):
                            # This ONNX release expects a float speed. The wrapper's
                            # newer-export path sends an integer, including at fractional rates.
                            if "input_ids" in input_feed:
                                input_feed = {**input_feed, "speed": np.array([self.speech_rate], dtype=np.float32)}
                            return super().run(output_names, input_feed, run_options)

                    session = KokoroV1Session(
                        str(self.model_path), sess_options=options, providers=["CPUExecutionProvider"],
                    )
                    engine = Kokoro.from_session(session, str(self.voice_path))
                    # Load the curated voices into memory so Windows can release the pack file.
                    with engine.voices as voice_pack:
                        engine.voices = {name: sum(voice_pack[part] * share for part, share in BLENDS[name]) if name in BLENDS else voice_pack[name]
                                         for _, name, _ in self.usable_voices().values()}
                    self._engine = engine
                self._engine.sess.speech_rate = rate
                if language == "hi":
                    spoken = _LANGUAGE_MARK.sub("", self._engine.tokenizer.phonemize(clean, language))
                    spoken = unicodedata.normalize("NFD", spoken).strip()
                    if not spoken:
                        raise ValueError("nothing pronounceable")
                    samples, sample_rate = self._engine.create(spoken, voice, speed=rate, lang=language, is_phonemes=True)
                else:
                    samples, sample_rate = self._engine.create(clean, voice, speed=rate, lang=language)

            pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2")
            output = io.BytesIO()
            with wave.open(output, "wb") as stream:
                stream.setnchannels(1)
                stream.setsampwidth(2)
                stream.setframerate(sample_rate)
                stream.writeframes(pcm.tobytes())
            return output.getvalue()
        except Exception as exc:
            raise VoiceError(503, "voice_unavailable", "Kokoro could not generate speech.") from exc
