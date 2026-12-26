from app import db as dbmod


def test_schema_one_profile_and_backup_upgrade_preserve_learner_data(
    tmp_path, make_client, monkeypatch
):
    profile = tmp_path / "previous-profile"
    text = "Chlorophyll captures light energy during photosynthesis."
    with monkeypatch.context() as legacy:
        legacy.setattr(dbmod, "MIGRATIONS", dbmod.MIGRATIONS[:1])
        old, old_app = make_client(data_dir=profile)
        assert old_app.state.db.q1("SELECT version FROM schema_version")[0] == 1
        assert old.put("/api/settings", json={"language": "hindi"}).is_success
        # Written as version 1 wrote it: today's importer needs the page tables added by a later migration.
        document_id = "0123456789abcdef"
        with old_app.state.db.tx() as c:
            c.execute("INSERT INTO documents VALUES (?,'Lesson','Lesson.txt',1,1,?,'',NULL,'2026-12-20T00:00:00Z')",
                      (document_id, len(text)))
            c.execute("INSERT INTO chunks VALUES (?,?,1,0,?)", (f"{document_id}:1:0", document_id, text))
            c.execute("INSERT INTO chunks_fts (text, chunk_id) VALUES (?,?)", (text, f"{document_id}:1:0"))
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
