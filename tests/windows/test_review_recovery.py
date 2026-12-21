from datetime import UTC, datetime, timedelta

from app import db as dbmod


def test_restoring_review_snapshot_rolls_back_retention_and_survives_restart(
    tmp_path, make_client
):
    now = datetime(2026, 1, 1, tzinfo=UTC)
    dbmod.set_clock(now)
    profile = tmp_path / "review-profile"
    client, app = make_client(data_dir=profile)

    for exercise, answer in (
        ("py.basics.e1", "12"),
        ("py.basics.e2", "1"),
        ("py.basics.e4", "34\n7"),
    ):
        result = client.post(
            "/api/learning/attempts",
            json={"exercise_id": exercise, "answer": answer, "duration_ms": 4000},
        ).raise_for_status().json()
        assert result["correct"]

    (scheduled,) = client.get("/api/reviews/upcoming").raise_for_status().json()
    assert scheduled["interval_days"] == 1
    xp_before = client.get("/api/progress").raise_for_status().json()["xp_total"]
    backup = client.post("/api/data/backup").raise_for_status().json()
    assert backup["bytes"] > 0

    dbmod.set_clock(now + timedelta(days=1, minutes=1))
    answer = {"review_id": scheduled["id"], "answer": "2 9", "duration_ms": 3000}
    completed = client.post("/api/reviews/complete", json=answer).raise_for_status().json()
    assert completed["correct"] and completed["next_interval_days"] == 3
    retained_xp = sum(event["amount"] for event in completed["xp_awarded"])
    assert retained_xp > 0
    assert client.get("/api/progress").raise_for_status().json()["xp_total"] == xp_before + retained_xp

    assert client.post(
        "/api/data/restore", json={"name": backup["name"]}
    ).raise_for_status().json() == {"restored": True}
    app.state.db.close()

    restarted, _ = make_client(data_dir=profile)
    (due,) = restarted.get("/api/reviews/due").raise_for_status().json()
    assert due["id"] == scheduled["id"]
    assert due["due_at"] == scheduled["due_at"]
    assert restarted.get("/api/reviews/upcoming").raise_for_status().json() == []
    assert restarted.get("/api/progress").raise_for_status().json()["xp_total"] == xp_before

    restored_completion = restarted.post(
        "/api/reviews/complete", json=answer
    ).raise_for_status().json()
    assert restored_completion["correct"] and restored_completion["next_interval_days"] == 3
    duplicate = restarted.post("/api/reviews/complete", json=answer)
    assert duplicate.status_code == 409 and duplicate.json()["error"]["code"] == "already_completed"
    assert restarted.get("/api/progress").raise_for_status().json()["xp_total"] == xp_before + retained_xp
