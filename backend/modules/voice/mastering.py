"""Clean up synthesized speech before it is played (both Piper and Kokoro), so every voice sounds clear and even:

1. remove DC offset and low rumble (gentle high-pass ≈ 70 Hz),
2. trim dead air at the start/end (keeps a short natural lead-in and tail),
3. level loudness: speech RMS to -19 dBFS (gain limited to ±12 dB), so voices and sentences match,
4. soft peak limiter at -1.5 dBFS (no harsh clipping),
5. short raised-cosine fades, so consecutive sentence chunks never click.

Works on 16-bit mono/stereo PCM WAV. Uses numpy when installed (it ships with Kokoro); otherwise a pure-Python path
(slower, so very long clips only get the cheap steps). Anything that isn't a 16-bit PCM WAV is returned unchanged."""
from __future__ import annotations

import io
import math
import wave
from array import array

TARGET_DBFS = -19.0
MAX_GAIN_DB = 12.0
LIMIT_DBFS = -1.5
SILENCE_DBFS = -48.0
LEAD_S, TAIL_S = 0.04, 0.09
FADE_IN_S, FADE_OUT_S = 0.006, 0.012
PURE_PY_MAX_SAMPLES = 1_500_000  # ~60 s at 24 kHz; longer clips skip the per-sample steps without numpy


def _db_to_amp(db: float) -> float:
    return 10 ** (db / 20)


def _read(wav: bytes):
    with wave.open(io.BytesIO(wav), "rb") as r:
        if r.getsampwidth() != 2 or r.getcomptype() != "NONE":
            return None
        return r.getnchannels(), r.getframerate(), r.readframes(r.getnframes())


def _write(channels: int, rate: int, pcm: bytes) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


def _frame_rms(x, rate: int, frame_s: float = 0.01):
    n = max(1, int(rate * frame_s))
    out = []
    for i in range(0, len(x), n):
        seg = x[i:i + n]
        out.append(math.sqrt(sum(v * v for v in seg) / len(seg)) if len(seg) else 0.0)
    return out, n


def master_wav(wav: bytes) -> bytes:
    """Return a cleaned-up WAV (same rate/channels). Never raises for odd input: falls back to the original bytes."""
    try:
        info = _read(wav)
    except (wave.Error, EOFError):
        return wav
    if not info:
        return wav
    channels, rate, raw = info
    if not raw or rate <= 0:
        return wav
    try:
        import numpy as np  # noqa: F401
        return _master_numpy(channels, rate, raw)
    except ImportError:
        return _master_pure(channels, rate, raw)


# ---------------------------------------------------------------- numpy path
def _master_numpy(channels: int, rate: int, raw: bytes) -> bytes:
    import numpy as np
    x = np.frombuffer(raw, dtype="<i2").astype(np.float64) / 32768.0
    if channels > 1:
        x = x[: len(x) - len(x) % channels].reshape(-1, channels).mean(axis=1)
    if x.size < 16:
        return _write(1, rate, raw if channels == 1 else (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
    # 1) DC + rumble: subtract a ~1/60 s moving average (a gentle high-pass).
    x = x - x.mean()
    n = max(2, rate // 60)
    c = np.cumsum(np.concatenate(([0.0], x)))
    avg = (c[n:] - c[:-n]) / n
    avg = np.concatenate((np.full(n // 2, avg[0]), avg, np.full(x.size - avg.size - n // 2, avg[-1])))
    x = x - avg
    # 2) trim silence by 10 ms frames
    f = max(1, int(rate * 0.01))
    frames = x[: x.size - x.size % f].reshape(-1, f) if x.size >= f else x.reshape(1, -1)
    rms = np.sqrt((frames ** 2).mean(axis=1))
    loud = np.nonzero(rms > _db_to_amp(SILENCE_DBFS))[0]
    if loud.size:
        start = max(0, loud[0] * f - int(LEAD_S * rate))
        end = min(x.size, (loud[-1] + 1) * f + int(TAIL_S * rate))
        x = x[start:end]
        active = rms[loud[0]:loud[-1] + 1]
        active = active[active > _db_to_amp(SILENCE_DBFS)]
        speech_rms = float(np.sqrt((active ** 2).mean())) if active.size else 0.0
    else:
        speech_rms = 0.0
    # 3) loudness
    if speech_rms > 0:
        gain_db = max(-MAX_GAIN_DB, min(MAX_GAIN_DB, TARGET_DBFS - 20 * math.log10(speech_rms)))
        x = x * _db_to_amp(gain_db)
    # 4) soft limiter
    t = _db_to_amp(LIMIT_DBFS)
    a = np.abs(x)
    over = a > t
    x[over] = np.sign(x[over]) * (t + (1 - t) * np.tanh((a[over] - t) / (1 - t)))
    # 5) fades
    fi, fo = min(x.size, int(FADE_IN_S * rate)), min(x.size, int(FADE_OUT_S * rate))
    if fi:
        x[:fi] *= 0.5 - 0.5 * np.cos(np.linspace(0, math.pi, fi))
    if fo:
        x[-fo:] *= 0.5 + 0.5 * np.cos(np.linspace(0, math.pi, fo))
    return _write(1, rate, (np.clip(x, -1, 1) * 32767).round().astype("<i2").tobytes())


# ---------------------------------------------------------------- pure-Python path
def _master_pure(channels: int, rate: int, raw: bytes) -> bytes:
    pcm = array("h")
    pcm.frombytes(raw)
    if channels > 1:
        m = len(pcm) - len(pcm) % channels
        x = [sum(pcm[i:i + channels]) / (channels * 32768.0) for i in range(0, m, channels)]
    else:
        x = [v / 32768.0 for v in pcm]
    if len(x) < 16:
        return _write(1, rate, array("h", (int(max(-1, min(1, v)) * 32767) for v in x)).tobytes())
    heavy = len(x) <= PURE_PY_MAX_SAMPLES
    mean = sum(x) / len(x)
    x = [v - mean for v in x]
    if heavy:  # moving-average high-pass (running sum, O(n))
        n = max(2, rate // 60)
        half = n // 2
        acc, avg = 0.0, []
        for i, v in enumerate(x):
            acc += v
            if i >= n:
                acc -= x[i - n]
            avg.append(acc / min(i + 1, n))
        avg = avg[half:] + [avg[-1]] * half  # centre the window
        x = [v - a for v, a in zip(x, avg)]
    rms, f = _frame_rms(x, rate)
    thr = _db_to_amp(SILENCE_DBFS)
    loud = [i for i, r in enumerate(rms) if r > thr]
    speech_rms = 0.0
    if loud:
        start = max(0, loud[0] * f - int(LEAD_S * rate))
        end = min(len(x), (loud[-1] + 1) * f + int(TAIL_S * rate))
        x = x[start:end]
        act = [rms[i] for i in loud]
        speech_rms = math.sqrt(sum(r * r for r in act) / len(act))
    gain = 1.0
    if speech_rms > 0:
        gain = _db_to_amp(max(-MAX_GAIN_DB, min(MAX_GAIN_DB, TARGET_DBFS - 20 * math.log10(speech_rms))))
    t = _db_to_amp(LIMIT_DBFS)
    fi, fo = min(len(x), int(FADE_IN_S * rate)), min(len(x), int(FADE_OUT_S * rate))
    out = array("h")
    n_all = len(x)
    for i, v in enumerate(x):
        v *= gain
        a = abs(v)
        if a > t:
            v = math.copysign(t + (1 - t) * math.tanh((a - t) / (1 - t)), v)
        if i < fi:
            v *= 0.5 - 0.5 * math.cos(math.pi * i / max(1, fi - 1))
        elif i >= n_all - fo:
            k = i - (n_all - fo)
            v *= 0.5 + 0.5 * math.cos(math.pi * k / max(1, fo - 1))
        out.append(int(round(max(-1.0, min(1.0, v)) * 32767)))
    return _write(1, rate, out.tobytes())
