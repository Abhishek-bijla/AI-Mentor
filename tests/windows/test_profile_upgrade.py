from app import db as dbmod


def test_schema_one_profile_and_backup_upgrade_preserve_learner_data(
    tmp_path, make_client, monkeypatch
):
    profile = tmp_path / "previous-profile"
    text = b"Chlorophyll captures light energy during photosynthesis."
    with monkeypatch.context() as legacy:
        legacy.setattr(dbmod, "MIGRATIONS", dbmod.MIGRATIONS[:1])
        old, old_app = make_client(data_dir=profile)
        assert old_app.state.db.q1("SELECT version FROM schema_version")[0] == 1
        assert old.put("/api/settings", json={"language": "hindi"}).is_success
        imported = old.post(
            "/api/documents/import", files={"file": ("Lesson.txt", text, "text/plain")}
        )
        assert imported.is_success, imported.text
        document_id = imported.json()["id"]
        backup = old.post("/api/data/backup")
        assert backup.is_success, backup.text
        old_app.state.db.close()

    current, app = make_client(data_dir=profile)
    db = app.state.db
    assert db.q1("SELECT version FROM schema_version")[0] == len(dbmod.MIGRATIONS)
    assert current.get("/api/settings").json()["language"] == "hindi"
    assert current.get("/api/documents").json()[0]["id"] == document_id
    initial_viz = current.post("/api/viz/generate", json={"prompt": "binary search"})
    assert initial_viz.is_success, initial_viz.text

    assert current.put("/api/settings", json={"language": "english"}).is_success
    restored = current.post("/api/data/restore", json={"name": backup.json()["name"]})
    assert restored.is_success, restored.text
    assert db.q1("SELECT version FROM schema_version")[0] == len(dbmod.MIGRATIONS)
    assert current.get("/api/settings").json()["language"] == "hindi"
    hits = current.get("/api/documents/search", params={"q": "chlorophyll"})
    assert hits.is_success, hits.text
    assert hits.json()
    assert document_id in hits.text
    assert current.get("/api/viz").json() == []
    assert current.post("/api/viz/generate", json={"prompt": "binary search"}).is_success
