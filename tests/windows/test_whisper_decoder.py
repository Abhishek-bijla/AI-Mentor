import io
import wave

import pytest


def test_optional_whisper_decoder_reads_a_wav():
    pytest.importorskip("faster_whisper")
    from faster_whisper.audio import decode_audio

    sample_rate = 16_000
    audio_file = io.BytesIO()
    with wave.open(audio_file, "wb") as wav:
        wav.setparams((1, 2, sample_rate, 0, "NONE", "not compressed"))
        wav.writeframes(b"\0\0" * (sample_rate // 4))
    audio_file.seek(0)

    decoded = decode_audio(audio_file, sampling_rate=sample_rate)

    assert len(decoded) == sample_rate // 4
