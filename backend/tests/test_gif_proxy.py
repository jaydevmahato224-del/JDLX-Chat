"""Tests for JDLX Chat server-side GIF search & SSRF-safe GIF fetch proxy."""

import uuid

import gif_service
from chat_routes import issue_chat_token


def _user_headers(db):
    c = db.execute(
        "INSERT INTO chat_users (email, name, username) VALUES (?, ?, ?)",
        (f"{uuid.uuid4().hex[:8]}@example.com", "Gif Tester", f"g{uuid.uuid4().hex[:8]}"),
    )
    db.commit()
    uid = c.lastrowid
    tok, _ = issue_chat_token(uid, f"{uid}@example.com", "Gif Tester", f"g{uid}", "customer")
    return {"Authorization": f"Bearer {tok}"}


def test_gif_search_honest_unconfigured_and_auth(client, db, monkeypatch):
    assert client.get("/api/chat/gifs/search").status_code == 401
    monkeypatch.delenv("TENOR_API_KEY", raising=False)
    monkeypatch.delenv("GIPHY_API_KEY", raising=False)
    res = client.get("/api/chat/gifs/search?q=funny", headers=_user_headers(db))
    assert res.status_code == 200
    data = res.get_json()["data"]
    assert data["configured"] is False
    assert data["items"] == []


def test_gif_search_tenor_and_giphy_normalization(client, db, monkeypatch):
    hdrs = _user_headers(db)

    monkeypatch.setenv("TENOR_API_KEY", "test-tenor-key")
    monkeypatch.delenv("GIPHY_API_KEY", raising=False)
    monkeypatch.setattr(gif_service, "_http_get_json", lambda url, timeout=8: {
        "results": [
            {
                "id": "123",
                "content_description": "Happy Cat",
                "media_formats": {
                    "gif": {"url": "https://media.tenor.com/abc/cat.gif", "dims": [320, 240]},
                    "tinygif": {"url": "https://media.tenor.com/abc/cat-tiny.gif", "dims": [160, 120]},
                },
            },
            {
                "id": "bad",
                "media_formats": {"gif": {"url": "https://evil.example.com/x.gif"}},
            },
        ]
    })
    rt = client.get("/api/chat/gifs/search?q=cat", headers=hdrs)
    assert rt.status_code == 200
    dt = rt.get_json()["data"]
    assert dt["configured"] is True
    assert dt["provider"] == "tenor"
    assert len(dt["items"]) == 1
    assert dt["items"][0]["url"] == "https://media.tenor.com/abc/cat.gif"

    monkeypatch.delenv("TENOR_API_KEY", raising=False)
    monkeypatch.setenv("GIPHY_API_KEY", "test-giphy-key")
    monkeypatch.setattr(gif_service, "_http_get_json", lambda url, timeout=8: {
        "data": [{
            "id": "xyz",
            "title": "Dance Party",
            "images": {
                "downsized": {"url": "https://media2.giphy.com/media/xyz/giphy.gif"},
                "fixed_width_small": {"url": "https://media2.giphy.com/media/xyz/100w.gif", "width": "100", "height": "80"},
            },
        }]
    })
    rg = client.get("/api/chat/gifs/search?q=dance", headers=hdrs)
    assert rg.status_code == 200
    dg = rg.get_json()["data"]
    assert dg["provider"] == "giphy"
    assert dg["items"][0]["preview_url"] == "https://media2.giphy.com/media/xyz/100w.gif"


def test_gif_fetch_ssrf_guard_and_magic_bytes(client, db, monkeypatch):
    hdrs = _user_headers(db)
    for bad_url in (
        "http://media.tenor.com/a/b.gif",
        "https://127.0.0.1/a.gif",
        "https://169.254.169.254/latest/meta-data",
        "https://evil.example.com/cat.gif",
        "https://user:pass@media.tenor.com/a.gif",
    ):
        r = client.get(f"/api/chat/gifs/fetch?url={bad_url}", headers=hdrs)
        assert r.status_code == 400

    assert gif_service.is_allowed_gif_cdn_url("https://media.tenor.com/a/cat.gif") is True
    assert gif_service.is_allowed_gif_cdn_url("https://media1.giphy.com/media/x/giphy.gif") is True

    # Valid mock bytes return image/gif cleanly
    monkeypatch.setattr(gif_service, "fetch_gif_bytes", lambda url: (b"GIF89a\x01\x00\x01\x00", None))
    ok = client.get("/api/chat/gifs/fetch?url=https://media.tenor.com/a/cat.gif", headers=hdrs)
    assert ok.status_code == 200
    assert ok.mimetype == "image/gif"
    assert ok.data.startswith(b"GIF89a")
