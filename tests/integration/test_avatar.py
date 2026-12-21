"""The learner's own VRM tutor model: only self-contained VRM GLBs are accepted."""
import json
import struct


def glb(doc: dict, bin_bytes: bytes = b"\0" * 8) -> bytes:
    j = json.dumps(doc).encode()
    j += b" " * (-len(j) % 4)
    body = struct.pack("<II", len(j), 0x4E4F534A) + j + struct.pack("<II", len(bin_bytes), 0x004E4942) + bin_bytes
    return struct.pack("<III", 0x46546C67, 2, 12 + len(body)) + body


VRM1 = {"asset": {"version": "2.0"}, "extensionsUsed": ["VRMC_vrm"],
        "extensions": {"VRMC_vrm": {"meta": {"name": "My Sensei"}}}, "buffers": [{"byteLength": 8}]}


def up(client, data, name="me.vrm"):
    return client.post("/api/avatar/model", files={"file": (name, data, "application/octet-stream")})


def test_upload_status_file_delete(client):
    assert client.get("/api/avatar/model").json() == {"available": False}
    r = up(client, glb(VRM1))
    assert r.status_code == 200, r.text
    st = r.json()
    assert st["available"] and st["title"] == "My Sensei" and st["vrm_version"] == "1.0"
    f = client.get("/api/avatar/model/file")
    assert f.status_code == 200 and f.content[:4] == b"glTF" and f.headers["cache-control"] == "no-store"
    assert client.delete("/api/avatar/model").json() == {"deleted": True}
    assert client.get("/api/avatar/model").json() == {"available": False}
    assert client.get("/api/avatar/model/file").status_code == 404


def test_vrm0_is_accepted():
    from modules.avatar import inspect_vrm
    data = glb({"asset": {"version": "2.0"}, "extensions": {"VRM": {"meta": {"title": "Old"}}}})
    assert inspect_vrm(data, len(data)) == {"version": "0.x", "title": "Old"}


def test_rejects_non_vrm_and_external_links(client):
    assert up(client, b"hello world, not a model").json()["error"]["code"] == "not_vrm"
    plain = glb({"asset": {"version": "2.0"}})
    assert up(client, plain).json()["error"]["code"] == "not_vrm"  # glTF but no VRM extension
    linked = dict(VRM1, images=[{"uri": "https://example.com/skin.png"}])
    r = up(client, glb(linked))
    assert r.status_code == 422 and r.json()["error"]["code"] == "external_reference"
    assert up(client, glb(VRM1), name="me.exe").status_code == 422
    truncated = glb(VRM1)[:-4]
    assert up(client, truncated).json()["error"]["code"] == "not_vrm"
    assert client.get("/api/avatar/model").json() == {"available": False}  # nothing half-saved
    assert not [p for p in (client.app.state.cfg.data_dir / "avatar").glob("*.vrm") if p.name != "model.vrm"]


def test_delete_all_data_removes_avatar(client):
    up(client, glb(VRM1))
    client.request("DELETE", "/api/data", json={"confirm": "DELETE"})
    assert client.get("/api/avatar/model").json() == {"available": False}
