"""Tests for deterministic YouTube metadata classification & auto-categorize routes."""

from __future__ import annotations

import pytest

from vibe import db as vibe_db
from vibe import migrations, rate_limit, youtube_api
from vibe.youtube_classifier import classify_youtube_metadata

CATS = [
    {"slug": "lofi", "name": "Lo-Fi", "region_tag": "lofi"},
    {"slug": "relaxing", "name": "Relaxing", "region_tag": "relaxing"},
    {"slug": "classical", "name": "Classical", "region_tag": "classical"},
    {"slug": "instrumental", "name": "Indian Instrumental", "region_tag": "instrumental"},
]


def test_classifier_routes_lofi_from_title_tags_and_description():
    # Title match (like user's Winter Chill Mix screenshot)
    m1 = classify_youtube_metadata(
        title="Winter Chill Mix: Nonstop Lofi Love Songs | Apna Bana Le",
        artist_name="Zee Music Company",
        tags=["hindi songs", "chill"],
        description="Romantic songs collection",
        categories=CATS,
    )
    assert m1["matched"] is True
    assert m1["region_tag"] == "lofi"
    assert m1["category_slug"] == "lofi"
    assert m1["genre"] == "Lo-Fi"

    # Slowed & reverb detected from tags + description even without "lofi" in title
    m2 = classify_youtube_metadata(
        title="Kesariya (Acoustic Version)",
        tags=["slowed and reverb", "midnight vibes"],
        description="Best late night lofi mix for studying",
        categories=CATS,
    )
    assert m2["matched"] is True
    assert m2["region_tag"] == "lofi"
    assert m2["category_slug"] == "lofi"

    # Classical, Instrumental, Relaxing
    assert classify_youtube_metadata(title="Raga Yaman Sitar Hindustani Classical", categories=CATS)["region_tag"] == "classical"
    assert classify_youtube_metadata(title="Morning Bansuri Flute Instrumental", categories=CATS)["region_tag"] == "instrumental"
    assert classify_youtube_metadata(title="Deep Sleep Meditation Rain Sounds", categories=CATS)["region_tag"] == "relaxing"

    # Generic song does not get force-categorized
    generic = classify_youtube_metadata(
        title="Random Pop Single 2026",
        artist_name="Pop Artist",
        tags=["new song", "trending"],
        description="Official music video out now!",
        categories=CATS,
    )
    assert generic["matched"] is False
    assert generic["region_tag"] == "other"
    assert generic["category_slug"] is None


@pytest.fixture()
def auto_env(client, db, make_user, mint_token, tmp_path, monkeypatch):
    migrations.reset_schema_ready_cache()
    rate_limit.reset_vibe_rate_limits()
    youtube_api.reset_youtube_api_cache()
    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "1")
    monkeypatch.setenv("VIBE_SQLITE_PATH", str(tmp_path / "vibe_autocat.db"))
    monkeypatch.setenv("VIBE_B2_KEY_ID", "test-key")
    monkeypatch.setenv("VIBE_B2_APPLICATION_KEY", "test-secret")
    migrations.apply_migrations()

    conn = vibe_db.open_vibe_connection()
    try:
        conn.execute(
            "INSERT OR IGNORE INTO vibe_categories(id, name, slug, region_tag, is_enabled, sort_order, is_featured, created_at, updated_at) "
            "VALUES ('cat-lofi', 'Lo-Fi', 'lofi', 'lofi', 1, 1, 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
        )
        conn.commit()
    finally:
        conn.close()

    admin_id = make_user(role="admin")
    support_id = make_user(role="support_admin")
    for uid in (admin_id, support_id):
        db.execute("INSERT OR IGNORE INTO admin_permissions(admin_id, permission) VALUES(?, 'chat')", (uid,))
    db.commit()
    return {
        "admin": {"Authorization": f"Bearer {mint_token(admin_id, role='admin')}"},
        "support": {"Authorization": f"Bearer {mint_token(support_id, role='support_admin')}"},
    }


def test_youtube_import_and_retroactive_auto_categorize(client, auto_env):
    # Batch import with defaults.region_tag='auto' classifies per video
    res = client.post(
        "/api/vibe/admin/tracks/youtube/batch",
        headers=auto_env["admin"],
        json={
            "defaults": {"region_tag": "auto", "license_code": "original"},
            "items": [
                {
                    "video_id": "abcDEF12345",
                    "title": "Nonstop Lofi Love Songs",
                    "artist_name": "Zee Music",
                    "tags": ["lofi", "slowed and reverb"],
                },
                {
                    "video_id": "xyzABC98765",
                    "title": "Peaceful Deep Sleep Meditation",
                    "artist_name": "Calm Channel",
                    "description": "Healing relaxing sleep music",
                },
            ],
        },
    )
    assert res.status_code == 201, res.get_json()
    assert res.get_json()["data"]["summary"]["added_count"] == 2

    conn = vibe_db.open_vibe_connection()
    try:
        rows = conn.execute(
            "SELECT source_track_id, region_tag, category_slug, genre, status, composition_verified "
            "FROM vibe_tracks ORDER BY source_track_id"
        ).fetchall()
    finally:
        conn.close()
    by_vid = {r[0]: r for r in rows}
    assert by_vid["abcDEF12345"][1] == "lofi"
    assert by_vid["abcDEF12345"][2] == "lofi"
    assert by_vid["abcDEF12345"][3] == "Lo-Fi"
    assert by_vid["abcDEF12345"][4] == "pending_review"
    assert by_vid["abcDEF12345"][5] == 0
    assert by_vid["xyzABC98765"][1] == "relaxing"

    # Reset one track back to 'other' to test retroactive dry_run + apply
    conn = vibe_db.open_vibe_connection()
    try:
        conn.execute("UPDATE vibe_tracks SET region_tag = 'other', category_slug = NULL WHERE source_track_id = 'abcDEF12345'")
        conn.commit()
    finally:
        conn.close()

    assert client.post("/api/vibe/admin/tracks/auto-categorize", headers=auto_env["support"], json={"dry_run": True}).status_code == 403

    dry = client.post(
        "/api/vibe/admin/tracks/auto-categorize",
        headers=auto_env["admin"],
        json={"dry_run": True, "only_unassigned": True, "source_provider": "youtube"},
    )
    assert dry.status_code == 200, dry.get_json()
    assert dry.get_json()["data"]["matched"] == 1
    assert dry.get_json()["data"]["updated"] == 0
    assert dry.get_json()["data"]["breakdown"]["Lo-Fi"] == 1

    apply_res = client.post(
        "/api/vibe/admin/tracks/auto-categorize",
        headers=auto_env["admin"],
        json={"dry_run": False, "only_unassigned": True, "source_provider": "youtube"},
    )
    assert apply_res.status_code == 200, apply_res.get_json()
    assert apply_res.get_json()["data"]["updated"] == 1

    conn = vibe_db.open_vibe_connection()
    try:
        row = conn.execute("SELECT region_tag, category_slug, status FROM vibe_tracks WHERE source_track_id = 'abcDEF12345'").fetchone()
    finally:
        conn.close()
    assert tuple(row) == ("lofi", "lofi", "pending_review")
