"""Security and business-flow regression tests for uploaded chat media."""

import datetime
import io
import time
import uuid


PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\nIDATx\x9cc\x00\x01\x00"
    b"\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)
PDF_BYTES = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"


def _register(client, name, phone):
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": name,
            "username": f"medsec_{uuid.uuid4().hex[:8]}",
            "phone": phone,
            "password": "MediaSecPass123",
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
    assert req.status_code == 200, req.get_json()
    resp = client.post(
        "/api/chat/friends/respond",
        headers=auth_b,
        json={"request_id": req.get_json()["data"]["request_id"], "action": "accept"},
    )
    assert resp.status_code == 200, resp.get_json()
    return resp.get_json()["data"]["room_id"], auth_a, auth_b


def _upload(client, auth, payload, filename, *, kind="image", room_id=None, scope=None):
    data = {"kind": kind, "file": (io.BytesIO(payload), filename)}
    if room_id is not None:
        data["room_id"] = str(room_id)
    if scope is not None:
        data["scope"] = scope
    res = client.post(
        "/api/chat/upload",
        headers=auth,
        data=data,
        content_type="multipart/form-data",
    )
    assert res.status_code == 200, res.get_json()
    return res.get_json()["data"]


def test_unauthenticated_wildcard_and_unsigned_media_downloads_blocked(
    client, db, tmp_path, monkeypatch
):
    import chat_app

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))

    alice = _register(client, "Media Alice", "9877200001")
    bob = _register(client, "Media Bob", "9877200002")
    eve = _register(client, "Media Eve", "9877200003")
    mallory = _register(client, "Media Mallory", "9877200004")
    room_id, auth_a, auth_b = _befriend_and_room(client, alice, bob)
    eve_room_id, auth_e, _ = _befriend_and_room(client, eve, mallory)

    # Also give another user a .png avatar to prove _is_persistent_avatar_or_logo
    # cannot be tricked by substring matching on ".png".
    av_up = _upload(client, auth_a, PNG_BYTES, "dp.png", kind="avatar")
    assert client.put("/api/chat/profile", headers=auth_a, json={"profile_image": av_up["url"]}).status_code == 200

    photo_up = _upload(client, auth_a, PNG_BYTES, "secret_photo.png", kind="image", room_id=room_id)
    doc_up = _upload(client, auth_a, PDF_BYTES, "private_contract.pdf", kind="document", room_id=room_id)

    send_img = client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers=auth_a,
        json={"message": "Secret pic", "media_url": photo_up["url"], "message_type": "image"},
    )
    assert send_img.status_code == 200
    send_doc = client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers=auth_a,
        json={"message": "Secret doc", "media_url": doc_up["url"], "message_type": "document"},
    )
    assert send_doc.status_code == 200

    photo_name = photo_up["filename"]
    doc_name = doc_up["filename"]

    # 1. Wildcard LIKE probes and unsigned exact-filename downloads MUST fail without login
    #    both when files exist on disk AND when served from uploaded_media only.
    for wipe_disk in (False, True):
        if wipe_disk:
            (tmp_path / photo_name).unlink(missing_ok=True)
            (tmp_path / doc_name).unlink(missing_ok=True)
        for path in (
            "/static/uploads/.png",
            "/static/uploads/.pdf",
            "/static/uploads/chat_.png",
            "/static/uploads/.png?m=forged",
            f"/static/uploads/{photo_name}",
            f"/static/uploads/{doc_name}",
            f"/static/uploads/{photo_name}?m=forged:signature",
            "/api/media-proxy/.png",
            "/api/media-proxy/.pdf",
            "/api/media-proxy/.png?m=forged",
            f"/api/media-proxy/{photo_name}",
            f"/api/media-proxy/{doc_name}",
            f"/api/media-proxy/{photo_name}?m=forged:signature",
        ):
            res = client.get(path)
            assert res.status_code in (401, 403), f"Expected denial for {path} (wipe={wipe_disk}), got {res.status_code}"

    # 2. Signed URLs from upload / messages STILL work seamlessly (including disk rehydration).
    assert client.get(photo_up["url"]).status_code == 200
    assert client.get(doc_up["url"]).status_code == 200
    assert client.get(photo_up["url"].replace("/static/uploads/", "/api/media-proxy/")).status_code == 200
    assert client.get(doc_up["url"].replace("/static/uploads/", "/api/media-proxy/")).status_code == 200

    # 3. Signed-in unrelated user Eve cannot download Alice & Bob's unsigned files
    #    and cannot hijack unsigned filenames into her own room/memory/status/profile/ticket.
    assert client.get(f"/static/uploads/{photo_name}", headers=auth_e).status_code == 403
    assert client.get(f"/api/media-proxy/{doc_name}", headers=auth_e).status_code == 403
    assert client.get("/static/uploads/.png", headers=auth_e).status_code == 403

    assert client.post(
        f"/api/chat/rooms/{eve_room_id}/messages",
        headers=auth_e,
        json={"message": "steal", "media_url": f"/static/uploads/{photo_name}"},
    ).status_code == 403
    assert client.post(
        "/api/chat/memories",
        headers=auth_e,
        json={"room_id": eve_room_id, "encrypted_snapshot": "enc:v2:x", "media_url": f"/static/uploads/{photo_name}"},
    ).status_code == 403
    assert client.post(
        "/api/chat/statuses",
        headers=auth_e,
        json={"status_type": "image", "media_url": f"/static/uploads/{photo_name}"},
    ).status_code == 403
    assert client.post(
        f"/api/chat/rooms/{eve_room_id}/capsules",
        headers=auth_e,
        json={"preset_type": "24h", "encrypted_payload": "enc:v2:x", "media_url": f"/static/uploads/{photo_name}"},
    ).status_code == 403
    assert client.post(
        "/api/chat/support/tickets",
        headers=auth_e,
        json={
            "category": "bug",
            "subject": "Steal evidence",
            "description": "Trying to reference someone else's upload without signature.",
            "evidence_url": f"/static/uploads/{doc_name}",
        },
    ).status_code == 403
    assert client.put(
        "/api/chat/profile",
        headers=auth_e,
        json={"profile_image": f"/static/uploads/{photo_name}"},
    ).status_code == 403

    # 4. Authorized participants (Bob) can load via auth header even on unsigned URL.
    assert client.get(f"/static/uploads/{photo_name}", headers=auth_b).status_code == 200
    assert client.get(f"/api/media-proxy/{doc_name}", headers=auth_b).status_code == 200


def test_expired_media_signatures_refresh_on_authenticated_reads_without_breaking_flows(
    client, db, tmp_path, monkeypatch
):
    import chat_app
    from media_signing import media_signature, verify_media_signature

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))

    alice = _register(client, "Aged Alice", "9877200011")
    bob = _register(client, "Aged Bob", "9877200012")
    eve = _register(client, "Aged Eve", "9877200013")
    room_id, auth_a, auth_b = _befriend_and_room(client, alice, bob)
    auth_e = {"Authorization": f"Bearer {eve['chat_token']}"}

    # Fresh upload returns an unchanged signed URL for optimistic deduplication (<15 days old).
    fresh_up = _upload(client, auth_a, PNG_BYTES, "fresh.png", kind="image", room_id=room_id)
    sent_fresh = client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers=auth_a,
        json={"message": "Fresh", "media_url": fresh_up["url"], "message_type": "image"},
    )
    assert sent_fresh.status_code == 200
    assert sent_fresh.get_json()["data"][0]["media_url"] == fresh_up["url"]

    # Simulate a 45-day-old message, memory, unlocked capsule, and status with expired ?m=.
    old_ts = int(time.time()) - (45 * 86400)

    msg_fname = f"chat_{uuid.uuid4().hex[:8]}_oldmsg.png"
    msg_expired = f"/static/uploads/{msg_fname}?m={media_signature(msg_fname, issued_at=old_ts)}"
    assert verify_media_signature(msg_fname, msg_expired.split("m=", 1)[1]) is False
    db.execute(
        "INSERT INTO uploaded_media (filename, mime_type, data) VALUES (?, 'image/png', ?)",
        (msg_fname, PNG_BYTES),
    )
    msg_id = db.execute(
        """INSERT INTO official_chat_messages
           (room_id, user_id, sender_type, sender_name, message, media_url, message_type, created_at)
           VALUES (?, ?, 'user', 'Aged Alice', 'enc:v2:old', ?, 'image', datetime('now', '-45 days'))""",
        (room_id, alice["user"]["id"], msg_expired),
    ).lastrowid

    mem_fname = f"chat_{uuid.uuid4().hex[:8]}_oldmem.png"
    mem_expired = f"/static/uploads/{mem_fname}?m={media_signature(mem_fname, issued_at=old_ts)}"
    db.execute(
        "INSERT INTO uploaded_media (filename, mime_type, data) VALUES (?, 'image/png', ?)",
        (mem_fname, PNG_BYTES),
    )
    db.execute(
        """INSERT INTO chat_memories (user_id, room_id, encrypted_snapshot, media_url, event_date)
           VALUES (?, ?, 'enc:v2:mem', ?, '2026-10-01')""",
        (bob["user"]["id"], room_id, mem_expired),
    )

    cap_locked_fname = f"chat_{uuid.uuid4().hex[:8]}_lockedcap.png"
    cap_locked_url = f"/static/uploads/{cap_locked_fname}?m={media_signature(cap_locked_fname, issued_at=old_ts)}"
    cap_open_fname = f"chat_{uuid.uuid4().hex[:8]}_opencap.png"
    cap_open_url = f"/static/uploads/{cap_open_fname}?m={media_signature(cap_open_fname, issued_at=old_ts)}"
    for fn in (cap_locked_fname, cap_open_fname):
        db.execute(
            "INSERT INTO uploaded_media (filename, mime_type, data) VALUES (?, 'image/png', ?)",
            (fn, PNG_BYTES),
        )
    future_utc = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
    past_utc = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=1)).strftime("%Y-%m-%d %H:%M:%S")
    db.execute(
        """INSERT INTO chat_message_capsules
           (room_id, sender_id, recipient_id, encrypted_payload, media_url, unlock_at_utc, status)
           VALUES (?, ?, ?, 'enc:v2:locked', ?, ?, 'scheduled')""",
        (room_id, alice["user"]["id"], bob["user"]["id"], cap_locked_url, future_utc),
    )
    db.execute(
        """INSERT INTO chat_message_capsules
           (room_id, sender_id, recipient_id, encrypted_payload, media_url, unlock_at_utc, status)
           VALUES (?, ?, ?, 'enc:v2:open', ?, ?, 'unlocked')""",
        (room_id, alice["user"]["id"], bob["user"]["id"], cap_open_url, past_utc),
    )

    st_fname = f"chat_{uuid.uuid4().hex[:8]}_oldstatus.png"
    st_expired = f"/static/uploads/{st_fname}?m={media_signature(st_fname, issued_at=old_ts)}"
    db.execute(
        "INSERT INTO uploaded_media (filename, mime_type, data) VALUES (?, 'image/png', ?)",
        (st_fname, PNG_BYTES),
    )
    db.execute(
        """INSERT INTO chat_statuses (user_id, status_type, media_url, visibility, expires_at)
           VALUES (?, 'image', ?, 'except', datetime('now', '+1 day'))""",
        (alice["user"]["id"], st_expired),
    )
    db.commit()

    # Old expired URLs directly fail on the media endpoints.
    assert client.get(msg_expired).status_code == 403
    assert client.get(mem_expired).status_code == 403

    # Authenticated reads transparently refresh the signature AND preserve archive_version compatibility.
    msgs_res = client.get(f"/api/chat/rooms/{room_id}/messages", headers=auth_b)
    assert msgs_res.status_code == 200
    old_msg_payload = next(m for m in msgs_res.get_json()["data"] if m["id"] == msg_id)
    assert old_msg_payload["media_url"] != msg_expired
    assert client.get(old_msg_payload["media_url"]).status_code == 200
    assert client.get(old_msg_payload["media_url"].replace("/static/uploads/", "/api/media-proxy/")).status_code == 200

    # Local archive save confirmation STILL matches the server's DB archive_version!
    import hashlib
    digest = hashlib.sha256(PNG_BYTES).hexdigest()
    save_res = client.post(
        f"/api/chat/rooms/{room_id}/saved",
        headers=auth_b,
        json={"saved": [{"id": msg_id, "version": old_msg_payload["archive_version"], "media_sha256": digest}]},
    )
    assert save_res.status_code == 200
    assert save_res.get_json()["data"]["saved"] == [msg_id]

    # Memories refresh cleanly.
    mem_res = client.get("/api/chat/memories", headers=auth_b)
    assert mem_res.status_code == 200
    mem_url = mem_res.get_json()["data"]["memories"][0]["media_url"]
    assert client.get(mem_url).status_code == 200

    # Capsules: Bob never receives locked capsule media_url (and cannot access it unsigned),
    # while unlocked capsule media_url refreshes and loads 200.
    cap_res = client.get(f"/api/chat/rooms/{room_id}/capsules", headers=auth_b)
    assert cap_res.status_code == 200
    caps = cap_res.get_json()["data"]["capsules"]
    locked_cap = next(c for c in caps if c["status"] == "scheduled")
    unlocked_cap = next(c for c in caps if c["status"] == "unlocked")
    assert locked_cap["media_url"] is None
    assert client.get(f"/static/uploads/{cap_locked_fname}", headers=auth_b).status_code == 403
    assert client.get(unlocked_cap["media_url"]).status_code == 200

    # Statuses: Bob sees refreshed URL and loads 200; non-friend Eve cannot access unsigned status.
    st_res = client.get("/api/chat/statuses", headers=auth_b)
    assert st_res.status_code == 200
    st_url = st_res.get_json()["data"]["friend_statuses"][0]["statuses"][0]["media_url"]
    assert client.get(st_url).status_code == 200
    assert client.get(f"/static/uploads/{st_fname}", headers=auth_e).status_code == 403


def test_public_brand_logo_and_admin_media_access_preserved(
    client, db, make_user, mint_token, tmp_path, monkeypatch
):
    import chat_app

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))

    admin_id = make_user(email="media_admin@example.com", role="super_admin", name="Media Admin")
    admin_auth = {"Authorization": f"Bearer {mint_token(admin_id, role='super_admin', type='admin')}"}

    # Public brand logo loads on /static/uploads/ even without auth/signature (for login page).
    logo_name = f"chat_logo_{uuid.uuid4().hex[:6]}_brand.png"
    db.execute(
        "INSERT INTO uploaded_media (filename, mime_type, data) VALUES (?, 'image/png', ?)",
        (logo_name, PNG_BYTES),
    )
    db.execute(
        """INSERT INTO system_settings (key, value) VALUES ('official_chat_logo', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
        (f"/static/uploads/{logo_name}",),
    )
    db.commit()
    assert client.get(f"/static/uploads/{logo_name}").status_code == 200

    # Once replaced, the old logo is no longer served unsigned to unauthenticated callers.
    db.execute("UPDATE system_settings SET value = '' WHERE key = 'official_chat_logo'")
    db.commit()
    (tmp_path / logo_name).unlink(missing_ok=True)
    assert client.get(f"/static/uploads/{logo_name}").status_code == 403

    # Admin token can still access uploaded media and admin media vault preview_url.
    assert client.get(f"/static/uploads/{logo_name}", headers=admin_auth).status_code == 200
    assert client.get(f"/api/media-proxy/{logo_name}", headers=admin_auth).status_code == 200
