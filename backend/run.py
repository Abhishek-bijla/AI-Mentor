"""Start the MentorOS backend: python backend/run.py  (binds 127.0.0.1 only)."""
from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import uvicorn  # noqa: E402

from app.config import Config  # noqa: E402
from app.main import create_app  # noqa: E402

if __name__ == "__main__":
    cfg = Config()
    app = create_app(cfg)
    print(f"MentorOS on http://127.0.0.1:{cfg.port}  (LLM mode: {cfg.llm_mode}, model: {cfg.model})", flush=True)
    uvicorn.run(app, host="127.0.0.1", port=cfg.port, log_level=os.environ.get("MENTOROS_LOG", "warning"),
                access_log=False)
