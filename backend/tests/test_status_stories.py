"""Tests for WhatsApp/Instagram-style 24h Chat Statuses (Stories)."""

import datetime
import io
import uuid


def _register_user(client, suffix, phone):
    res = client.post(
        "/api/chat/auth/login-mobile",
        json={
            "phone": phone,
            "full_name": f"Status {suffix}",
            "username": f"status_{suffix}_{uuid.uuid4().hex[:6]}",
            "password": "TestPassword!2026",
        },
    )
    assert res.status_code == 200
    data = res.get_json()["data"]
    return data["chat_token"], data["user"]


def _befriend(client, tok_a, user_a, tok_b, user_b):
    req_res = client.post(
        "/api/chat/friends/request",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"target_user_id": user_b["id"]},
    )
    assert req_res.status_code == 200
    req_id = req_res.get_json()["data"]["request_id"]
    acc_res = client.post(
        "/api/chat/friends/respond",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"request_id": req_id, "action": "accept"},
    )
    assert acc_res.status_code == 200


def test_status_lifecycle_friends_only_views_expiry_and_delete(client, db):
    tok_a, user_a = _register_user(client, "alice", "9844440001")
    tok_b, user_b = _register_user(client, "bob", "9844440002")
    tok_c, user_c = _register_user(client, "stranger", "9844440003")
    _befriend(client, tok_a, user_a, tok_b, user_b)

    # 1. Text status posted by Alice
    post_text = client.post(
        "/api/chat/statuses",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={
            "status_type": "text",
            "text_content": "Hello JDLX friends!",
            "bg_gradient": "amber_gold",
            "font_style": "bold",
        },
    )
    assert post_text.status_code == 200
    text_status = post_text.get_json()["data"]["status"]
    text_id = text_status["id"]

    # 2. Image upload with scope=status works without room_id
    png_bytes = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc```\x00\x00"
        b"\x00\x04\x00\x01\xf6\x178U\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    up_res = client.post(
        "/api/chat/upload",
        headers={"Authorization": f"Bearer {tok_a}"},
        data={
            "kind": "image",
            "scope": "status",
            "file": (io.BytesIO(png_bytes), "story.png", "image/png"),
        },
        content_type="multipart/form-data",
    )
    assert up_res.status_code == 200
    media_url = up_res.get_json()["data"]["url"]

    post_img = client.post(
        "/api/chat/statuses",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"status_type": "image", "media_url": media_url, "text_content": "My Day"},
    )
    assert post_img.status_code == 200
    img_id = post_img.get_json()["data"]["status"]["id"]

    # 3. Friend Bob sees both unseen; Stranger sees nothing and cannot record a view
    bob_feed = client.get("/api/chat/statuses", headers={"Authorization": f"Bearer {tok_b}"})
    assert bob_feed.status_code == 200
    bob_friends = bob_feed.get_json()["data"]["friend_statuses"]
    assert len(bob_friends) == 1
    assert bob_friends[0]["user_id"] == user_a["id"]
    assert bob_friends[0]["unseen_count"] == 2

    stranger_feed = client.get("/api/chat/statuses", headers={"Authorization": f"Bearer {tok_c}"})
    assert stranger_feed.status_code == 200
    assert stranger_feed.get_json()["data"]["friend_statuses"] == []
    assert client.post(f"/api/chat/statuses/{text_id}/view", headers={"Authorization": f"Bearer {tok_c}"}).status_code == 403

    # 4. Bob views first status -> unseen_count drops to 1 and Alice sees Bob in viewers list
    assert client.post(f"/api/chat/statuses/{text_id}/view", headers={"Authorization": f"Bearer {tok_b}"}).status_code == 200
    bob_feed_after = client.get("/api/chat/statuses", headers={"Authorization": f"Bearer {tok_b}"})
    assert bob_feed_after.get_json()["data"]["friend_statuses"][0]["unseen_count"] == 1

    alice_feed = client.get("/api/chat/statuses", headers={"Authorization": f"Bearer {tok_a}"})
    my_list = alice_feed.get_json()["data"]["my_statuses"]
    assert len(my_list) == 2
    assert my_list[0]["views_count"] == 1
    assert my_list[0]["viewers"][0]["user_id"] == user_b["id"]

    # 5. Only owner can delete status
    assert client.delete(f"/api/chat/statuses/{text_id}", headers={"Authorization": f"Bearer {tok_b}"}).status_code == 403
    assert client.delete(f"/api/chat/statuses/{text_id}", headers={"Authorization": f"Bearer {tok_a}"}).status_code == 200

    # 6. Expired statuses are purged on read
    past = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=25)).strftime("%Y-%m-%d %H:%M:%S")
    db.execute("UPDATE chat_statuses SET expires_at = ? WHERE id = ?", (past, img_id))
    db.commit()
    after_exp = client.get("/api/chat/statuses", headers={"Authorization": f"Bearer {tok_a}"})
    assert after_exp.get_json()["data"]["my_statuses"] == []
