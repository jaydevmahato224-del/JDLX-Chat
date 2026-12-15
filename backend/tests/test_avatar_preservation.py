"""Regression tests for user/group/logo avatar persistence and loading."""

import io
import uuid

from media_signing import signed_media_url


def _register(client, name, username, phone):
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": name,
            "username": username,
            "phone": phone,
            "password": "AvatarPass123",
        },
    )
    assert res.status_code == 201, res.get_json()
    return res.get_json()["data"]


def test_orphan_upload_sweep_preserves_avatars_logos_memories_and_capsules(client, db, tmp_path, monkeypatch):
    import chat_app
    import chat_routes

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))

    user_a = _register(client, "Avatar A", f"av_a_{uuid.uuid4().hex[:6]}", "9877100001")
    user_b = _register(client, "Avatar B", f"av_b_{uuid.uuid4().hex[:6]}", "9877100002")
    auth_a = {"Authorization": f"Bearer {user_a['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {user_b['chat_token']}"}

    req = client.post(
        "/api/chat/friends/request",
        headers=auth_a,
        json={"target_user_id": user_b["user"]["id"]},
    )
    assert req.status_code == 200
    resp = client.post(
        "/api/chat/friends/respond",
        headers=auth_b,
        json={"request_id": req.get_json()["data"]["request_id"], "action": "accept"},
    )
    assert resp.status_code == 200
    room_id = resp.get_json()["data"]["room_id"]

    # Create week-old uploads for each protected reference category plus one true orphan.
    files = {
        "user_avatar": f"chat_{uuid.uuid4().hex[:8]}_user_dp.png",
        "group_avatar": f"chat_{uuid.uuid4().hex[:8]}_group_dp.png",
        "brand_logo": f"chat_logo_{uuid.uuid4().hex[:6]}_brand.png",
        "msg_media": f"chat_{uuid.uuid4().hex[:8]}_msg.png",
        "status_media": f"chat_{uuid.uuid4().hex[:8]}_status.png",
        "memory_media": f"chat_{uuid.uuid4().hex[:8]}_memory.png",
        "capsule_media": f"chat_{uuid.uuid4().hex[:8]}_capsule.png",
        "orphan": f"chat_{uuid.uuid4().hex[:8]}_orphan.png",
    }
    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"

    for fname in files.values():
        db.execute(
            "INSERT INTO uploaded_media (filename, mime_type, data, created_at) VALUES (?, 'image/png', ?, datetime('now', '-30 days'))",
            (fname, png_bytes),
        )
        (tmp_path / fname).write_bytes(png_bytes)

    db.execute(
        "UPDATE chat_users SET profile_image = ? WHERE id = ?",
        (signed_media_url(f"/static/uploads/{files['user_avatar']}"), user_b["user"]["id"]),
    )
    db.execute(
        "UPDATE official_chat_rooms SET avatar = ? WHERE id = ?",
        (signed_media_url(f"/static/uploads/{files['group_avatar']}"), room_id),
    )
    db.execute(
        """INSERT INTO system_settings (key, value) VALUES ('official_chat_logo', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
        (signed_media_url(f"/static/uploads/{files['brand_logo']}"),),
    )
    db.execute(
        """INSERT INTO official_chat_messages (room_id, user_id, sender_type, sender_name, message, media_url, message_type)
           VALUES (?, ?, 'user', 'A', '', ?, 'image')""",
        (room_id, user_a["user"]["id"], signed_media_url(f"/static/uploads/{files['msg_media']}")),
    )
    db.execute(
        """INSERT INTO chat_statuses (user_id, status_type, media_url, expires_at)
           VALUES (?, 'image', ?, datetime('now', '+1 day'))""",
        (user_a["user"]["id"], signed_media_url(f"/static/uploads/{files['status_media']}")),
    )
    db.execute(
        """INSERT INTO chat_memories (user_id, room_id, encrypted_snapshot, media_url, event_date)
           VALUES (?, ?, 'enc:v1:snap', ?, '2026-11-20')""",
        (user_a["user"]["id"], room_id, signed_media_url(f"/static/uploads/{files['memory_media']}")),
    )
    db.execute(
        """INSERT INTO chat_message_capsules (room_id, sender_id, encrypted_payload, media_url, unlock_at_utc)
           VALUES (?, ?, 'enc:v1:cap', ?, datetime('now', '+1 day'))""",
        (room_id, user_a["user"]["id"], signed_media_url(f"/static/uploads/{files['capsule_media']}")),
    )
    db.commit()

    chat_routes._run_orphaned_chat_uploads_sweep(str(tmp_path))

    remaining = {
        r["filename"]
        for r in db.execute("SELECT filename FROM uploaded_media").fetchall()
    }
    for key, fname in files.items():
        if key == "orphan":
            assert fname not in remaining
            assert not (tmp_path / fname).exists()
        else:
            assert fname in remaining, f"{key} ({fname}) was unexpectedly swept"
            assert (tmp_path / fname).exists()

    # Verify user B's avatar survives and loads via both /static/uploads/ and /api/media-proxy/
    convs_res = client.get("/api/chat/conversations", headers=auth_a)
    assert convs_res.status_code == 200
    avatar_url = convs_res.get_json()["data"][0]["contact_avatar"]
    assert files["user_avatar"] in avatar_url
    assert client.get(avatar_url).status_code == 200
    proxy_url = avatar_url.replace("/static/uploads/", "/api/media-proxy/")
    assert client.get(proxy_url).status_code == 200


def test_avatar_upload_and_oauth_google_refresh_vs_custom_avatar(client, db):
    import chat_app
    import chat_oauth

    user = _register(client, "Avatar Owner", f"avo_{uuid.uuid4().hex[:6]}", "9877100003")
    uid = user["user"]["id"]
    auth = {"Authorization": f"Bearer {user['chat_token']}"}
    email = f"avo_{uuid.uuid4().hex[:6]}@example.com"
    db.execute("UPDATE chat_users SET email = ?, google_sub = 'sub-avo-1' WHERE id = ?", (email, uid))
    db.commit()

    # 1. Empty avatar gets Google OAuth picture.
    with chat_app.app.test_request_context():
        chat_oauth._chat_handoff(
            "https://jdlx-chat.vercel.app",
            False,
            "",
            "sub-avo-1",
            email,
            "Avatar Owner",
            "https://lh3.googleusercontent.com/a/initial-pic=s96-c",
        )
    row = db.execute("SELECT profile_image FROM chat_users WHERE id = ?", (uid,)).fetchone()
    assert row["profile_image"] == "https://lh3.googleusercontent.com/a/initial-pic=s96-c"

    # 2. Stale Google-hosted avatar refreshes to the new Google picture on subsequent login.
    with chat_app.app.test_request_context():
        chat_oauth._chat_handoff(
            "https://jdlx-chat.vercel.app",
            False,
            "",
            "sub-avo-1",
            email,
            "Avatar Owner",
            "https://lh3.googleusercontent.com/a/refreshed-pic=s96-c",
        )
    row = db.execute("SELECT profile_image FROM chat_users WHERE id = ?", (uid,)).fetchone()
    assert row["profile_image"] == "https://lh3.googleusercontent.com/a/refreshed-pic=s96-c"

    # 3. Custom uploaded avatar is NEVER overwritten by Google OAuth login.
    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
    up_res = client.post(
        "/api/chat/upload",
        headers=auth,
        data={"kind": "avatar", "file": (io.BytesIO(png_bytes), "dp.png", "image/png")},
        content_type="multipart/form-data",
    )
    assert up_res.status_code == 200
    custom_url = up_res.get_json()["data"]["url"]
    prof_res = client.put("/api/chat/profile", headers=auth, json={"profile_image": custom_url})
    assert prof_res.status_code == 200

    with chat_app.app.test_request_context():
        chat_oauth._chat_handoff(
            "https://jdlx-chat.vercel.app",
            False,
            "",
            "sub-avo-1",
            email,
            "Avatar Owner",
            "https://lh3.googleusercontent.com/a/should-not-overwrite=s96-c",
        )
    row = db.execute("SELECT profile_image FROM chat_users WHERE id = ?", (uid,)).fetchone()
    assert row["profile_image"] == custom_url

    # Older Google signup tickets can also finish linking an existing account.
    import jwt
    from jwt_config import get_jwt_secret

    ticket = jwt.encode({
        "type": "official_chat_google_signup", "existing_user_id": uid,
        "google_sub": "sub-avo-1", "email": email,
        "picture": "https://lh3.googleusercontent.com/a/google-pic",
    }, get_jwt_secret(), algorithm="HS256")
    completed = client.post("/api/chat/auth/google/complete", json={
        "ticket": ticket, "full_name": "Avatar Owner", "username": user["user"]["username"],
        "phone": "9877100003", "gender": "other", "password": "AvatarPass123",
    })
    assert completed.status_code == 200, completed.get_json()
    assert completed.get_json()["data"]["user"]["profile_image"] == custom_url


def test_text_edit_does_not_restore_an_older_avatar(client, db, monkeypatch):
    import chat_routes

    username = f"race_{uuid.uuid4().hex[:6]}"
    account = _register(client, "Avatar Owner", username, "9877100010")
    auth = {"Authorization": f"Bearer {account['chat_token']}"}
    photo = signed_media_url("/static/uploads/new_photo.jpg")
    validate = chat_routes.clean_and_validate_chat_username

    def save_photo_during_validation(value):
        # The text edit already read its original profile. Commit the photo
        # from a second connection before that edit writes its fields.
        db.execute("UPDATE chat_users SET profile_image = ? WHERE id = ?", (photo, account["user"]["id"]))
        db.commit()
        return validate(value)

    monkeypatch.setattr(chat_routes, "clean_and_validate_chat_username", save_photo_during_validation)
    edited = client.put("/api/chat/profile", headers=auth, json={"username": username, "bio": "Updated"})
    assert edited.status_code == 200, edited.get_json()
    session_user = client.get("/api/chat/auth/session", headers=auth).get_json()["data"]["user"]
    assert (session_user["profile_image"], session_user["bio"]) == (photo, "Updated")
    cleared = client.put("/api/chat/profile", headers=auth, json={"profile_image": None})
    assert cleared.get_json()["data"]["user"]["profile_image"] is None


def test_persistent_avatar_survives_expired_sig_and_ephemeral_disk_wipe_with_transient_retry(
    client, db, tmp_path, monkeypatch
):
    import time as pytime
    import chat_app
    from media_signing import media_signature

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))

    user = _register(client, "Persist User", f"per_{uuid.uuid4().hex[:6]}", "9877100004")
    auth = {"Authorization": f"Bearer {user['chat_token']}"}

    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
    up_res = client.post(
        "/api/chat/upload",
        headers=auth,
        data={"kind": "avatar", "file": (io.BytesIO(png_bytes), "dp.png", "image/png")},
        content_type="multipart/form-data",
    )
    assert up_res.status_code == 200
    fname = up_res.get_json()["data"]["filename"]

    # Simulate an old (>30 days) or pre-secret-rotation ?m= signature stored on chat_users.profile_image
    old_ts = int(pytime.time()) - (45 * 86400)
    expired_sig = media_signature(fname, issued_at=old_ts)
    aged_avatar_url = f"/static/uploads/{fname}?m={expired_sig}"
    prof_res = client.put("/api/chat/profile", headers=auth, json={"profile_image": aged_avatar_url})
    assert prof_res.status_code == 200

    # Wipe container ephemeral disk to simulate a fresh Railway deploy after commit & push
    disk_file = tmp_path / fname
    if disk_file.exists():
        disk_file.unlink()
    assert not disk_file.exists()

    # Transient DB failure on first rehydration lookup still recovers on retry (no 500!)
    orig_get_db = chat_app.get_db
    calls = {"n": 0}

    class _FlakyConn:
        def execute(self, *args, **kwargs):
            raise ConnectionError("Turso HTTP status=404: stream not found")

        def close(self):
            pass

    def _flaky_once():
        calls["n"] += 1
        if calls["n"] == 1:
            return _FlakyConn()
        return orig_get_db()

    monkeypatch.setattr(chat_app, "get_db", _flaky_once)

    served = client.get(aged_avatar_url)
    assert served.status_code == 200
    assert calls["n"] >= 2
    assert disk_file.exists()

    # Media proxy with expired sig also serves active profile avatar, then remove disk again and verify
    disk_file.unlink()
    proxy_res = client.get(f"/api/media-proxy/{fname}?m={expired_sig}")
    assert proxy_res.status_code == 200

    # Meanwhile non-persistent random files with expired/forged signatures are still blocked (403)
    other_fname = f"chat_{uuid.uuid4().hex[:8]}_msg.png"
    db.execute(
        "INSERT INTO uploaded_media (filename, mime_type, data) VALUES (?, 'image/png', ?)",
        (other_fname, png_bytes),
    )
    db.commit()
    expired_other = f"/static/uploads/{other_fname}?m={media_signature(other_fname, issued_at=old_ts)}"
    assert client.get(expired_other).status_code == 403


def test_avatar_prefix_isolation_branding_self_heal_and_error_no_store(client, db, tmp_path, monkeypatch):
    import chat_app
    import chat_routes
    import database

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))

    user = _register(client, "Prefix User", f"pfx_{uuid.uuid4().hex[:6]}", "9877100020")
    auth = {"Authorization": f"Bearer {user['chat_token']}"}

    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
    up = client.post(
        "/api/chat/upload",
        headers=auth,
        data={"kind": "avatar", "file": (io.BytesIO(png_bytes), "my_photo.png", "image/png")},
        content_type="multipart/form-data",
    )
    assert up.status_code == 200, up.get_json()
    up_data = up.get_json()["data"]
    fname = up_data["filename"]
    assert fname.startswith("avatar_")
    assert not fname.startswith("chat_")

    # Backdate to 30 days old without attaching to a user yet — legacy LIKE 'chat_%'
    # sweeps (and the current sweep) must still never delete avatar uploads.
    db.execute(
        "UPDATE uploaded_media SET created_at = datetime('now', '-30 days') WHERE filename = ?",
        (fname,),
    )
    db.commit()
    chat_routes._run_orphaned_chat_uploads_sweep(str(tmp_path))
    assert db.execute("SELECT 1 FROM uploaded_media WHERE filename = ?", (fname,)).fetchone() is not None

    # Save on profile, wipe disk, verify clean download filename & serving.
    prof = client.put("/api/chat/profile", headers=auth, json={"profile_image": up_data["url"]})
    assert prof.status_code == 200
    (tmp_path / fname).unlink(missing_ok=True)
    dl = client.get(f"{up_data['url']}&download=1")
    assert dl.status_code == 200
    assert dl.headers.get("Content-Disposition") == 'attachment; filename="my_photo.png"'

    # Unsigned missing upload requests are denied without revealing existence; signed missing uploads 404 without caching.
    unsigned_missing = client.get("/static/uploads/avatar_0123456789abcdef_missing.jpg")
    assert unsigned_missing.status_code == 403
    assert unsigned_missing.headers.get("Cache-Control") == "no-store"

    missing_res = client.get(signed_media_url("/static/uploads/avatar_0123456789abcdef_missing.jpg"))
    assert missing_res.status_code == 404
    assert missing_res.headers.get("Cache-Control") == "no-store"

    # Managed chat_logo_* absent from both disk and uploaded_media self-heals on branding/team sync.
    wiped_logo_name = f"chat_logo_{uuid.uuid4().hex[:12]}_gone.png"
    wiped_logo_url = f"/static/uploads/{wiped_logo_name}"
    db.execute(
        """INSERT INTO system_settings (key, value) VALUES ('official_chat_logo', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
        (wiped_logo_url,),
    )
    db.commit()

    branding_missing = client.get("/api/chat/branding").get_json()["data"]
    assert branding_missing["official_chat_logo"] == ""
    assert database.resolve_official_chat_logo(db.cursor(), upload_folder=str(tmp_path)) == "/logo192.png"

    # Once the blob exists in uploaded_media, branding serves it again (even when disk is empty).
    db.execute(
        "INSERT INTO uploaded_media (filename, mime_type, data) VALUES (?, 'image/png', ?)",
        (wiped_logo_name, png_bytes),
    )
    db.commit()
    branding_ok = client.get("/api/chat/branding").get_json()["data"]
    assert branding_ok["official_chat_logo"] == wiped_logo_url
    assert database.resolve_official_chat_logo(db.cursor(), upload_folder=str(tmp_path)) == wiped_logo_url
