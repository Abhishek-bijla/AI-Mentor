from io import BytesIO, TextIOWrapper

from scripts import smoke_real


def test_smoke_console_preserves_model_text_in_report(monkeypatch):
    sample = "A nonbreaking\u2011hyphen and Hindi \u0939\u093f\u0902\u0926\u0940."
    with TextIOWrapper(BytesIO(), encoding="cp1252") as console:
        with monkeypatch.context() as context:
            context.setattr(smoke_real.sys, "stdout", console)
            context.setattr(smoke_real, "RESULTS", [])
            assert smoke_real.check("model output", True, sample)
            assert smoke_real.RESULTS[-1]["detail"] == sample

        console.flush()
        assert b"nonbreaking\\u2011hyphen" in console.buffer.getvalue()
