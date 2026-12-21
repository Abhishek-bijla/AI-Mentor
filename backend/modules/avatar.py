"""The learner's own 3D tutor model (VRM, e.g. made in VRoid Studio). Stored privately in data/avatar/.

Only a self-contained binary glTF 2.0 with a VRM extension is accepted: every buffer and image must be embedded, so
loading the model can never reach the network or other files on the laptop."""
from __future__ import annotations

import json
import os
import struct
import tempfile
from pathlib import Path
from typing import Any, BinaryIO

MAX_AVATAR_BYTES = 100 * 1024 * 1024
GLB_MAGIC = 0x46546C67  # b"glTF"
CHUNK_JSON = 0x4E4F534A  # b"JSON"
VRM_EXTENSIONS = {"VRM", "VRMC_vrm"}


class AvatarError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def inspect_vrm(head: bytes, total_size: int) -> dict[str, Any]:
    """Validate the GLB header + JSON chunk. Returns {"version": "0.x"|"1.0", "title": str}."""
    if len(head) < 20:
        raise AvatarError(422, "not_vrm", "That file is too small to be a 3D model.")
    magic, version, length = struct.unpack_from("<III", head, 0)
    if magic != GLB_MAGIC or version != 2:
        raise AvatarError(422, "not_vrm", "Not a VRM/GLB 3D model (expected binary glTF 2.0).")
    if length != total_size:
        raise AvatarError(422, "not_vrm", "The model file is incomplete or damaged.")
    json_len, json_type = struct.unpack_from("<II", head, 12)
    if json_type != CHUNK_JSON or json_len > len(head) - 20 or json_len > 32 * 1024 * 1024:
        raise AvatarError(422, "not_vrm", "The model's description block is missing or too large.")
    try:
        doc = json.loads(head[20:20 + json_len].decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise AvatarError(422, "not_vrm", "The model's description block is not valid JSON.")
    if not isinstance(doc, dict):
        raise AvatarError(422, "not_vrm", "The model's description block is not valid.")
    used = set(doc.get("extensionsUsed") or []) | set((doc.get("extensions") or {}).keys())
    if not used & VRM_EXTENSIONS:
        raise AvatarError(422, "not_vrm", "This is a glTF model but not a VRM avatar (export it as .vrm from VRoid "
                                          "Studio or another VRM tool).")
    for kind in ("buffers", "images"):
        for item in doc.get(kind) or []:
            if isinstance(item, dict) and item.get("uri") is not None:
                raise AvatarError(422, "external_reference", "The model links to outside files or web addresses. "
                                                             "Export it with everything embedded (a single .vrm).")
    ext = doc.get("extensions") or {}
    if "VRMC_vrm" in ext:
        meta = (ext["VRMC_vrm"] or {}).get("meta") or {}
        version, title = "1.0", meta.get("name") or ""
    else:
        meta = (ext.get("VRM") or {}).get("meta") or {}
        version, title = "0.x", meta.get("title") or ""
    return {"version": version, "title": str(title)[:80]}


class AvatarStore:
    def __init__(self, data_dir: Path):
        self.dir = data_dir / "avatar"
        self.path = self.dir / "model.vrm"
        self.meta_path = self.dir / "model.json"

    def status(self) -> dict[str, Any]:
        if not self.path.is_file():
            return {"available": False}
        try:
            meta = json.loads(self.meta_path.read_text("utf-8"))
        except (OSError, ValueError):
            meta = {}
        return {"available": True, "bytes": self.path.stat().st_size, "name": meta.get("name", "model.vrm"),
                "title": meta.get("title", ""), "vrm_version": meta.get("version", "")}

    def save(self, filename: str, src: BinaryIO) -> dict[str, Any]:
        name = Path(filename or "model.vrm").name[:120]
        if not name.lower().endswith((".vrm", ".glb")):
            raise AvatarError(422, "not_vrm", "Choose a .vrm file (VRoid Studio: Export → Export as VRM).")
        self.dir.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(suffix=".vrm", dir=self.dir)
        size = 0
        head = bytearray()
        try:
            with os.fdopen(fd, "wb") as out:
                while True:
                    chunk = src.read(1024 * 1024)
                    if not chunk:
                        break
                    size += len(chunk)
                    if size > MAX_AVATAR_BYTES:
                        raise AvatarError(413, "too_large", "The model is larger than 100 MB.")
                    if len(head) < 32 * 1024 * 1024 + 20:
                        head += chunk[: 32 * 1024 * 1024 + 20 - len(head)]
                    out.write(chunk)
            info = inspect_vrm(bytes(head), size)
            os.replace(tmp, self.path)
            tmp = ""
            self.meta_path.write_text(json.dumps({"name": name, **info}), "utf-8")
        finally:
            if tmp:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
        return self.status()

    def delete(self) -> None:
        for p in (self.path, self.meta_path):
            p.unlink(missing_ok=True)
