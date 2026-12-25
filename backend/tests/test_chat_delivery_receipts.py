"""Tests for persisted delivery receipts (killed/closed-app push ack) and seen receipts."""

from __future__ import annotations

import uuid

import chat_routes


def _register(client, name):
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": name,
            "username": f"rcpt_{uuid.uuid4().hex[:6]}",
            "phone": f"98444{uuid.uuid4().int % 100000:05d}",
            "password": "ExamplePassword123",
        },
    )
    assert res.status_code == 201, res.get_json()
    data = res.json["data"]
    return data["user"]["id"], {"Authorization": f"Bearer {data['chat_token']}"}


def test_direct_and_group_delivery_receipts_via_push_token_and_ghost_mode(client, monkeypatch):
    broadcasts = []
    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda items, **_: broadcasts.extend(items))

    uid_a, ha = _register(client, "Alice")
    uid_b, hb = _register(client, "Bob")
    uid_c, hc = _register(client, "Carol")

    rq_b = client.post("/api/chat/friends/request", headers=ha, json={"target_user_id": uid_b})
    assert rq_b.status_code in (200, 201)
    dm_room = client.post(
        "/api/chat/friends/respond",
        headers=hb,
        json={"request_id": rq_b.json["data"]["request_id"], "action": "accept"},
    ).json["data"]["room_id"]
    rq_c = client.post("/api/chat/friends/request", headers=ha, json={"target_user_id": uid_c})
    assert rq_c.status_code in (200, 201)
    client.post(
        "/api/chat/friends/respond",
        headers=hc,
        json={"request_id": rq_c.json["data"]["request_id"], "action": "accept"},
    )

    # Bob enables hide_read_receipts: Grey double-tick (delivered) MUST still work,
    # while blue Seen tick MUST remain hidden.
    assert client.put("/api/chat/ghost-mode", headers=hb, json={"hide_read_receipts": True}).status_code == 200

    # Alice sends DM to Bob (Bob's app is closed).
    sent = client.post(
        f"/api/chat/rooms/{dm_room}/messages",
        headers=ha,
        json={"message": "hello closed app", "client_message_id": "dlv-1"},
    ).json["data"][0]
    msg_id = sent["id"]

    # Initially single tick (not delivered, not read).
    msgs0 = client.get(f"/api/chat/rooms/{dm_room}/messages", headers=ha).json["data"]
    assert msgs0[0]["is_delivered"] == 0 and msgs0[0]["is_read"] == 0
    conv0 = {c["id"]: c for c in client.get("/api/chat/conversations", headers=ha).json["data"]}[dm_room]
    assert conv0["last_msg_is_delivered"] is False and conv0["last_message_is_read"] is False

    # Invalid/missing auth rejected.
    assert client.post(f"/api/chat/rooms/{dm_room}/delivered", json={"max_id": msg_id}).status_code == 401
    assert client.post(
        f"/api/chat/rooms/{dm_room}/delivered",
        json={"max_id": msg_id, "delivery_token": "v1.9999999999." + "0" * 64},
    ).status_code == 401

    # Valid scoped delivery_token (same one placed inside FCM/Web Push payload).
    tok_b = chat_routes._sign_delivery_token(dm_room, uid_b, msg_id)
    # Wrong message id with same token must fail.
    assert client.post(
        f"/api/chat/rooms/{dm_room}/delivered",
        json={"max_id": msg_id + 1, "delivery_token": tok_b},
    ).status_code == 401

    broadcasts.clear()
    ack = client.post(
        f"/api/chat/rooms/{dm_room}/delivered",
        json={"max_id": msg_id, "delivery_token": tok_b},
    )
    assert ack.status_code == 200, ack.get_json()
    assert ack.json["data"]["last_delivered_id"] == msg_id
    # Emits realtime delivery_receipt to both room and Alice's user channel.
    events = [(topic, ev, pl) for topic, ev, pl in broadcasts if ev == "delivery_receipt"]
    assert any(topic == f"chat_room_{dm_room}" and pl["last_delivered_id"] == msg_id for topic, _, pl in events)
    assert any(topic == f"chat_user_{uid_a}" and pl["last_delivered_id"] == msg_id for topic, _, pl in events)

    # Alice reloads: persisted double tick survives! Seen stays hidden (Ghost Mode).
    msgs1 = client.get(f"/api/chat/rooms/{dm_room}/messages", headers=ha).json["data"]
    assert msgs1[0]["is_delivered"] == 1 and msgs1[0]["is_read"] == 0
    conv1 = {c["id"]: c for c in client.get("/api/chat/conversations", headers=ha).json["data"]}[dm_room]
    assert conv1["last_msg_is_delivered"] is True and conv1["last_message_is_read"] is False

    # Idempotent repeat ack does not re-broadcast.
    broadcasts.clear()
    ack2 = client.post(
        f"/api/chat/rooms/{dm_room}/delivered",
        json={"max_id": msg_id, "delivery_token": tok_b},
    )
    assert ack2.status_code == 200
    assert [e for e in broadcasts if e[1] == "delivery_receipt"] == []

    # Sender cannot ack own message via JWT.
    own_ack = client.post(f"/api/chat/rooms/{dm_room}/delivered", headers=ha, json={"max_id": msg_id})
    assert own_ack.status_code == 200 and own_ack.json["data"]["last_delivered_id"] == 0

    # Group room: double tick only when ALL other members acknowledge delivery.
    grp = client.post(
        "/api/chat/groups",
        headers=ha,
        json={"name": "Delivery Group", "member_ids": [uid_b, uid_c]},
    )
    assert grp.status_code in (200, 201), grp.get_json()
    grp_id = grp.json["data"]["group"]["id"]
    g_sent = client.post(
        f"/api/chat/rooms/{grp_id}/messages",
        headers=ha,
        json={"message": "group hi", "client_message_id": "g-dlv-1"},
    ).json["data"][0]
    g_msg_id = g_sent["id"]

    # Bob acks only -> still not delivered to everyone.
    assert client.post(
        f"/api/chat/rooms/{grp_id}/delivered",
        json={"max_id": g_msg_id, "delivery_token": chat_routes._sign_delivery_token(grp_id, uid_b, g_msg_id)},
    ).status_code == 200
    g_conv_half = {c["id"]: c for c in client.get("/api/chat/conversations", headers=ha).json["data"]}[grp_id]
    assert g_conv_half["last_msg_is_delivered"] is False

    # Carol acks too -> now group message is delivered!
    assert client.post(
        f"/api/chat/rooms/{grp_id}/delivered",
        headers=hc,
        json={"max_id": 99999999},  # clamped to real message id
    ).json["data"]["last_delivered_id"] == g_msg_id
    g_conv_all = {c["id"]: c for c in client.get("/api/chat/conversations", headers=ha).json["data"]}[grp_id]
    assert g_conv_all["last_msg_is_delivered"] is True and g_conv_all["last_message_is_read"] is False
