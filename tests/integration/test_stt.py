"""Speech-to-text API with a fake whisper model (the real one is tested on Windows by Codex)."""
from types import SimpleNamespace


class FakeModel:
    seen: list = []

    def __init__(self, path):
        self.path = path

    def transcribe(self, file, **kw):
        FakeModel.seen.append((open(file, "rb").read(), kw))
        if open(file, "rb").read() == b"OggSgarbage":
            raise RuntimeError("Invalid data found when processing input")
        segs = [SimpleNamespace(text=" mujhe recursion samjhao "), SimpleNamespace(text=" please. ")]
        return iter(segs), SimpleNamespace(language="hi", duration=3.2)


def _install_model(app):
    d = app.state.cfg.data_dir / "models" / "whisper" / "small"
    d.mkdir(parents=True)
    (d / "model.bin").write_bytes(b"x")


def test_stt_unavailable_without_model(make_client):
    client, _ = make_client(stt_factory=FakeModel)
    st = client.get("/api/voice/stt").json()
    assert st["available"] is False and "install.ps1" in st["detail"]
    r = client.post("/api/voice/transcribe", files={"audio": ("a.webm", b"OggSabc", "audio/webm")})
    assert r.status_code == 503 and r.json()["error"]["code"] == "stt_unavailable"
    assert client.get("/api/health").json()["features"]["voice_stt"] == "not_available"


def test_stt_transcribes_and_deletes_audio(make_client):
    client, app = make_client(stt_factory=FakeModel)
    _install_model(app)
    st = client.get("/api/voice/stt").json()
    assert {k: st[k] for k in ("available", "model", "loaded")} == {"available": True, "model": "small", "loaded": False}
    assert client.get("/api/health").json()["features"]["voice_stt"] == "faster-whisper"
    r = client.post("/api/voice/transcribe?language=hinglish", files={"audio": ("rec.webm", b"OggSaudio-bytes", "audio/webm")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["text"] == "mujhe recursion samjhao please." and body["language"] == "hi" and body["model"] == "small"
    data, kw = FakeModel.seen[-1]
    assert data == b"OggSaudio-bytes" and kw["language"] is None and kw["vad_filter"] is True
    client.post("/api/voice/transcribe?language=hindi", files={"audio": ("rec.webm", b"OggSx", "audio/webm")})
    assert FakeModel.seen[-1][1]["language"] == "hi"
    assert not any((app.state.cfg.data_dir / "tmp").iterdir())  # recordings are never kept
    bad = client.post("/api/voice/transcribe", files={"audio": ("rec.webm", b"OggSgarbage", "audio/webm")})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "audio_unreadable"
    assert client.post("/api/voice/transcribe?language=tamil", files={"audio": ("r.webm", b"OggSx", "audio/webm")}).status_code == 422
    big = client.post("/api/voice/transcribe", files={"audio": ("r.webm", b"0" * (15 * 1024 * 1024 + 5), "audio/webm")})
    assert big.status_code == 413
    assert client.post("/api/voice/transcribe", files={"audio": ("r.webm", b"", "audio/webm")}).status_code == 422


def test_stt_hinglish_and_vad_knobs(make_client, monkeypatch):
    client, app = make_client(stt_factory=FakeModel)
    _install_model(app)
    monkeypatch.setenv("MENTOROS_STT_HINGLISH_LANG", "en")
    monkeypatch.setenv("MENTOROS_STT_VAD", "0")
    client.post("/api/voice/transcribe?language=hinglish", files={"audio": ("r.webm", b"OggSx", "audio/webm")})
    assert FakeModel.seen[-1][1]["language"] == "en" and FakeModel.seen[-1][1]["vad_filter"] is False
    monkeypatch.setenv("MENTOROS_STT_HINGLISH_LANG", "fr")  # invalid → auto-detect
    client.post("/api/voice/transcribe?language=hinglish", files={"audio": ("r.webm", b"OggSx", "audio/webm")})
    assert FakeModel.seen[-1][1]["language"] is None


def test_stt_retries_failed_model_load(make_client, monkeypatch):
    import modules.voice.stt as stt_mod

    attempts = {"n": 0}

    def flaky(path):
        attempts["n"] += 1
        if attempts["n"] == 1:
            raise OSError("model.bin is corrupt")
        return FakeModel(path)
    client, app = make_client(stt_factory=flaky)
    _install_model(app)
    up = lambda: client.post("/api/voice/transcribe", files={"audio": ("r.webm", b"OggSx", "audio/webm")})
    assert up().status_code == 503
    assert client.get("/api/voice/stt").json()["available"] is False
    assert up().status_code == 503 and attempts["n"] == 1  # no hammering within the retry window
    monkeypatch.setattr(stt_mod, "RETRY_LOAD_S", 0.0)
    assert up().status_code == 200 and attempts["n"] == 2  # fixed model loads without restarting the app
    assert client.get("/api/voice/stt").json()["available"] is True
