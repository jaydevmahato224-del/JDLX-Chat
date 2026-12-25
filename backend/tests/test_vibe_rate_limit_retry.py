"""Tests for Vibe streaming 429 Retry-After / reset visibility."""

from __future__ import annotations

import sqlite3
import uuid

import pytest

from vibe import migrations, permissions, rate_limit


@pytest.fixture()
def rl_env(client, tmp_path, monkeypatch):
    path = str(tmp_path / "vibe_rl.db")
    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "1")
    monkeypatch.setenv("VIBE_SQLITE_PATH", path)
    monkeypatch.setenv("VIBE_B2_KEY_ID", "test-key")
    monkeypatch.setenv("VIBE_B2_APPLICATION_KEY", "test-secret")
    migrations.reset_schema_ready_cache()
    rate_limit.reset_vibe_rate_limits()
    migrations.apply_migrations()

    conn = sqlite3.connect(path)
    full_mask = sum(permissions.RIGHTS.values())
    conn.execute(
        """INSERT INTO vibe_tracks(id, title, artist_name, audio_object_key, audio_mime_type,
               audio_size_bytes, duration_ms, source_provider, status, is_active, created_at, updated_at)
           VALUES('rl_b2_0001', 'Mix', 'Artist', 'tracks/2026/12/rl.mp3', 'audio/mpeg',
               1024, 180000, 'manual', 'published', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"""
    )
    conn.execute(
        """INSERT INTO vibe_track_licenses(id, track_id, license_code, license_url,
               license_status, source_provider, source_landing_url,
               composition_verified, recording_verified, usage_mask, created_at, updated_at)
           VALUES(?, 'rl_b2_0001', 'original', '', 'verified', 'manual', 'https://chat.jdlxmobile.in',
               1, 1, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)""",
        (str(uuid.uuid4()), full_mask),
    )
    conn.commit()

    reg = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": "RL Tester",
            "username": f"rl_{uuid.uuid4().hex[:6]}",
            "phone": f"98555{uuid.uuid4().int % 100000:05d}",
            "password": "ExamplePassword123",
        },
    )
    assert reg.status_code == 201
    hdr = {"Authorization": f"Bearer {reg.json['data']['chat_token']}"}
    yield hdr, conn
    conn.close()
    migrations.reset_schema_ready_cache()
    rate_limit.reset_vibe_rate_limits()


def test_rate_limit_status_reports_remaining_seconds():
    rate_limit.reset_vibe_rate_limits()
    assert rate_limit.check_vibe_rate_limit_status("scope_a", "u1", 1, 60) == (True, 0)
    allowed, retry = rate_limit.check_vibe_rate_limit_status("scope_a", "u1", 1, 60)
    assert allowed is False
    assert 1 <= retry <= 60
    assert rate_limit.check_vibe_rate_limit("scope_a", "u1", 1, 60) is False


def _set_settings(conn, **pairs):
    for key, val in pairs.items():
        conn.execute(
            """INSERT INTO vibe_settings(key, value, updated_at)
               VALUES(?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
            (key, str(val)),
        )
    conn.commit()


def test_stream_429_responses_include_retry_after_and_reset_metadata(client, rl_env):
    hdr, conn = rl_env

    # Minute limit: set stream_rate_per_min = 1
    _set_settings(conn, stream_rate_per_min=1, stream_rate_per_hour=100)
    rate_limit.reset_vibe_rate_limits()
    client.post("/api/vibe/tracks/rl_b2_0001/stream", headers=hdr)
    r_min = client.post("/api/vibe/tracks/rl_b2_0001/stream", headers=hdr)
    assert r_min.status_code == 429
    assert 1 <= int(r_min.headers["Retry-After"]) <= 60
    d_min = r_min.get_json()["data"]
    assert d_min["limit_type"] == "minute"
    assert d_min["retry_after_seconds"] == int(r_min.headers["Retry-After"])
    assert d_min["reset_at"].endswith("Z")
    assert "Try again in" in r_min.get_json()["message"]

    # Hourly limit: min clamped value is 10, so the 11th request hits hourly 429.
    _set_settings(conn, stream_rate_per_min=30, stream_rate_per_hour=10)
    rate_limit.reset_vibe_rate_limits()
    for _ in range(10):
        client.post("/api/vibe/tracks/rl_b2_0001/stream", headers=hdr)
    r_hr = client.post("/api/vibe/tracks/rl_b2_0001/stream", headers=hdr)
    assert r_hr.status_code == 429
    assert 1 <= int(r_hr.headers["Retry-After"]) <= 3600
    assert r_hr.get_json()["data"]["limit_type"] == "hourly"
    assert "Hourly streaming limit reached" in r_hr.get_json()["message"]

    # Daily global egress cap: min clamped value is 50 MB, so seed 60 MB used today.
    _set_settings(conn, stream_rate_per_min=50, stream_rate_per_hour=500, daily_egress_cap_mb=50)
    conn.execute(
        "INSERT INTO vibe_stream_events(track_id, day_utc, event_type, estimated_bytes, created_at) VALUES('rl_b2_0001', strftime('%Y-%m-%d','now'), 'stream_url_issued', 62914560, CURRENT_TIMESTAMP)"
    )
    conn.commit()
    rate_limit.reset_vibe_rate_limits()
    r_day = client.post("/api/vibe/tracks/rl_b2_0001/stream", headers=hdr)
    assert r_day.status_code == 429
    assert 1 <= int(r_day.headers["Retry-After"]) <= 86400
    assert r_day.get_json()["data"]["limit_type"] == "daily_egress"
    assert r_day.get_json()["data"]["reset_at"].endswith("T00:00:00Z")
    assert "Daily streaming bandwidth limit reached" in r_day.get_json()["message"]
