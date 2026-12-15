"""Regression tests for Phase 1 (1-7) Railway backend optimizations."""

import gzip
import json
import sqlite3
import threading
import time
import uuid

import chat_app
import chat_routes
import database


def _register(client, name, username, phone):
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": name,
            "username": username,
            "phone": phone,
            "password": "OptPass123",
        },
    )
    assert res.status_code == 201, res.get_json()
    return res.get_json()["data"]


def _befriend_and_room(client, alice, bob):
    auth_a = {"Authorization": f"Bearer {alice['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {bob['chat_token']}"}
    req = client.post(
        "/api/chat/friends/request",
        headers=auth_a,
        json={"target_user_id": bob["user"]["id"]},
    )
    assert req.status_code == 200
    req_id = req.get_json()["data"]["request_id"]
    resp = client.post(
        "/api/chat/friends/respond",
        headers=auth_b,
        json={"request_id": req_id, "action": "accept"},
    )
    assert resp.status_code == 200
    return resp.get_json()["data"]["room_id"], auth_a, auth_b


def test_default_pool_warm_min_is_zero_and_indexes_exist(monkeypatch, tmp_path):
    assert database._POOL_WARM_MIN == 0

    path = str(tmp_path / "idx_check.db")
    monkeypatch.setattr(database, "DATABASE_PATH", path)
    monkeypatch.setattr(database, "USE_TURSO", False)
    database.init_db()
    assert database.chat_schema_is_current() is True

    conn = sqlite3.connect(path)
    try:
        names = {
            r[0]
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index'")
        }
        expected = {
            "idx_chat_msg_unread_partial",
            "idx_chat_msg_media_partial",
            "idx_chat_msg_hides_user",
            "idx_chat_calls_callee_state",
            "idx_chat_calls_caller_state",
            "idx_chat_notif_user_read",
            "idx_chat_notif_user_created",
        }
        assert expected.issubset(names)

        # Dropping any required index causes chat_schema_is_current() to detect drift.
        conn.execute("DROP INDEX idx_chat_notif_user_read")
        conn.commit()
    finally:
        conn.close()
    assert database.chat_schema_is_current() is False


def test_room_events_wakes_immediately_on_new_message(client, db):
    alice = _register(client, "Wake Alice", f"wake_a_{uuid.uuid4().hex[:6]}", "9865100001")
    bob = _register(client, "Wake Bob", f"wake_b_{uuid.uuid4().hex[:6]}", "9865100002")
    room_id, auth_a, auth_b = _befriend_and_room(client, alice, bob)

    poll_result = {}

    def _poll():
        t0 = time.monotonic()
        with chat_app.app.test_client() as poll_client:
            res = poll_client.get(
                f"/api/chat/rooms/{room_id}/events?after_message_id=0&timeout=3",
                headers=auth_b,
            )
        poll_result["elapsed"] = time.monotonic() - t0
        poll_result["status"] = res.status_code
        poll_result["json"] = res.get_json()

    worker = threading.Thread(target=_poll, daemon=True)
    worker.start()
    time.sleep(0.12)

    send_res = client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers=auth_a,
        json={"message": "instant wakeup", "client_message_id": f"c_{uuid.uuid4().hex}"},
    )
    assert send_res.status_code == 200
    worker.join(timeout=2.5)
    assert not worker.is_alive()
    assert poll_result["status"] == 200
    assert poll_result["elapsed"] < 1.0
    assert [m["message"] for m in poll_result["json"]["data"]["messages"]] == ["instant wakeup"]


def test_social_events_wakes_immediately_on_friend_request(client, db):
    alice = _register(client, "Soc Alice", f"soc_a_{uuid.uuid4().hex[:6]}", "9865100011")
    bob = _register(client, "Soc Bob", f"soc_b_{uuid.uuid4().hex[:6]}", "9865100012")
    auth_a = {"Authorization": f"Bearer {alice['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {bob['chat_token']}"}

    base = client.get("/api/chat/social/events?timeout=1", headers=auth_a).get_json()["data"]
    since = base["revision"]
    poll_result = {}

    def _poll():
        t0 = time.monotonic()
        with chat_app.app.test_client() as poll_client:
            res = poll_client.get(
                f"/api/chat/social/events?since={since}&timeout=3",
                headers=auth_a,
            )
        poll_result["elapsed"] = time.monotonic() - t0
        poll_result["status"] = res.status_code
        poll_result["json"] = res.get_json()

    worker = threading.Thread(target=_poll, daemon=True)
    worker.start()
    time.sleep(0.12)

    req = client.post(
        "/api/chat/friends/request",
        headers=auth_b,
        json={"target_user_id": alice["user"]["id"]},
    )
    assert req.status_code == 200
    worker.join(timeout=2.5)
    assert not worker.is_alive()
    assert poll_result["status"] == 200
    assert poll_result["elapsed"] < 1.0
    assert poll_result["json"]["data"]["pending_count"] == 1


def test_auth_cache_hits_and_evicts_immediately_on_logout(client, db):
    alice = _register(client, "Cache Alice", f"cache_a_{uuid.uuid4().hex[:6]}", "9865100021")
    headers = {"Authorization": f"Bearer {alice['chat_token']}"}
    uid = alice["user"]["id"]

    chat_routes.invalidate_chat_auth_cache(uid)
    assert chat_routes._get_cached_chat_auth(uid) is None

    res1 = client.get("/api/chat/unread-count", headers=headers)
    assert res1.status_code == 200
    assert chat_routes._get_cached_chat_auth(uid) is not None

    time.sleep(1.1)
    out = client.post(
        "/api/chat/auth/logout",
        headers=headers,
        json={"refresh_token": alice["refresh_token"]},
    )
    assert out.status_code == 200
    assert chat_routes._get_cached_chat_auth(uid) is None
    assert client.get("/api/chat/unread-count", headers=headers).status_code == 401


def test_batched_group_conversations_match_single_builder(client, db):
    alice = _register(client, "Grp Alice", f"grp_a_{uuid.uuid4().hex[:6]}", "9865100031")
    bob = _register(client, "Grp Bob", f"grp_b_{uuid.uuid4().hex[:6]}", "9865100032")
    carol = _register(client, "Grp Carol", f"grp_c_{uuid.uuid4().hex[:6]}", "9865100033")
    _befriend_and_room(client, alice, bob)
    _befriend_and_room(client, alice, carol)
    auth_a = {"Authorization": f"Bearer {alice['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {bob['chat_token']}"}

    g1 = client.post(
        "/api/chat/groups",
        headers=auth_a,
        json={"name": "Alpha Group", "member_ids": [bob["user"]["id"], carol["user"]["id"]]},
    ).get_json()["data"]["group"]["id"]
    g2 = client.post(
        "/api/chat/groups",
        headers=auth_a,
        json={"name": "Beta Group", "member_ids": [bob["user"]["id"]]},
    ).get_json()["data"]["group"]["id"]

    client.post(f"/api/chat/rooms/{g1}/messages", headers=auth_a, json={"message": "hello g1"})
    client.post(f"/api/chat/rooms/{g2}/messages", headers=auth_b, json={"message": "hello g2"})

    convs = client.get("/api/chat/conversations", headers=auth_a).get_json()["data"]
    group_convs = {c["id"]: c for c in convs if c.get("is_group")}
    assert set(group_convs.keys()) == {g1, g2}

    cur = db.cursor()
    for gid in (g1, g2):
        expected = chat_routes._build_group_conversation(cur, gid, alice["user"]["id"])
        assert group_convs[gid] == expected


def test_gzip_and_media_proxy_disk_cache_and_etag(client, db, monkeypatch, tmp_path):
    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))

    # Gzip compresses JSON responses >= 512 bytes when client accepts gzip.
    alice = _register(client, "Gzip Alice", f"gz_a_{uuid.uuid4().hex[:6]}", "9865100041")
    bob = _register(client, "Gzip Bob", f"gz_b_{uuid.uuid4().hex[:6]}", "9865100042")
    room_id, auth_a, _ = _befriend_and_room(client, alice, bob)
    for i in range(6):
        client.post(
            f"/api/chat/rooms/{room_id}/messages",
            headers=auth_a,
            json={"message": f"payload line {i} " + ("x" * 60)},
        )

    gz_res = client.get(
        f"/api/chat/rooms/{room_id}/messages",
        headers={**auth_a, "Accept-Encoding": "gzip"},
    )
    assert gz_res.status_code == 200
    assert gz_res.headers.get("Content-Encoding") == "gzip"
    assert "Accept-Encoding" in gz_res.headers.get("Vary", "")
    decoded = json.loads(gzip.decompress(gz_res.data).decode("utf-8"))
    assert decoded["success"] is True
    assert len(decoded["data"]) == 6

    # media_proxy caches to disk and returns 304 on matching ETag.
    fname = f"proxy_{uuid.uuid4().hex[:8]}.png"
    img_bytes = b"\x89PNG\r\n\x1a\nproxy-cache-payload"
    db.execute(
        "INSERT INTO uploaded_media (filename, mime_type, data) VALUES (?, ?, ?)",
        (fname, "image/png", img_bytes),
    )
    db.commit()

    from media_signing import signed_media_url

    # Unsigned unauthenticated media requests are rejected, while signed URLs cache to disk and return 304 on ETag.
    assert client.get(f"/api/media-proxy/{fname}").status_code == 403
    assert client.get(f"/static/uploads/{fname}").status_code == 403

    signed_proxy = signed_media_url(f"/api/media-proxy/{fname}")
    signed_static = signed_media_url(f"/static/uploads/{fname}")

    first = client.get(signed_proxy)
    assert first.status_code == 200
    assert first.data == img_bytes
    assert (tmp_path / fname).read_bytes() == img_bytes
    etag = first.headers.get("ETag")
    assert etag

    cond = client.get(signed_proxy, headers={"If-None-Match": etag})
    assert cond.status_code == 304

    origin = {"Origin": "https://chat.jdlxmobile.in"}
    proxy_dl = client.get(
        f"{signed_proxy}&download=1&filename=Saved%20Image.png",
        headers=origin,
    )
    assert proxy_dl.status_code == 200
    assert proxy_dl.headers.get("Access-Control-Allow-Origin") == "https://chat.jdlxmobile.in"
    assert 'attachment; filename="Saved_Image.png"' in proxy_dl.headers.get("Content-Disposition", "")

    static_dl = client.get(
        f"{signed_static}&download=1&filename=Saved%20Image.png",
        headers=origin,
    )
    assert static_dl.status_code == 200
    assert static_dl.headers.get("Access-Control-Allow-Origin") == "https://chat.jdlxmobile.in"
    assert 'attachment; filename="Saved_Image.png"' in static_dl.headers.get("Content-Disposition", "")
