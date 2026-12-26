"""Official Openverse API integration for JDLX Vibe (CC0 / public domain only).

Rules enforced here:
- Anonymous access by default (optional OPENVERSE_ACCESS_TOKEN supported later).
- Strict respect for Openverse rate limits (live anon_search limit observed: 10/day).
- Persistent caching of discovery searches (vibe_openverse_cache + memory cache).
- Only CC0 (cc0) and Public Domain Mark (pdm) with verified creativecommons.org URLs.
- Strict SSRF protection and provider host allowlist before downloading any audio.
- Audio magic-byte verification and strict byte cap (never trusts Content-Type alone).
- Imported tracks are ALWAYS queued as pending_review; admin verification & approval
  are strictly required before publishing.
"""

from __future__ import annotations

import datetime
import hashlib
import ipaddress
import json
import logging
import os
import re
import socket
import tempfile
import threading
import time
from urllib.parse import urljoin, urlparse

import requests

from vibe.config import (
    ALLOWED_AUDIO_MIME_TYPES,
    EXT_TO_CANONICAL_MIME,
    VibeOpenverseConfig,
    get_vibe_openverse_config,
)

logger = logging.getLogger("jdlx_vibe.openverse")

ALLOWED_LICENSES = frozenset({"cc0", "pdm"})
ALLOWED_LICENSE_PATHS = {
    "cc0": ("/publicdomain/zero/",),
    "pdm": ("/publicdomain/mark/",),
}

# Commercial-friendly open-license audio hostnames allowed for automated import.
# Freesound and Jamendo are intentionally EXCLUDED because their API/portal
# terms restrict commercial (including ad-supported) apps without separate
# paid/negotiated agreements. Openverse remains discovery-only for those sources.
DEFAULT_ALLOWED_AUDIO_HOSTS = frozenset({
    "upload.wikimedia.org",
    "archive.org",
    "incompetech.com",
})
EXCLUDED_AUTOMATED_IMPORT_SOURCES = frozenset({
    "freesound",
    "jamendo",
})
_ARCHIVE_SUBDOMAIN_RE = re.compile(r"^ia\d+\.us\.archive\.org$")
_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
_CGNAT_NET = ipaddress.ip_network("100.64.0.0/10")
_NAT64_NET = ipaddress.ip_network("64:ff9b::/96")

# Curated discovery presets aligned with JDLX Vibe priorities.
CURATED_DISCOVERY_PRESETS: dict[str, dict[str, str]] = {
    "indian_independent": {
        "q": "indian instrumental",
        "region_tag": "indian_independent",
        "description": "Independent Indian instrumental music under CC0/public domain",
    },
    "indian_folk": {
        "q": "indian folk traditional",
        "region_tag": "indian_folk",
        "description": "Traditional Indian folk recordings under CC0/public domain",
    },
    "instrumental": {
        "q": "indian flute sitar tabla instrumental",
        "region_tag": "instrumental",
        "description": "Acoustic Indian classical/folk instruments",
    },
    "relaxing": {
        "q": "relaxing tanpura ambient meditation",
        "region_tag": "relaxing",
        "description": "Calm ambient and tanpura soundscapes",
    },
}

_MAX_REDIRECTS = 3
_API_TIMEOUT_S = (5.0, 15.0)
_DOWNLOAD_TIMEOUT_S = (5.0, 30.0)
_DOWNLOAD_TOTAL_DEADLINE_S = 90.0
_LICENSE_CHECK_TIMEOUT_S = (4.0, 8.0)

_CACHE_LOCK = threading.Lock()
_MEMORY_SEARCH_CACHE: dict[str, tuple[float, dict]] = {}
_DAILY_SEARCH_COUNTER: dict[str, int] = {}
_LAST_RATE_HEADERS: dict[str, str] = {}


class OpenverseError(RuntimeError):
    """Sanitized Openverse integration error."""


class OpenverseRateLimitError(OpenverseError):
    """Raised when Openverse rate limit or local daily quota guard triggers."""

    def __init__(self, message: str, retry_after: int | None = None):
        super().__init__(message)
        self.retry_after = retry_after


class OpenverseLicenseError(OpenverseError):
    """Raised when a track fails strict CC0 / public-domain license checks."""


class OpenverseSSRFError(OpenverseError):
    """Raised when an audio URL fails HTTPS, host-allowlist, or public-IP checks."""


def _utc_day() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")


def _utc_day_start_epoch() -> int:
    now = datetime.datetime.now(datetime.timezone.utc)
    start = datetime.datetime(now.year, now.month, now.day, tzinfo=datetime.timezone.utc)
    return int(start.timestamp())


def validate_openverse_id(openverse_id: str) -> str:
    raw = str(openverse_id or "").strip().lower()
    if not _UUID_RE.match(raw):
        raise OpenverseError("Invalid Openverse track identifier (expected UUID)")
    return raw


def is_verified_pd_license(license_code: str | None, license_url: str | None) -> bool:
    """True only when license is CC0/PDM and URL matches official Creative Commons PD path."""
    code = str(license_code or "").strip().lower()
    if code not in ALLOWED_LICENSES:
        return False
    url = str(license_url or "").strip()
    if not url:
        return False
    parsed = urlparse(url)
    if parsed.scheme != "https":
        return False
    host = (parsed.hostname or "").lower()
    if host not in ("creativecommons.org", "www.creativecommons.org"):
        return False
    path = (parsed.path or "").lower()
    return any(path.startswith(prefix) for prefix in ALLOWED_LICENSE_PATHS[code])


def _is_public_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    # RFC 6052 NAT64 well-known prefix (64:ff9b::/96) wraps an IPv4 address in the
    # low 32 bits; Python marks it is_reserved=True. Validate the embedded IPv4 so
    # DNS64 hosts like archive.org work while wrapped private/metadata IPs stay blocked.
    if ip.version == 6 and ip in _NAT64_NET:
        embedded_v4 = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
        return _is_public_ip(str(embedded_v4))
    if ip.version == 4 and ip in _CGNAT_NET:
        return False
    return bool(ip.is_global and not (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified))


def _is_allowed_audio_host(host: str, extra_hosts: tuple[str, ...] = ()) -> bool:
    h = (host or "").strip().lower().rstrip(".")
    if not h:
        return False
    if h in DEFAULT_ALLOWED_AUDIO_HOSTS or h in extra_hosts:
        return True
    if _ARCHIVE_SUBDOMAIN_RE.match(h):
        return True
    return False


def validate_safe_remote_audio_url(
    url: str,
    *,
    extra_hosts: tuple[str, ...] = (),
    resolve_dns: bool = True,
) -> str:
    """Allow only HTTPS URLs on allowlisted audio hosts resolving to global public IPs."""
    raw = str(url or "").strip()
    if not raw or any(ch.isspace() for ch in raw) or "\x00" in raw:
        raise OpenverseSSRFError("Invalid remote audio URL")
    parsed = urlparse(raw)
    if parsed.scheme != "https":
        raise OpenverseSSRFError("Only HTTPS remote audio URLs are permitted")
    if parsed.username or parsed.password:
        raise OpenverseSSRFError("Credentials in remote audio URLs are forbidden")
    host = (parsed.hostname or "").lower().rstrip(".")
    if not _is_allowed_audio_host(host, extra_hosts):
        raise OpenverseSSRFError(f"Audio host '{host}' is not on the verified provider allowlist")
    if parsed.port not in (None, 443):
        raise OpenverseSSRFError("Only standard HTTPS port 443 is permitted for audio imports")
    if resolve_dns:
        try:
            infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
        except OSError as exc:
            raise OpenverseSSRFError(f"Could not resolve audio host '{host}'") from exc
        if not infos:
            raise OpenverseSSRFError(f"No IP addresses resolved for '{host}'")
        for info in infos:
            ip_str = info[4][0]
            if not _is_public_ip(ip_str):
                raise OpenverseSSRFError(f"Blocked non-public IP resolved for audio host '{host}'")
    return raw


def sniff_audio_extension(header: bytes) -> str | None:
    """Identify audio container format from file magic bytes (never trusts HTTP headers)."""
    if not header or len(header) < 12:
        return None
    # Explicitly reject HTML/XML/JSON/SVG masquerading as audio.
    stripped = header.lstrip()[:16].lower()
    if stripped.startswith((b"<!doctype", b"<html", b"<svg", b"<?xml", b"{", b"[")):
        return None
    if header.startswith(b"ID3"):
        return "mp3"
    if header.startswith(b"OggS"):
        return "ogg"
    if header.startswith(b"fLaC"):
        return "flac"
    if header[0:4] == b"RIFF" and header[8:12] == b"WAVE":
        return "wav"
    if header.startswith(b"\x1a\x45\xdf\xa3"):
        return "webm"
    if header[4:8] == b"ftyp":
        brand = header[8:12].lower()
        if brand in (b"heic", b"heix", b"hevc", b"hevx", b"avif", b"avis", b"mif1", b"msf1"):
            return None
        return "m4a"
    if header[0] == 0xFF and (header[1] & 0xE0) == 0xE0:
        # Distinguish AAC ADTS (layer bits == 00) vs MPEG audio (layer bits != 00).
        return "aac" if (header[1] & 0x06) == 0x00 else "mp3"
    return None


def _sanitize_track_metadata(raw: dict) -> dict:
    """Return a clean, credential-free metadata projection for a track."""
    license_code = str(raw.get("license") or "").strip().lower()
    license_url = str(raw.get("license_url") or "").strip()
    audio_url = str(raw.get("url") or "").strip()
    audio_host = (urlparse(audio_url).hostname or "").lower() if audio_url else ""
    landing_url = str(raw.get("foreign_landing_url") or "").strip()
    tags = []
    for tag in raw.get("tags") or []:
        if isinstance(tag, dict) and tag.get("name"):
            tags.append(str(tag["name"])[:40])
        elif isinstance(tag, str):
            tags.append(tag[:40])
        if len(tags) >= 12:
            break

    source_name = str(raw.get("source") or "").strip().lower()[:60]
    audio_host = (urlparse(audio_url).hostname or "").lower() if audio_url else ""
    auto_import_ok = (
        source_name not in EXCLUDED_AUTOMATED_IMPORT_SOURCES
        and _is_allowed_audio_host(audio_host)
        and is_verified_pd_license(license_code, license_url)
    )

    return {
        "openverse_id": str(raw.get("id") or "").strip().lower(),
        "title": str(raw.get("title") or "").strip()[:180] or "Untitled",
        "creator": str(raw.get("creator") or "").strip()[:140],
        "creator_url": str(raw.get("creator_url") or "").strip()[:300],
        "source": source_name,
        "provider": str(raw.get("provider") or source_name).strip().lower()[:60],
        "license": license_code,
        "license_version": str(raw.get("license_version") or "").strip()[:20],
        "license_url": license_url[:300],
        "license_valid_pd": is_verified_pd_license(license_code, license_url),
        "automated_import_allowed": auto_import_ok,
        "commercial_source_policy": (
            "commercial_import_allowed"
            if source_name not in EXCLUDED_AUTOMATED_IMPORT_SOURCES and _is_allowed_audio_host(audio_host)
            else "excluded_noncommercial_api"
        ),
        "filetype": str(raw.get("filetype") or "").strip().lower()[:16],
        "duration_ms": int(raw["duration"]) if isinstance(raw.get("duration"), (int, float)) and raw["duration"] >= 0 else None,
        "audio_url": audio_url,
        "audio_url_host": audio_host,
        "foreign_landing_url": landing_url[:400],
        "attribution": str(raw.get("attribution") or "").strip()[:400],
        "tags": tags,
        "mature": bool(raw.get("mature", False)),
    }


def _record_rate_headers(headers: dict | requests.structures.CaseInsensitiveDict) -> dict[str, str]:
    captured = {
        k.lower(): str(v)
        for k, v in headers.items()
        if any(tok in k.lower() for tok in ("x-ratelimit-", "retry-after"))
    }
    if captured:
        with _CACHE_LOCK:
            _LAST_RATE_HEADERS.update(captured)
    return captured


def get_openverse_quota_snapshot() -> dict:
    with _CACHE_LOCK:
        day = _utc_day()
        return {
            "mode": "authenticated" if get_vibe_openverse_config().access_token else "anonymous",
            "local_daily_searches_used": _DAILY_SEARCH_COUNTER.get(day, 0),
            "local_daily_search_cap": get_vibe_openverse_config().anon_daily_search_cap,
            "last_rate_headers": dict(_LAST_RATE_HEADERS),
        }


def reset_openverse_caches() -> None:
    """Test helper."""
    with _CACHE_LOCK:
        _MEMORY_SEARCH_CACHE.clear()
        _DAILY_SEARCH_COUNTER.clear()
        _LAST_RATE_HEADERS.clear()


class OpenverseClient:
    """Official Openverse audio API client with caching, rate guards, and SSRF checks."""

    def __init__(self, config: VibeOpenverseConfig | None = None, session: requests.Session | None = None):
        self.config = config or get_vibe_openverse_config()
        self._session = session or requests.Session()

    def _headers(self) -> dict[str, str]:
        headers = {
            "User-Agent": self.config.user_agent,
            "Accept": "application/json",
        }
        if self.config.access_token:
            headers["Authorization"] = f"Bearer {self.config.access_token}"
        return headers

    def _cache_key(self, params: dict) -> str:
        canonical = json.dumps(params, sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    def _read_cache(self, cache_key: str, db_conn=None) -> dict | None:
        now = time.time()
        with _CACHE_LOCK:
            entry = _MEMORY_SEARCH_CACHE.get(cache_key)
            if entry and entry[0] > now:
                return entry[1]
        if db_conn is not None:
            try:
                row = db_conn.execute(
                    "SELECT response_json, expires_at FROM vibe_openverse_cache WHERE cache_key = ?",
                    (cache_key,),
                ).fetchone()
                if row and int(row[1]) > int(now):
                    data = json.loads(row[0])
                    with _CACHE_LOCK:
                        _MEMORY_SEARCH_CACHE[cache_key] = (float(row[1]), data)
                    return data
            except Exception as exc:
                logger.debug("Openverse DB cache read skipped: %s", type(exc).__name__)
        return None

    def _write_cache(self, cache_key: str, query: dict, payload: dict, db_conn=None) -> None:
        now = int(time.time())
        expires = now + self.config.cache_ttl_s
        with _CACHE_LOCK:
            if len(_MEMORY_SEARCH_CACHE) > 256:
                _MEMORY_SEARCH_CACHE.clear()
            _MEMORY_SEARCH_CACHE[cache_key] = (float(expires), payload)
        if db_conn is not None:
            try:
                db_conn.execute(
                    """
                    INSERT OR REPLACE INTO vibe_openverse_cache
                        (cache_key, query_json, response_json, fetched_at, expires_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (
                        cache_key,
                        json.dumps(query, sort_keys=True),
                        json.dumps(payload),
                        now,
                        expires,
                    ),
                )
                db_conn.commit()
            except Exception as exc:
                logger.debug("Openverse DB cache write skipped: %s", type(exc).__name__)

    def _consume_search_quota(self, db_conn=None) -> None:
        if self.config.access_token:
            return
        day = _utc_day()
        db_used = 0
        if db_conn is not None:
            try:
                row = db_conn.execute(
                    "SELECT COUNT(*) FROM vibe_openverse_cache WHERE fetched_at >= ?",
                    (_utc_day_start_epoch(),),
                ).fetchone()
                db_used = int(row[0]) if row else 0
            except Exception:
                db_used = 0
        with _CACHE_LOCK:
            mem_used = _DAILY_SEARCH_COUNTER.get(day, 0)
            used = max(mem_used, db_used)
            if used >= self.config.anon_daily_search_cap:
                raise OpenverseRateLimitError(
                    f"Openverse daily anonymous search safeguard reached ({used}/{self.config.anon_daily_search_cap}). "
                    "Use cached results or configure OPENVERSE_ACCESS_TOKEN."
                )
            _DAILY_SEARCH_COUNTER[day] = used + 1

    def search_audio(
        self,
        *,
        query: str | None = None,
        preset: str | None = None,
        page: int = 1,
        page_size: int = 5,
        source: str | None = None,
        db_conn=None,
    ) -> dict:
        """Discover CC0 / public-domain audio tracks with aggressive caching."""
        selected_preset = CURATED_DISCOVERY_PRESETS.get(str(preset or "").strip().lower())
        q = (query or (selected_preset["q"] if selected_preset else "")).strip()
        if not q:
            raise OpenverseError("Search query or valid preset is required")
        if len(q) > 120:
            raise OpenverseError("Search query is too long")

        safe_page = max(1, min(20, int(page)))
        safe_size = max(1, min(10, int(page_size)))
        params: dict[str, str | int] = {
            "q": q,
            # Strictly request CC0 and Public Domain Mark only.
            "license": "cc0,pdm",
            "page": safe_page,
            "page_size": safe_size,
            "mature": "false",
        }
        if source:
            clean_src = re.sub(r"[^a-z0-9_-]", "", str(source).strip().lower())
            if clean_src:
                params["source"] = clean_src

        cache_key = self._cache_key(params)
        cached = self._read_cache(cache_key, db_conn=db_conn)
        if cached is not None:
            return {**cached, "cached": True}

        self._consume_search_quota(db_conn=db_conn)
        url = f"{self.config.api_base}/audio/"
        try:
            resp = self._session.get(
                url,
                params=params,
                headers=self._headers(),
                timeout=_API_TIMEOUT_S,
            )
        except requests.exceptions.RequestException as exc:
            raise OpenverseError(f"Openverse search failed: {type(exc).__name__}") from exc

        rate_headers = _record_rate_headers(resp.headers)
        if resp.status_code == 429:
            retry_raw = resp.headers.get("Retry-After")
            retry_after = int(retry_raw) if retry_raw and retry_raw.isdigit() else None
            raise OpenverseRateLimitError("Openverse API rate limit reached (HTTP 429)", retry_after=retry_after)
        if resp.status_code != 200:
            raise OpenverseError(f"Openverse search returned HTTP {resp.status_code}")

        try:
            raw_json = resp.json()
        except ValueError as exc:
            raise OpenverseError("Openverse returned invalid JSON") from exc

        results = []
        skipped_unverified = 0
        for item in raw_json.get("results") or []:
            meta = _sanitize_track_metadata(item)
            if not meta["license_valid_pd"] or meta["mature"]:
                skipped_unverified += 1
                continue
            results.append({k: v for k, v in meta.items() if k != "audio_url"})

        payload = {
            "query": q,
            "preset": preset if selected_preset else None,
            "region_tag": selected_preset["region_tag"] if selected_preset else None,
            "result_count": int(raw_json.get("result_count") or 0),
            "page": safe_page,
            "page_size": safe_size,
            "results": results,
            "skipped_unverified": skipped_unverified,
            "rate_headers": rate_headers,
            "cached": False,
        }
        self._write_cache(cache_key, params, payload, db_conn=db_conn)
        return payload

    def get_track(self, openverse_id: str) -> dict:
        """Fetch a single track's live metadata directly from Openverse."""
        oid = validate_openverse_id(openverse_id)
        url = f"{self.config.api_base}/audio/{oid}/"
        try:
            resp = self._session.get(url, headers=self._headers(), timeout=_API_TIMEOUT_S)
        except requests.exceptions.RequestException as exc:
            raise OpenverseError(f"Openverse lookup failed: {type(exc).__name__}") from exc

        _record_rate_headers(resp.headers)
        if resp.status_code == 404:
            raise OpenverseError("Openverse track not found")
        if resp.status_code == 429:
            raise OpenverseRateLimitError("Openverse API rate limit reached (HTTP 429)")
        if resp.status_code != 200:
            raise OpenverseError(f"Openverse lookup returned HTTP {resp.status_code}")
        try:
            raw = resp.json()
        except ValueError as exc:
            raise OpenverseError("Openverse returned invalid JSON") from exc
        return _sanitize_track_metadata(raw)

    def verify_source_license(self, track_meta: dict) -> dict:
        """Verify license code/URL, commercial provider policy, and landing page."""
        source_name = str(track_meta.get("source") or "").strip().lower()
        if source_name in EXCLUDED_AUTOMATED_IMPORT_SOURCES:
            raise OpenverseLicenseError(
                f"Automated imports from '{source_name}' are disabled because its API/portal terms restrict commercial (ad-supported) apps. Use Wikimedia Commons, Archive.org, or direct artist-licensed files."
            )
        if not is_verified_pd_license(track_meta.get("license"), track_meta.get("license_url")):
            raise OpenverseLicenseError(
                "Only verified CC0 or Public Domain Mark tracks with official creativecommons.org URLs are permitted."
            )
        if track_meta.get("mature"):
            raise OpenverseLicenseError("Mature-flagged tracks are excluded from JDLX Vibe.")

        landing_url = str(track_meta.get("foreign_landing_url") or "").strip()
        if not landing_url:
            raise OpenverseLicenseError("Track is missing its original source landing URL.")
        parsed = urlparse(landing_url)
        if parsed.scheme != "https" or not parsed.hostname:
            raise OpenverseLicenseError("Source landing URL must be a valid HTTPS URL.")

        landing_checked = False
        landing_mentions_pd = False
        notes = "Openverse API reports CC0/PDM. Human admin verification required before publishing."

        # Only probe landing pages on known public audio hosts with public-IP SSRF guard.
        if _is_allowed_audio_host(parsed.hostname, self.config.extra_allowed_audio_hosts):
            try:
                validate_safe_remote_audio_url(
                    landing_url,
                    extra_hosts=self.config.extra_allowed_audio_hosts,
                    resolve_dns=True,
                )
                resp = self._session.get(
                    landing_url,
                    headers={"User-Agent": self.config.user_agent, "Accept": "text/html"},
                    timeout=_LICENSE_CHECK_TIMEOUT_S,
                    allow_redirects=False,
                    stream=True,
                )
                if resp.status_code == 200:
                    landing_checked = True
                    # Read at most 128 KiB to search for Creative Commons PD/CC0 markers.
                    chunk = b""
                    for part in resp.iter_content(chunk_size=16384):
                        chunk += part
                        if len(chunk) >= 131072:
                            break
                    text = chunk.decode("utf-8", errors="ignore").lower()
                    landing_mentions_pd = any(
                        marker in text
                        for marker in (
                            "publicdomain/zero",
                            "publicdomain/mark",
                            "cc0 1.0",
                            "creative commons 0",
                            "public domain mark",
                        )
                    )
                    if landing_mentions_pd:
                        notes = (
                            "Landing page reachable and references CC0/public domain. "
                            "Final admin sign-off still required before publishing."
                        )
                    else:
                        notes = (
                            "Landing page reachable but CC0/PDM marker was not confirmed automatically. "
                            "Manual verification required before publishing."
                        )
                resp.close()
            except Exception:
                notes = (
                    "Automatic landing-page verification skipped or unavailable. "
                    "Manual verification required before publishing."
                )

        return {
            "license_code": track_meta["license"],
            "license_version": track_meta.get("license_version") or "",
            "license_url": track_meta["license_url"],
            "source_landing_url": landing_url,
            "landing_checked": landing_checked,
            "landing_mentions_pd": landing_mentions_pd,
            # Always require explicit human admin verification before publishing.
            "license_status": "unverified",
            "verification_notes": notes,
        }

    def download_verified_audio_to_tempfile(
        self,
        url: str,
        *,
        max_bytes: int,
        resolve_dns: bool = True,
        deadline_seconds: float = _DOWNLOAD_TOTAL_DEADLINE_S,
    ) -> tuple[str, int, str, str, str]:
        """Stream verified audio directly to a temp file with a hard wall-clock deadline.

        Returns ``(temp_path, size_bytes, sha256_hex, ext, canonical_mime)``.
        Caller owns deleting ``temp_path`` on success; on any error it is removed here.
        """
        current_url = validate_safe_remote_audio_url(
            url,
            extra_hosts=self.config.extra_allowed_audio_hosts,
            resolve_dns=resolve_dns,
        )
        deadline = time.monotonic() + max(1.0, float(deadline_seconds))
        resp = None
        for _hop in range(_MAX_REDIRECTS + 1):
            if time.monotonic() >= deadline:
                raise OpenverseError("Audio download exceeded maximum allowed time")
            try:
                resp = self._session.get(
                    current_url,
                    headers={"User-Agent": self.config.user_agent, "Accept": "audio/*"},
                    timeout=_DOWNLOAD_TIMEOUT_S,
                    stream=True,
                    allow_redirects=False,
                )
            except requests.exceptions.RequestException as exc:
                raise OpenverseError(f"Audio download failed: {type(exc).__name__}") from exc

            if resp.status_code in (301, 302, 303, 307, 308):
                loc = resp.headers.get("Location")
                resp.close()
                if not loc:
                    raise OpenverseSSRFError("Audio server returned empty redirect")
                next_url = urljoin(current_url, loc)
                current_url = validate_safe_remote_audio_url(
                    next_url,
                    extra_hosts=self.config.extra_allowed_audio_hosts,
                    resolve_dns=resolve_dns,
                )
                continue
            break

        if resp is None or resp.status_code != 200:
            code = resp.status_code if resp is not None else 0
            if resp is not None:
                resp.close()
            raise OpenverseError(f"Remote audio host returned HTTP {code}")

        tmp_path = None
        try:
            content_length_raw = resp.headers.get("Content-Length")
            if content_length_raw and content_length_raw.isdigit() and int(content_length_raw) > max_bytes:
                raise OpenverseError("Remote audio file exceeds maximum allowed import size")

            hasher = hashlib.sha256()
            header = bytearray()
            total = 0
            with tempfile.NamedTemporaryFile(prefix="jdlx_vibe_dl_", suffix=".bin", delete=False) as tmp:
                tmp_path = tmp.name
                for chunk in resp.iter_content(chunk_size=65536):
                    if time.monotonic() >= deadline:
                        raise OpenverseError("Audio download exceeded maximum allowed time")
                    if not chunk:
                        continue
                    total += len(chunk)
                    if total > max_bytes:
                        raise OpenverseError("Remote audio stream exceeded maximum allowed import size")
                    if len(header) < 32:
                        header.extend(chunk[: 32 - len(header)])
                    hasher.update(chunk)
                    tmp.write(chunk)

            if total <= 0:
                raise OpenverseError("Remote audio stream returned empty payload")
            ext = sniff_audio_extension(bytes(header))
            if not ext:
                raise OpenverseError("Downloaded payload failed audio magic-byte validation")

            header_ct = (resp.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
            canonical_mime = EXT_TO_CANONICAL_MIME[ext]
            if header_ct in ALLOWED_AUDIO_MIME_TYPES and ALLOWED_AUDIO_MIME_TYPES[header_ct] == ext:
                canonical_mime = header_ct
            return tmp_path, total, hasher.hexdigest(), ext, canonical_mime
        except Exception:
            if tmp_path:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass
            raise
        finally:
            resp.close()

    def download_verified_audio(self, url: str, *, max_bytes: int, resolve_dns: bool = True) -> tuple[bytes, str, str]:
        """Download audio bytes safely (HTTPS + allowlist + SSRF + redirect checks + magic bytes)."""
        tmp_path, _total, _sha, ext, canonical_mime = self.download_verified_audio_to_tempfile(
            url,
            max_bytes=max_bytes,
            resolve_dns=resolve_dns,
        )
        try:
            with open(tmp_path, "rb") as fh:
                return fh.read(), ext, canonical_mime
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

    def check_connectivity(self, *, probe_search: bool = False) -> dict:
        """Non-destructive Openverse reachability check (uses cache or single lightweight GET)."""
        quota = get_openverse_quota_snapshot()
        try:
            if probe_search:
                data = self.search_audio(preset="indian_independent", page=1, page_size=1)
                return {
                    "reachable": True,
                    "mode": quota["mode"],
                    "cached": data.get("cached", False),
                    "sample_count": len(data.get("results") or []),
                    "result_count": data.get("result_count", 0),
                    "rate_headers": data.get("rate_headers") or quota["last_rate_headers"],
                }
            return {
                "reachable": None,
                "mode": quota["mode"],
                "quota": quota,
                "note": "Live Openverse search consumes 1 of 10/day anonymous search requests; use probe_search explicitly.",
            }
        except OpenverseError as exc:
            return {"reachable": False, "mode": quota["mode"], "error": str(exc)}
