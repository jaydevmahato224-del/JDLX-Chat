from datetime import date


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
