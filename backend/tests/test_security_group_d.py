"""Regression tests for Group D web headers, Android config, and repo hygiene."""

import base64
import hashlib
import json
import os
import re
import subprocess
import uuid


REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def _read_repo_file(*parts):
    with open(os.path.join(REPO_ROOT, *parts), "r", encoding="utf-8") as fh:
        return fh.read()


def test_api_security_headers_and_cache_control(client, monkeypatch):
    monkeypatch.delenv("RENDER", raising=False)
    monkeypatch.delenv("FORCE_HTTPS", raising=False)

    # Plain HTTP dev requests include baseline headers without forcing HSTS.
    res_plain = client.get("/api/chat/auth/me")
    assert res_plain.headers.get("X-Content-Type-Options") == "nosniff"
    assert res_plain.headers.get("X-Frame-Options") == "DENY"
    assert res_plain.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
    assert "camera=(self)" in (res_plain.headers.get("Permissions-Policy") or "")
    assert "Strict-Transport-Security" not in res_plain.headers
    assert res_plain.headers.get("Cache-Control") == "no-store"

    # HTTPS (via ProxyFix X-Forwarded-Proto) includes Strict-Transport-Security.
    res_https = client.get(
        "/api/chat/auth/me",
        headers={"X-Forwarded-Proto": "https"},
    )
    assert res_https.headers.get("Strict-Transport-Security") == "max-age=31536000; includeSubDomains"
    assert res_https.headers.get("Cache-Control") == "no-store"

    # Public branding must preserve its cacheable header instead of being overwritten with no-store.
    res_branding = client.get(
        "/api/chat/branding",
        headers={"X-Forwarded-Proto": "https"},
    )
    assert res_branding.status_code == 200
    assert res_branding.headers.get("Cache-Control") == "public, max-age=30"
    assert res_branding.headers.get("Strict-Transport-Security") == "max-age=31536000; includeSubDomains"


def test_vercel_and_cloudflare_security_headers():
    vercel = json.loads(_read_repo_file("vercel.json"))
    catch_all = next(rule for rule in vercel["headers"] if rule["source"] == "/(.*)")
    hdrs = {h["key"]: h["value"] for h in catch_all["headers"]}

    assert hdrs["Strict-Transport-Security"] == "max-age=31536000; includeSubDomains"
    assert "camera=(self)" in hdrs["Permissions-Policy"]

    csp = hdrs["Content-Security-Policy"]
    inline_scripts = re.findall(r"<script>(.*?)</script>", _read_repo_file("index.html"), re.DOTALL)
    assert len(inline_scripts) == 1
    digest = hashlib.sha256(inline_scripts[0].encode("utf-8")).digest()
    theme_hash = "'sha256-" + base64.b64encode(digest).decode("ascii") + "'"
    assert theme_hash in csp
    assert "worker-src 'self'" in csp
    assert "connect-src 'self' blob: data: https://jdlx-chat-production.up.railway.app https://*.supabase.co wss://*.supabase.co" in csp
    assert " https: wss:;" not in csp

    cf_headers = _read_repo_file("public", "_headers")
    assert "Content-Security-Policy:" in cf_headers
    assert theme_hash in cf_headers
    assert "Strict-Transport-Security: max-age=31536000; includeSubDomains" in cf_headers
    assert "https://jdlx-chat-production.up.railway.app" in cf_headers
    assert "Cache-Control: no-cache, no-store, must-revalidate" in cf_headers


def test_android_manifest_network_security_and_r8():
    manifest = _read_repo_file("android", "app", "src", "main", "AndroidManifest.xml")
    assert 'android:allowBackup="false"' in manifest
    assert 'android:networkSecurityConfig="@xml/network_security_config"' in manifest

    release_net = _read_repo_file(
        "android", "app", "src", "main", "res", "xml", "network_security_config.xml"
    )
    assert 'cleartextTrafficPermitted="false"' in release_net

    gradle = _read_repo_file("android", "app", "build.gradle")
    assert "minifyEnabled true" in gradle
    assert "shrinkResources true" in gradle

    proguard = _read_repo_file("android", "app", "proguard-rules.pro")
    assert "com.getcapacitor.Plugin" in proguard
    assert "in.jdlxmobile.chat.MainActivity" in proguard


def test_repo_hygiene_env_and_audit_marker_untracked():
    assert not os.path.exists(os.path.join(REPO_ROOT, "README.audit-marker.tmp"))
    tracked_env = subprocess.check_output(
        ["git", "ls-files", ".env"],
        cwd=REPO_ROOT,
        text=True,
    ).strip()
    assert tracked_env == ""
    gitignore = _read_repo_file(".gitignore")
    assert "!.env.example" in gitignore
