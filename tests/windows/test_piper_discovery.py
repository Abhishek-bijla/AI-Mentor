import os
from pathlib import Path

import pytest


@pytest.mark.skipif(os.name != "nt", reason="Windows searches for executables in the launch directory")
def test_voice_catalog_ignores_piper_in_windows_launch_directory(tmp_path, make_client, monkeypatch):
    launch_dir = tmp_path / "launch"
    launch_dir.mkdir()
    (launch_dir / "piper.exe").touch()

    profile = tmp_path / "profile"
    voices = profile / "voices"
    voices.mkdir(parents=True)
    (voices / "fixture.onnx").touch()
    client, _ = make_client(data_dir=profile)

    monkeypatch.chdir(launch_dir)
    monkeypatch.setenv("PATH", str(Path(os.environ["SystemRoot"]) / "System32"))
    monkeypatch.delenv("MENTOROS_PIPER", raising=False)
    monkeypatch.setenv("NoDefaultCurrentDirectoryInExePath", "1")
    monkeypatch.delenv("NoDefaultCurrentDirectoryInExePath")

    response = client.get("/api/voice/voices")
    assert response.is_success, response.text
    piper = response.json()["piper"]
    assert [voice["id"] for voice in piper["voices"]] == ["fixture"]
    assert piper["available"] is False
