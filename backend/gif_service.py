"""Server-side GIF search & SSRF-safe animated GIF fetcher for JDLX Chat.

Supports Tenor API v2 (`TENOR_API_KEY`) or GIPHY API (`GIPHY_API_KEY`).
Zero hardcoded keys — when neither env var is set, search reports
`configured=False` honestly so the UI offers device GIF upload instead.
"""

import ipaddress
import json
import logging
import os
import socket
import urllib.error
import urllib.parse
import urllib.request

logger = logging.getLogger(__name__)

MAX_GIF_BYTES = 10 * 1024 * 1024  # 10 MB cap
_GIF_MAGIC_HEADERS = (b"GIF87a", b"GIF89a")

_ALLOWED_CDN_SUFFIXES = (
    ".tenor.com",
    ".giphy.com",
)
_ALLOWED_CDN_EXACT = frozenset({
    "media.tenor.com",
    "c.tenor.com",
    "media.giphy.com",
    "i.giphy.com",
})


def active_gif_provider():
    if (os.environ.get("TENOR_API_KEY") or "").strip():
        return "tenor"
    if (os.environ.get("GIPHY_API_KEY") or "").strip():
        return "giphy"
    return None


def _http_get_json(url, timeout=8):
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "JDLXChat-GIFProxy/1.0", "Accept": "application/json"},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read(2 * 1024 * 1024)
    return json.loads(raw.decode("utf-8"))


def search_gifs(query="", limit=24):
    """Search or fetch trending GIFs. Never sends user IDs or chat text."""
    provider = active_gif_provider()
    clean_limit = min(max(int(limit or 24), 1), 36)
    q = str(query or "").strip()[:80]
    if not provider:
        return {
            "configured": False,
            "provider": None,
            "items": [],
            "message": "Live GIF search is not configured yet. You can still send GIFs directly from your device.",
        }

    if provider == "tenor":
        key = (os.environ.get("TENOR_API_KEY") or "").strip()
        endpoint = "search" if q else "featured"
        params = {
            "key": key,
            "limit": str(clean_limit),
            "media_filter": "gif,tinygif",
            "contentfilter": "medium",
            "client_key": "jdlx_chat",
        }
        if q:
            params["q"] = q
        url = f"https://tenor.googleapis.com/v2/{endpoint}?{urllib.parse.urlencode(params)}"
        try:
            payload = _http_get_json(url)
        except Exception as err:
            logger.warning("Tenor GIF request failed: %s", type(err).__name__)
            return {"configured": True, "provider": "tenor", "items": [], "error": "Could not load GIFs right now."}
        items = []
        for entry in (payload.get("results") or []):
            mf = entry.get("media_formats") or {}
            full = mf.get("gif") or {}
            tiny = mf.get("tinygif") or full
            full_url = str(full.get("url") or "").strip()
            preview_url = str(tiny.get("url") or full_url).strip()
            if not full_url or not is_allowed_gif_cdn_url(full_url):
                continue
            dims = tiny.get("dims") or full.get("dims") or [0, 0]
            items.append({
                "id": f"tenor-{entry.get('id') or len(items)}",
                "title": str(entry.get("content_description") or entry.get("title") or "GIF")[:80],
                "url": full_url,
                "preview_url": preview_url if is_allowed_gif_cdn_url(preview_url) else full_url,
                "width": int(dims[0] or 0) if len(dims) >= 1 else 0,
                "height": int(dims[1] or 0) if len(dims) >= 2 else 0,
                "provider": "tenor",
            })
        return {"configured": True, "provider": "tenor", "items": items}

    # GIPHY provider
    key = (os.environ.get("GIPHY_API_KEY") or "").strip()
    endpoint = "search" if q else "trending"
    params = {
        "api_key": key,
        "limit": str(clean_limit),
        "rating": "pg-13",
    }
    if q:
        params["q"] = q
    url = f"https://api.giphy.com/v1/gifs/{endpoint}?{urllib.parse.urlencode(params)}"
    try:
        payload = _http_get_json(url)
    except Exception as err:
        logger.warning("GIPHY GIF request failed: %s", type(err).__name__)
        return {"configured": True, "provider": "giphy", "items": [], "error": "Could not load GIFs right now."}
    items = []
    for entry in (payload.get("data") or []):
        images = entry.get("images") or {}
        full = images.get("downsized") or images.get("original") or {}
        tiny = images.get("fixed_width_small") or images.get("fixed_width") or full
        full_url = str(full.get("url") or "").strip()
        preview_url = str(tiny.get("url") or full_url).strip()
        if not full_url or not is_allowed_gif_cdn_url(full_url):
            continue
        items.append({
            "id": f"giphy-{entry.get('id') or len(items)}",
            "title": str(entry.get("title") or "GIF")[:80],
            "url": full_url,
            "preview_url": preview_url if is_allowed_gif_cdn_url(preview_url) else full_url,
            "width": int(tiny.get("width") or 0) if str(tiny.get("width") or "").isdigit() else 0,
            "height": int(tiny.get("height") or 0) if str(tiny.get("height") or "").isdigit() else 0,
            "provider": "giphy",
        })
    return {"configured": True, "provider": "giphy", "items": items}


def is_allowed_gif_cdn_url(raw_url):
    text = str(raw_url or "").strip()
    if not text or len(text) > 1000:
        return False
    try:
        parsed = urllib.parse.urlparse(text)
    except Exception:
        return False
    if parsed.scheme.lower() != "https":
        return False
    if parsed.username or parsed.password:
        return False
    if parsed.port not in (None, 443):
        return False
    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        return False
    return host in _ALLOWED_CDN_EXACT or any(host.endswith(suffix) for suffix in _ALLOWED_CDN_SUFFIXES)


def _host_resolves_public(host):
    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except socket.gaierror:
        return False
    if not infos:
        return False
    for info in infos:
        ip_str = info[4][0]
        try:
            addr = ipaddress.ip_address(ip_str)
        except ValueError:
            return False
        if not addr.is_global:
            return False
    return True


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not is_allowed_gif_cdn_url(newurl):
            raise urllib.error.URLError("Blocked redirect to untrusted host")
        host = (urllib.parse.urlparse(newurl).hostname or "").lower().rstrip(".")
        if not _host_resolves_public(host):
            raise urllib.error.URLError("Blocked redirect to non-public address")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_gif_bytes(raw_url, max_bytes=MAX_GIF_BYTES):
    """Fetch validated animated GIF bytes from an allowlisted HTTPS CDN host."""
    if not is_allowed_gif_cdn_url(raw_url):
        return None, "GIF host is not allowed"
    host = (urllib.parse.urlparse(raw_url).hostname or "").lower().rstrip(".")
    if not _host_resolves_public(host):
        return None, "GIF host could not be verified"

    opener = urllib.request.build_opener(_SafeRedirectHandler())
    req = urllib.request.Request(
        raw_url,
        headers={"User-Agent": "JDLXChat-GIFProxy/1.0", "Accept": "image/gif,*/*;q=0.5"},
        method="GET",
    )
    try:
        with opener.open(req, timeout=12) as resp:
            content_len = resp.headers.get("Content-Length")
            if content_len and content_len.isdigit() and int(content_len) > max_bytes:
                return None, "GIF exceeds the 10 MB limit"
            chunks = []
            total = 0
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    return None, "GIF exceeds the 10 MB limit"
                chunks.append(chunk)
            data = b"".join(chunks)
    except Exception as err:
        logger.warning("GIF fetch failed: %s", type(err).__name__)
        return None, "Could not download the selected GIF"

    if len(data) < 6 or not data.startswith(_GIF_MAGIC_HEADERS):
        return None, "Selected file is not a valid animated GIF"
    return data, None
