"""Runtime configuration. Everything is local; no remote endpoints are configurable except Ollama on loopback."""
from __future__ import annotations

import os
import secrets
from dataclasses import dataclass, field
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]


def _env(name: str, default: str) -> str:
    return os.environ.get(name, default)


@dataclass
class Config:
    data_dir: Path = field(default_factory=lambda: Path(_env("MENTOROS_DATA_DIR", str(ROOT / "data"))))
    host: str = "127.0.0.1"
    port: int = int(_env("MENTOROS_PORT", "8765"))
    llm_mode: str = _env("MENTOROS_LLM", "ollama")  # "ollama" | "fixture"
    ollama_url: str = _env("MENTOROS_OLLAMA_URL", "http://127.0.0.1:11434")
    model: str = _env("MENTOROS_MODEL", "gpt-oss:20b")
    first_token_timeout_s: float = float(_env("MENTOROS_FIRST_TOKEN_TIMEOUT", "300"))
    total_timeout_s: float = float(_env("MENTOROS_TOTAL_TIMEOUT", "900"))
    max_upload_bytes: int = 5_000_000_000
    ui_dist: Path = field(default_factory=lambda: Path(_env("MENTOROS_UI_DIST", str(ROOT / "apps" / "desktop" / "dist"))))
    extra_origins: tuple[str, ...] = ("http://127.0.0.1:5173", "http://localhost:5173")
    # Extra Host headers to accept (tests: "testserver"; a pentest container: "host.docker.internal:8765").
    extra_hosts: tuple[str, ...] = field(default_factory=lambda: tuple(
        h.strip() for h in _env("MENTOROS_EXTRA_HOSTS", "").split(",") if h.strip()))
    token: str = ""

    def __post_init__(self) -> None:
        try:
            ollama = httpx.URL(self.ollama_url)
        except httpx.InvalidURL as exc:
            raise ValueError("MENTOROS_OLLAMA_URL must be a valid loopback URL") from exc
        if ollama.scheme != "http" or ollama.host not in {"127.0.0.1", "localhost", "::1"}:
            raise ValueError("MENTOROS_OLLAMA_URL must point at loopback (offline-only policy)")
        if self.llm_mode not in ("ollama", "fixture"):
            raise ValueError("MENTOROS_LLM must be 'ollama' or 'fixture'")
        model_name = self.model.casefold()
        if self.llm_mode == "ollama" and (
            model_name.endswith((":cloud", "-cloud")) or "." in model_name.split("/")[0] and "/" in model_name
        ):
            raise ValueError("MENTOROS_MODEL must identify a local model")
        self.data_dir = self.data_dir.resolve()
        self.ui_dist = self.ui_dist.resolve()
        if self.data_dir.is_relative_to(self.ui_dist) or self.ui_dist.is_relative_to(self.data_dir):
            raise ValueError("UI and private data directories must be separate")
        self.data_dir.mkdir(parents=True, exist_ok=True)
        for sub in ("documents", "backups"):
            (self.data_dir / sub).mkdir(exist_ok=True)
        self.token = self._load_token()

    @property
    def db_path(self) -> Path:
        return self.data_dir / "mentoros.db"

    @property
    def allowed_origins(self) -> set[str]:
        return {f"http://127.0.0.1:{self.port}", f"http://localhost:{self.port}", *self.extra_origins}

    def _load_token(self) -> str:
        env = os.environ.get("MENTOROS_TOKEN")
        if env:
            return env
        p = self.data_dir / ".token"
        if p.exists():
            t = p.read_text().strip()
            if len(t) >= 32:
                return t
        t = secrets.token_urlsafe(32)
        p.touch(mode=0o600, exist_ok=True)  # owner-only on POSIX; Windows inherits the profile ACL
        p.write_text(t)
        return t
