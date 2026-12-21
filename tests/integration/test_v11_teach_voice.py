import json
import os
import stat
import subprocess
import sys
from types import SimpleNamespace

from modules.voice import piper

BOOK = ("Chapter 1. Variables\n\nA variable is a named place to keep a value. You can change it later.\n\n" * 6
        + "\f" + "Chapter 2. Loops\n\nA loop repeats a block of code. The for loop walks through items one by one.\n\n" * 6)


def stream(client, payload):
    with client.stream("POST", "/api/chat/stream", json=payload) as r:
        body = "".join(r.iter_text())
    blocks = [b for b in body.strip().split("\n\n") if b]
    return [(b.split("\n")[0][7:], json.loads(b.split("data: ", 1)[1])) for b in blocks]


def test_pages_and_teach_mode(make_client):
    client, app = make_client()
    d = client.post("/api/documents/import", files={"file": ("python book.txt", BOOK.encode(), "text/plain")}).json()
    pages = client.get(f"/api/documents/{d['id']}/pages").json()
    assert [p["page"] for p in pages] == [1, 2]
    assert pages[1]["heading"].startswith("Chapter 2") and pages[1]["chars"] > 100
    ev = stream(client, {"message": "Teach me page 2", "use_documents": True,
                         "teach": {"document_id": d["id"], "page": 2}})
    meta = ev[0][1]
    assert meta["citations"][0]["page"] == 2 and "loop" in meta["citations"][0]["snippet"].lower()
    system = app.state.llm.calls[-1]["messages"][0]["content"]
    assert "TEACH MODE" in system and "page 2" in system and "ROLE: friend" in system  # friend is default
    assert "The for loop walks through items" in system
    assert ev[-1][0] == "done"
    # follow-up in same session keeps history
    ev2 = stream(client, {"session_id": meta["session_id"], "message": "What is a for loop?", "role": "friend",
                          "use_documents": True, "teach": {"document_id": d["id"], "page": 2}})
    msgs = app.state.llm.calls[-1]["messages"]
    assert [m["role"] for m in msgs] == ["system", "user", "assistant", "user"]
    bad = client.post("/api/chat/stream", json={"message": "x", "use_documents": True,
                                                "teach": {"document_id": d["id"], "page": 9}})
    assert bad.status_code == 404 and bad.json()["error"]["code"] == "page_not_found"


def test_voice_settings_and_catalog(client):
    s = client.get("/api/settings").json()
    assert s["voice_preset"] == "calm_friend" and s["voice_engine"] == "auto"
    s = client.put("/api/settings", json={"voice_preset": "cheerful_anime", "voice_rate": 1.1, "voice_pitch": 1.45}).json()
    assert s["voice_preset"] == "cheerful_anime" and s["voice_pitch"] == 1.45
    assert client.put("/api/settings", json={"voice_pitch": 3}).status_code == 422
    cat = client.get("/api/voice/voices").json()
    assert cat["piper"]["available"] is False and "Piper" in cat["piper"]["detail"]
    r = client.post("/api/voice/speak", json={"text": "hello"})
    assert r.status_code == 503 and r.json()["error"]["code"] == "voice_unavailable"
    assert client.get("/api/health").json()["features"]["voice_tts"] == "browser-local-voices"


def test_piper_plumbing_with_fake_engine(make_client, tmp_path, monkeypatch):
    """A stand-in 'piper' that writes a WAV header + echoes args, to verify the subprocess contract."""
    fake = tmp_path / "piper"
    fake.write_text(f"#!{sys.executable}\nimport sys\nargs=sys.argv\nout=args[args.index('--output_file')+1]\n"
                    "scale=args[args.index('--length_scale')+1]\ntext=sys.stdin.read()\n"
                    "open(out,'wb').write(b'RIFF'+(scale+'|'+text).encode())\n")
    if os.name == "nt":
        # Windows cannot launch a script by its Unix shebang.
        def run_fake_engine(cmd, **kwargs):
            assert cmd[0] == str(fake)
            return subprocess.run([sys.executable, *cmd], **kwargs)

        monkeypatch.setattr(piper, "subprocess", SimpleNamespace(
            run=run_fake_engine, TimeoutExpired=subprocess.TimeoutExpired,
        ))
    else:
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setenv("MENTOROS_PIPER", str(fake))
    client, app = make_client(data_dir=tmp_path / "vd")
    (tmp_path / "vd" / "voices" / "en_US-amy-medium.onnx").write_bytes(b"x")
    (tmp_path / "vd" / "voices" / "en_US-amy-medium.onnx.json").write_text('{"language": {"code": "en_US"}}')
    cat = client.get("/api/voice/voices").json()["piper"]
    assert cat["available"] and cat["voices"][0] == {"id": "en_US-amy-medium", "name": "en US · amy · medium",
                                                      "language": "en_US"}
    r = client.post("/api/voice/speak", json={"text": "Hello   friend", "voice_id": "en_US-amy-medium", "rate": 0.5})
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
    assert r.content == b"RIFF2.000|Hello friend"
    assert client.post("/api/voice/speak", json={"text": "x", "voice_id": "../../etc"}).status_code == 404
    assert client.get("/api/health").json()["features"]["voice_tts"] == "piper"


def test_character_persona(make_client):
    client, app = make_client()
    s = client.get("/api/settings").json()
    assert s["character"]["name"] == "Aiko" and s["character"]["personality"] == "calm_friend"
    ch = {"name": "Ren", "personality": "cool_senpai", "hair_style": "spiky", "hair_color": "#ff3366",
          "eye_color": "#22cc88", "skin_tone": "#f1c9a5", "outfit_color": "#111827", "accessory": "headphones"}
    s = client.put("/api/settings", json={"character": ch}).json()
    assert s["character"] == ch
    assert client.put("/api/settings", json={"character": {**ch, "hair_color": "red"}}).status_code == 422
    assert client.put("/api/settings", json={"character": {**ch, "personality": "evil"}}).status_code == 422
    stream(client, {"message": "hi", "use_documents": False})
    system = app.state.llm.calls[-1]["messages"][0]["content"]
    assert "You are Ren" in system and "cool, confident senior" in system and "honesty come first" in system


def test_quiz_for_one_page(client):
    d = client.post("/api/documents/import", files={"file": ("book2.txt", BOOK.encode(), "text/plain")}).json()
    q = client.post(f"/api/documents/{d['id']}/quiz", json={"n": 1, "page": 2}).json()
    assert q[0]["citation"]["page"] == 2


def test_partial_answer_saved_when_client_disconnects(make_client):
    client, app = make_client()
    with client.stream("POST", "/api/chat/stream", json={"message": "__SLOW__ explain", "use_documents": False}) as r:
        got = ""
        for chunk in r.iter_text():
            got += chunk
            if got.count("event: token") >= 2:
                break  # client walks away mid-answer
    import time
    sid = json.loads(got.split("\n\n")[0].split("data: ", 1)[1])["session_id"]
    for _ in range(50):
        msgs = client.get(f"/api/chat/sessions/{sid}/messages").json()
        if len(msgs) == 2:
            break
        time.sleep(0.1)
    assert [m["role"] for m in msgs] == ["user", "assistant"]


def test_language_and_natural_conversation(make_client):
    client, app = make_client()
    assert client.get("/api/settings").json()["language"] == "auto"
    stream(client, {"message": "loop kaise kaam karta hai?", "use_documents": False})
    system = app.state.llm.calls[-1]["messages"][0]["content"]
    assert "same language and style the learner uses" in system and "Hinglish" in system
    assert "natural, warm and direct" in system and "Great question" in system  # told NOT to use filler
    for lang, marker in [("hinglish", "Roman letters"), ("hindi", "Devanagari"), ("english", "simple English")]:
        assert client.put("/api/settings", json={"language": lang}).json()["language"] == lang
        stream(client, {"message": "hi", "use_documents": False})
        assert marker in app.state.llm.calls[-1]["messages"][0]["content"]
    assert client.put("/api/settings", json={"language": "french"}).status_code == 422
    a = client.post("/api/learning/attempts", json={"exercise_id": "py.basics.e1", "answer": "7", "duration_ms": 1}).json()
    client.post(f"/api/learning/attempts/{a['attempt_id']}/feedback")
    assert "simple English" in app.state.llm.calls[-1]["messages"][0]["content"]
