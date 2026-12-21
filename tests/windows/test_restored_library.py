from shutil import copy2


def test_deleting_document_after_restoring_profile_preserves_source(tmp_path, make_client):
    source = tmp_path / "original"
    restored = tmp_path / "restored"
    original, _ = make_client(data_dir=source)
    response = original.post(
        "/api/documents/import",
        files={"file": ("Lesson.TXT", b"Local source document.", "text/plain")},
    )
    assert response.is_success, response.text
    doc_id = response.json()["id"]
    filename = f"{doc_id}.txt"
    snapshot = original.post("/api/data/backup").json()["name"]
    (restored / "documents").mkdir(parents=True)
    original_file = source / "documents" / filename
    restored_file = restored / "documents" / filename
    copy2(original_file, restored_file)
    copy2(source / "backups" / snapshot, restored / "mentoros.db")

    replica, _ = make_client(data_dir=restored)
    assert replica.delete(f"/api/documents/{doc_id}").is_success

    assert original_file.read_bytes() == b"Local source document."
    assert not restored_file.exists()
    assert replica.get("/api/documents").json() == []
