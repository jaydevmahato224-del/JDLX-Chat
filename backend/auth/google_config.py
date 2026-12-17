"""Read the Chat service's Google OAuth settings, including live panel changes."""

import os
import re


def _setting(name):
    value = (os.environ.get(name) or "").strip()
    if value.startswith(("<", "${")) or value.lower() in {"changeme", "replace_me"}:
        return ""
    return value


def google_credentials():
    """Use the existing service-level fallback only as a complete pair."""
    for prefix in ("CHAT_GOOGLE_", "GOOGLE_"):
        client_id = _setting(prefix + "CLIENT_ID")
        secret = _setting(prefix + "CLIENT_SECRET")
        if not client_id and not secret:
            continue
        # Never mix a dedicated ID with a different OAuth client's secret.
        if not secret or not re.fullmatch(r"[A-Za-z0-9_-]+\.apps\.googleusercontent\.com", client_id):
            return None
        return client_id, secret
    return None


def google_redirect_uri():
    configured = _setting("CHAT_GOOGLE_REDIRECT_URI")
    if configured:
        return configured
    # A legacy generic callback can point to a completely different service.
    domain = _setting("RAILWAY_PUBLIC_DOMAIN")
    if domain and re.fullmatch(r"[A-Za-z0-9.-]+", domain):
        return f"https://{domain}/google/callback"
    return _setting("GOOGLE_REDIRECT_URI")
