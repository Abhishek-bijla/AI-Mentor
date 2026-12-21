"""Speech clean-up: trimmed silence, levelled loudness, no clipping, click-free edges — numpy and pure-Python paths."""
import io
import math
import struct
import sys
import wave

import pytest

from modules.voice import mastering
from modules.voice.mastering import master_wav

RATE = 16000


def make_wav(samples, rate=RATE, channels=1):
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(struct.pack(f"<{len(samples)}h", *[max(-32768, min(32767, int(v))) for v in samples]))
    return out.getvalue()


def read(wav):
    with wave.open(io.BytesIO(wav)) as r:
        return r.getframerate(), list(struct.unpack(f"<{r.getnframes()}h", r.readframes(r.getnframes())))


def speechy(amp, secs=0.6, lead=0.5, tail=0.5, dc=0):
    """silence – a 'voiced' tone with an envelope – silence, optional DC offset."""
    n_lead, n_s, n_tail = int(lead * RATE), int(secs * RATE), int(tail * RATE)
    tone = [amp * math.sin(2 * math.pi * 220 * i / RATE) * (0.6 + 0.4 * math.sin(2 * math.pi * 4 * i / RATE)) for i in range(n_s)]
    return [dc] * n_lead + [v + dc for v in tone] + [dc] * n_tail


def rms_db(x):
    r = math.sqrt(sum((v / 32768) ** 2 for v in x) / len(x))
    return 20 * math.log10(r) if r else -120


@pytest.fixture(params=["numpy", "pure"])
def path(request, monkeypatch):
    if request.param == "pure":
        monkeypatch.setitem(sys.modules, "numpy", None)  # import numpy → ImportError
    else:
        pytest.importorskip("numpy")
    return request.param


def test_quiet_and_loud_voices_come_out_at_the_same_level(path):
    quiet = read(master_wav(make_wav(speechy(2500))))[1]  # realistic quiet TTS (≈ -28 dBFS)
    loud = read(master_wav(make_wav(speechy(12000))))[1]
    assert abs(rms_db(quiet) - rms_db(loud)) < 1.5
    assert -24 < rms_db(loud) < -15


def test_dead_air_trimmed_and_edges_click_free(path):
    rate, out = read(master_wav(make_wav(speechy(8000, lead=0.8, tail=0.8))))
    assert rate == RATE
    assert len(out) < int((0.8 + 0.6 + 0.8) * RATE * 0.6)  # most of the 1.6 s of silence is gone
    assert len(out) > int(0.6 * RATE)  # the speech itself is kept
    assert abs(out[0]) < 200 and abs(out[-1]) < 200  # faded in/out: no click


def test_no_clipping_and_dc_removed(path):
    hot = speechy(32000, dc=3000)  # near full scale plus a DC offset
    out = read(master_wav(make_wav(hot)))[1]
    assert max(abs(v) for v in out) <= int(32768 * 10 ** (-1.5 / 20)) + 400
    assert abs(sum(out) / len(out)) < 300


def test_odd_input_is_returned_unchanged():
    assert master_wav(b"not a wav") == b"not a wav"
    silent = make_wav([0] * 4000)
    assert read(master_wav(silent))[0] == RATE  # still a valid wav


def test_speak_endpoint_masters_audio(make_client, monkeypatch):
    client, app = make_client()
    import modules.voice.piper as piper_mod
    raw = make_wav(speechy(500))
    monkeypatch.setattr(piper_mod.Piper, "speak", lambda self, text, vid, rate: raw)
    r = client.post("/api/voice/speak", json={"text": "hello", "voice_id": "", "rate": 1.0})
    assert r.status_code == 200 and r.headers["x-mentoros-audio"] == "mastered"
    assert rms_db(read(r.content)[1]) > rms_db(read(raw)[1]) + 6  # quiet input was levelled up
