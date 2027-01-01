from datetime import date

import pytest


def _base_user(username, phone, email, **extra):
    payload = {
        "full_name": "Birthday Tester",
        "username": username,
        "phone": phone,
        "email": email,
        "gender": "male",
        "password": "Password1",
    }
    payload.update(extra)
    return payload


def test_register_and_profile_enforce_date_of_birth_policy(client):
    today = date.today()
    under13_dob = f"{today.year - 12}-{today.month:02d}-{min(today.day, 28):02d}"
    teen_dob = f"{today.year - 15}-{today.month:02d}-{min(today.day, 28):02d}"
    adult_dob = f"{today.year - 22}-{today.month:02d}-{min(today.day, 28):02d}"

    # Under 13 is blocked server-side even with parental permission flag.
    under13 = client.post(
        "/api/chat/auth/register",
        json=_base_user(
            "kid_blocked_u13", "9100000001", "kid@example.com",
            date_of_birth=under13_dob, parental_permission=True,
        ),
    )
    assert under13.status_code == 400
    assert "under 13" in (under13.get_json() or {}).get("message", "").lower()

    # Invalid calendar date is rejected.
    bad_date = client.post(
        "/api/chat/auth/register",
        json=_base_user("bad_dob_user", "9100000002", "bad@example.com", date_of_birth="2001-02-29"),
    )
    assert bad_date.status_code == 400

    # Teen (13-17) with parental_permission explicitly False is rejected.
    teen_denied = client.post(
        "/api/chat/auth/register",
        json=_base_user(
            "teen_denied", "9100000003", "teen1@example.com",
            date_of_birth=teen_dob, parental_permission=False,
        ),
    )
    assert teen_denied.status_code == 400

    # Teen (13-17) with parental permission succeeds and saves DOB.
    teen_ok = client.post(
        "/api/chat/auth/register",
        json=_base_user(
            "teen_allowed", "9100000004", "teen2@example.com",
            date_of_birth=teen_dob, parental_permission=True,
        ),
    )
    assert teen_ok.status_code == 201
    assert teen_ok.get_json()["data"]["user"]["date_of_birth"] == teen_dob

    # Adult registration saves DOB and profile update rejects under-13 downgrade.
    adult = client.post(
        "/api/chat/auth/register",
        json=_base_user("adult_bday", "9100000005", "adult@example.com", date_of_birth=adult_dob),
    )
    assert adult.status_code == 201
    data = adult.get_json()["data"]
    assert data["user"]["date_of_birth"] == adult_dob

    headers = {"Authorization": f"Bearer {data['chat_token']}"}
    assert client.get("/api/chat/profile", headers=headers).get_json()["data"]["profile"]["date_of_birth"] == adult_dob
    assert client.get("/api/chat/auth/session", headers=headers).get_json()["data"]["user"]["date_of_birth"] == adult_dob

    downgrade = client.put("/api/chat/profile", headers=headers, json={"date_of_birth": under13_dob})
    assert downgrade.status_code == 400

    new_dob = "1999-08-15"
    updated = client.put("/api/chat/profile", headers=headers, json={"date_of_birth": new_dob})
    assert updated.status_code == 200
    assert updated.get_json()["data"]["user"]["date_of_birth"] == new_dob


def test_existing_account_birthday_survives_refresh_and_sign_in(client, db):
    payload = _base_user("returning_user", "9100000011", "returning@example.com")
    cookie = {"X-Requested-With": "JDLXChat-Cookie", "Origin": "https://chat.jdlxmobile.in"}
    created = client.post("/api/chat/auth/register", headers=cookie, json=payload).get_json()["data"]
    assert created["user"]["date_of_birth"] is None
    headers = {"Authorization": f"Bearer {created['chat_token']}"}
    dob = "2000-02-29"
    saved = client.put("/api/chat/profile", headers=headers, json={"date_of_birth": dob})
    assert saved.get_json()["data"]["user"]["date_of_birth"] == dob
    client.put("/api/chat/profile", headers=headers, json={"bio": "Testing"})
    assert db.execute("SELECT date_of_birth FROM chat_users WHERE username = ?",
                      (payload["username"],)).fetchone()[0] == dob
    restored = client.post("/api/chat/auth/refresh", headers=cookie, json={})
    assert restored.status_code == 200
    assert restored.get_json()["data"]["user"]["date_of_birth"] == dob
    for field in ("username", "phone", "email"):
        login = client.post("/api/chat/auth/login", json={
            "identifier": payload[field], "password": payload["password"],
        })
        assert login.status_code == 200
        assert login.get_json()["data"]["user"]["date_of_birth"] == dob


@pytest.mark.parametrize("endpoint", ["register", "google/complete", "login-mobile"])
def test_all_signup_paths_validate_submitted_birthday(client, endpoint):
    from chat_oauth import _chat_signup_ticket

    data = _base_user("teen_signup", "9100000012", "teen_signup@example.com")
    if endpoint == "google/complete":
        data["ticket"] = _chat_signup_ticket(data["email"], data["full_name"], "", "test-signup")
    url = "/api/chat/auth/" + endpoint
    for invalid in ("", None, 123, "2001-02-29", f"{date.today().year - 10}-01-01"):
        assert client.post(url, json={**data, "date_of_birth": invalid}).status_code == 400
    data["date_of_birth"] = f"{date.today().year - 15}-01-01"
    assert client.post(url, json=data).status_code == 400
    assert client.post(url, json={**data, "parental_permission": "false"}).status_code == 400
    saved = client.post(url, json={**data, "parental_permission": True})
    assert saved.status_code in (200, 201)
    assert saved.get_json()["data"]["user"]["date_of_birth"] == data["date_of_birth"]


def test_profile_requires_permission_for_new_teen_dob_and_keeps_other_fields_intact(client):
    data = _base_user("teen_profile", "9100000013", "teen_profile@example.com")
    created = client.post("/api/chat/auth/register", json=data).get_json()["data"]
    headers = {"Authorization": f"Bearer {created['chat_token']}"}
    dob = f"{date.today().year - 14}-01-01"
    for permission in ({}, {"parental_permission": False}, {"parental_permission": "true"}):
        result = client.put("/api/chat/profile", headers=headers, json={
            "name": "Unexpected change", "date_of_birth": dob, **permission,
        })
        assert result.status_code == 400
    saved = client.put("/api/chat/profile", headers=headers, json={
        "date_of_birth": dob, "parental_permission": True,
    })
    assert saved.get_json()["data"]["user"]["name"] == data["full_name"]
    updated = client.put("/api/chat/profile", headers=headers, json={"bio": "Hello", "date_of_birth": dob})
    assert updated.get_json()["data"]["user"]["date_of_birth"] == dob
    assert updated.get_json()["data"]["user"]["bio"] == "Hello"
