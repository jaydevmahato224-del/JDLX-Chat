"""1:1 incoming-call polling must survive an un-migrated group-call schema.

Regression: the group-call tables were created by init_db() but missing from
_check_chat_schema's required_tables, so existing databases booted as "up to
date" without them. _group_call_invites_for_user then raised on every
/calls/incoming poll -> the callee never rang (only a missed-call history
entry appeared), while offers and history kept working.
"""

import uuid

import pytest
from chat_routes import issue_chat_token


def _chat_user(db, name):
    cursor = db.execute(
        "INSERT INTO chat_users (email, name, username) VALUES (?, ?, ?)",
        (f"{uuid.uuid4().hex[:10]}@example.com", name, f"u{uuid.uuid4().hex[:10]}"),
    )
    db.commit()
    return cursor.lastrowid


def _direct_room(db, a, b):
    cursor = db.execute(
        "INSERT INTO official_chat_rooms (user_id, room_key, user_two_id, room_type) VALUES (?, ?, ?, 'direct')",
        (a, f"direct-{a}-{b}", b),
    )
    db.commit()
    return cursor.lastrowid


def _headers(user_id):
    token, _refresh = issue_chat_token(
        user_id, f"{user_id}@example.com", f"User {user_id}", f"u{user_id}", "customer"
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    import chat_routes
    import notifications.notification_service as push_module

    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda messages: None)
    monkeypatch.setattr(push_module, "send_chat_call_push", lambda **kwargs: None)


def test_incoming_poll_survives_missing_group_tables(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)

    offer = client.post(
        f"/api/chat/rooms/{room}/call/offer",
        headers=_headers(alice),
        json={"call_type": "voice", "offer_sdp": "v=0\r\n"},
    )
    assert offer.status_code == 200, offer.get_json()

    ringing = client.get("/api/chat/calls/incoming", headers=_headers(bob))
    assert ringing.status_code == 200, ringing.get_json()
    assert ringing.get_json()["data"]["state"] == "ringing"

    # Simulate production: boot probe said "up to date" (new tables absent
    # from required_tables) so init_db never created the group-call tables.
    for table in (
        "official_chat_group_call_signals",
        "official_chat_group_call_participants",
        "official_chat_group_calls",
    ):
        db.execute(f"DROP TABLE {table}")
    db.commit()

    after = client.get("/api/chat/calls/incoming", headers=_headers(bob))
    print("incoming after drop:", after.status_code, after.get_json())
    assert after.status_code == 200, after.get_json()
    assert after.get_json()["data"]["state"] == "ringing"

    history = client.get("/api/chat/calls/history", headers=_headers(bob))
    assert history.status_code == 200


def test_schema_probe_detects_missing_group_call_tables(db):
    import database

    assert database._check_chat_schema(migrate=False) is True
    for table in (
        "official_chat_group_call_signals",
        "official_chat_group_call_participants",
        "official_chat_group_calls",
    ):
        db.execute(f"DROP TABLE {table}")
    db.commit()
    # Drift must be detected so the next boot runs init_db() and recreates them.
    assert database._check_chat_schema(migrate=False) is False
