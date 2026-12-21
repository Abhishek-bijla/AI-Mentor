import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from fastapi.testclient import TestClient  # noqa: E402

from app import db as dbmod  # noqa: E402
from app.config import Config  # noqa: E402
from app.main import create_app  # noqa: E402
from modules.llm.fixture import FixtureLLM  # noqa: E402

TOKEN = "t" * 40


@pytest.fixture
def make_client(tmp_path, monkeypatch):
    monkeypatch.setenv("MENTOROS_TOKEN", TOKEN)
    monkeypatch.setenv("MENTOROS_EXTRA_HOSTS", "testserver")
    monkeypatch.setenv("MENTOROS_VOICE_WARMUP", "0")  # tests that need warm-up switch it on
    dbmod.set_clock(None)
    clients = []

    def _make(llm=None, data_dir=None, stt_factory=None):
        cfg = Config(data_dir=data_dir or tmp_path / "data", llm_mode="fixture", ui_dist=tmp_path / "nodist")
        app = create_app(cfg, llm=llm or FixtureLLM(), stt_factory=stt_factory)
        c = TestClient(app, base_url="http://testserver")
        c.headers.update({"X-MentorOS-Token": TOKEN})
        clients.append(app)
        return c, app

    yield _make
    for app in clients:
        app.state.db.close()
    dbmod.set_clock(None)


@pytest.fixture
def client(make_client):
    return make_client()[0]
