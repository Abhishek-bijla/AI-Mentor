"""Kokoro voice list follows the local pack (Hindi only when present) and voice warm-up state is reported."""
import zipfile

from modules.voice.kokoro import KokoroVoice


def fake_pack(path, names):
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w") as z:
        for n in names:
            z.writestr(f"{n}.npy", b"\x93NUMPY")


def test_hindi_voices_only_when_in_pack(tmp_path, monkeypatch):
    k = KokoroVoice(tmp_path)
    fake_pack(k.voice_path, ["af_heart", "am_adam", "bf_emma"])
    k.model_path.write_bytes(b"onnx")
    monkeypatch.setattr("modules.voice.kokoro.find_spec", lambda name: object())
    ids = {v["id"] for v in k.catalog()["voices"]}
    assert "kokoro-heart" in ids and not any("hindi" in i for i in ids)
    assert "kokoro-bella" not in ids  # not in this pack either
    fake_pack(k.voice_path, ["af_heart", "hf_alpha", "hm_omega"])
    import os, time
    os.utime(k.voice_path, (time.time() + 5, time.time() + 5))  # pack changed → cache refreshed
    voices = {v["id"]: v["language"] for v in k.catalog()["voices"]}
    assert voices == {"kokoro-heart": "en-us", "kokoro-hindi-alpha": "hi", "kokoro-hindi-omega": "hi"}
    assert k.catalog()["loaded"] is False


def test_unreadable_pack_keeps_english_only(tmp_path, monkeypatch):
    k = KokoroVoice(tmp_path)
    k.voice_path.parent.mkdir(parents=True)
    k.voice_path.write_bytes(b"not a zip")
    k.model_path.write_bytes(b"onnx")
    monkeypatch.setattr("modules.voice.kokoro.find_spec", lambda name: object())
    langs = {v["language"] for v in k.catalog()["voices"]}
    assert "hi" not in langs and "en-us" in langs


def test_stt_status_reports_warm_up(make_client, monkeypatch):
    monkeypatch.setenv("MENTOROS_VOICE_WARMUP", "0")
    client, _ = make_client()
    with client:  # lifespan runs the warm-up hook
        st = client.get("/api/voice/stt").json()
    assert st["warm_up"]["state"] == "off"


def test_warm_up_loads_whisper_in_background(make_client, monkeypatch):
    from tests.integration.test_stt import FakeModel, _install_model
    monkeypatch.setenv("MENTOROS_VOICE_WARMUP", "1")
    monkeypatch.setenv("MENTOROS_VOICE_WARMUP_DELAY", "0")
    monkeypatch.setattr("modules.viz.service.memory_gb", lambda: (32.0, 16.0))
    client, app = make_client(stt_factory=FakeModel)
    _install_model(app)
    import time
    with client:
        for _ in range(50):
            st = client.get("/api/voice/stt").json()
            if st["warm_up"]["state"] == "done":
                break
            time.sleep(0.05)
    assert st["warm_up"]["state"] == "done" and st["warm_up"]["stt"] is True and st["loaded"] is True


def test_warm_up_skipped_when_ram_is_low(make_client, monkeypatch):
    monkeypatch.setenv("MENTOROS_VOICE_WARMUP", "1")
    monkeypatch.setenv("MENTOROS_VOICE_WARMUP_DELAY", "0")
    monkeypatch.setattr("modules.viz.service.memory_gb", lambda: (32.0, 1.2))
    client, _ = make_client()
    import time
    with client:
        for _ in range(50):
            st = client.get("/api/voice/stt").json()
            if st["warm_up"]["state"] == "skipped":
                break
            time.sleep(0.05)
    assert st["warm_up"]["state"] == "skipped" and "1.2 GB" in st["warm_up"]["detail"]


def test_mixed_voice_needs_both_of_its_parts(tmp_path, monkeypatch):
    k = KokoroVoice(tmp_path)
    monkeypatch.setattr("modules.voice.kokoro.find_spec", lambda name: object())
    fake_pack(k.voice_path, ["af_heart", "af_bella"])
    k.model_path.write_bytes(b"onnx")
    assert "kokoro-aiko" in {v["id"] for v in k.catalog()["voices"]}
