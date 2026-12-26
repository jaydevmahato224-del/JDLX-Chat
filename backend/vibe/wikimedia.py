"""Commercial-friendly Wikimedia Commons & Internet Archive audio discovery.

Both Wikimedia Commons (CC0 / Public Domain files) and Internet Archive
(public-domain / CC0 dedicated items) permit free commercial reuse of the
underlying audio when BOTH recording and composition rights are verified.
Still enforces explicit admin dual-rights verification before publishing.
"""

from __future__ import annotations

import re
from urllib.parse import quote, urlparse

import requests

from vibe.config import get_vibe_openverse_config
from vibe.openverse import OpenverseError, OpenverseLicenseError

COMMONS_API_URL = "https://commons.wikimedia.org/w/api.php"
ARCHIVE_META_BASE = "https://archive.org/metadata"
_ALLOWED_COMMONS_LICENSES = frozenset({"cc0", "public domain", "pd"})
_ALLOWED_COMMONS_MIMES = frozenset({
    "audio/mpeg",
    "audio/flac",
    "audio/x-flac",
    "audio/wav",
    "audio/x-wav",
    "audio/mp4",
    "audio/ogg",
    "application/ogg",
})
_ARCHIVE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{1,120}$")
_ARCHIVE_PD_LICENSE_PREFIXES = (
    "https://creativecommons.org/publicdomain/zero/",
    "http://creativecommons.org/publicdomain/zero/",
    "https://creativecommons.org/licenses/publicdomain/",
    "http://creativecommons.org/licenses/publicdomain/",
    "https://creativecommons.org/publicdomain/mark/",
    "http://creativecommons.org/publicdomain/mark/",
)
_TIMEOUT_S = (5.0, 15.0)


def _strip_html(raw: object, limit: int = 260) -> str:
    text = re.sub(r"<[^>]+>", " ", str(raw or ""))
    return re.sub(r"\s+", " ", text).strip()[:limit]


def is_commons_pd_license(license_short_name: str | None) -> bool:
    name = str(license_short_name or "").strip().lower()
    if not name:
        return False
    return name in _ALLOWED_COMMONS_LICENSES or name.startswith("cc0")


def is_archive_pd_license_url(license_url: str | None) -> bool:
    url = str(license_url or "").strip().lower()
    if not url:
        return False
    return any(url.startswith(prefix) for prefix in _ARCHIVE_PD_LICENSE_PREFIXES)


def _headers() -> dict[str, str]:
    ua = get_vibe_openverse_config().user_agent
    return {"User-Agent": ua, "Accept": "application/json"}


class WikimediaCommonsClient:
    """Official MediaWiki API client for CC0/PD audio on Wikimedia Commons."""

    def __init__(self, session: requests.Session | None = None):
        self._session = session or requests.Session()

    def search_audio(self, query: str, *, limit: int = 10) -> list[dict]:
        q = str(query or "").strip()
        if not q or len(q) > 160:
            raise OpenverseError("Search query must be 1..160 characters")
        safe_limit = max(1, min(20, int(limit)))
        try:
            resp = self._session.get(
                COMMONS_API_URL,
                params={
                    "action": "query",
                    "format": "json",
                    "generator": "search",
                    "gsrnamespace": "6",
                    "gsrsearch": f'filetype:audio ("CC0" OR "Public domain") {q}',
                    "gsrlimit": str(safe_limit),
                    "prop": "imageinfo",
                    "iiprop": "url|size|mime|extmetadata",
                },
                headers=_headers(),
                timeout=_TIMEOUT_S,
            )
        except requests.exceptions.RequestException as exc:
            raise OpenverseError(f"Wikimedia Commons search failed: {type(exc).__name__}") from exc
        if resp.status_code != 200:
            raise OpenverseError(f"Wikimedia Commons returned HTTP {resp.status_code}")
        try:
            payload = resp.json()
        except ValueError as exc:
            raise OpenverseError("Wikimedia Commons returned invalid JSON") from exc
        pages = ((payload if isinstance(payload, dict) else {}).get("query") or {}).get("pages") or {}
        results = []
        for page in sorted(pages.values(), key=lambda p: p.get("title", "")):
            ii = (page.get("imageinfo") or [{}])[0]
            mime = str(ii.get("mime") or "").lower()
            meta = ii.get("extmetadata") or {}
            lic_short = _strip_html((meta.get("LicenseShortName") or {}).get("value"), 60)
            if mime not in _ALLOWED_COMMONS_MIMES or not is_commons_pd_license(lic_short):
                continue
            title = str(page.get("title") or "")
            results.append({
                "file_title": title,
                "title": title.removeprefix("File:").rsplit(".", 1)[0].replace("_", " "),
                "creator": _strip_html((meta.get("Artist") or {}).get("value"), 140),
                "mime_type": mime,
                "size_bytes": int(ii.get("size") or 0),
                "license": lic_short,
                "license_url": _strip_html((meta.get("LicenseUrl") or {}).get("value"), 300),
                "description": _strip_html((meta.get("ImageDescription") or {}).get("value"), 260),
                "source_landing_url": f"https://commons.wikimedia.org/wiki/{quote(title.replace(' ', '_'), safe='/:()')}",
                "source": "wikimedia",
            })
        return results

    def get_file_info(self, file_title: str) -> dict:
        title = str(file_title or "").strip()
        if not title.startswith("File:") or len(title) > 220 or "\x00" in title:
            raise OpenverseError("file_title must start with 'File:'")
        try:
            resp = self._session.get(
                COMMONS_API_URL,
                params={
                    "action": "query",
                    "format": "json",
                    "titles": title,
                    "prop": "imageinfo|revisions",
                    "rvprop": "content",
                    "rvslots": "main",
                    "iiprop": "url|size|mime|extmetadata",
                },
                headers=_headers(),
                timeout=_TIMEOUT_S,
            )
        except requests.exceptions.RequestException as exc:
            raise OpenverseError(f"Wikimedia Commons lookup failed: {type(exc).__name__}") from exc
        if resp.status_code != 200:
            raise OpenverseError(f"Wikimedia Commons returned HTTP {resp.status_code}")
        try:
            payload = resp.json()
        except ValueError as exc:
            raise OpenverseError("Wikimedia Commons returned invalid JSON") from exc
        pages = ((payload if isinstance(payload, dict) else {}).get("query") or {}).get("pages") or {}
        page = next(iter(pages.values()), {})
        if not page or "missing" in page:
            raise OpenverseError("Wikimedia Commons file not found")
        ii = (page.get("imageinfo") or [{}])[0]
        meta = ii.get("extmetadata") or {}
        lic_short = _strip_html((meta.get("LicenseShortName") or {}).get("value"), 60)
        if not is_commons_pd_license(lic_short):
            raise OpenverseLicenseError(
                f"Wikimedia file license '{lic_short or 'unknown'}' is not CC0 or Public Domain."
            )
        mime = str(ii.get("mime") or "").lower()
        if mime not in _ALLOWED_COMMONS_MIMES:
            raise OpenverseError(f"Unsupported Wikimedia audio MIME type: {mime}")
        audio_url = str(ii.get("url") or "").split("?", 1)[0]
        parsed = urlparse(audio_url)
        if parsed.scheme != "https" or (parsed.hostname or "").lower() != "upload.wikimedia.org":
            raise OpenverseError("Unexpected Wikimedia audio host")
        wikitext = ((page.get("revisions") or [{}])[0].get("slots") or {}).get("main", {}).get("*", "")
        lic_url = _strip_html((meta.get("LicenseUrl") or {}).get("value"), 300)
        if not lic_url:
            lic_url = (
                "https://creativecommons.org/publicdomain/zero/1.0/"
                if lic_short.lower().startswith("cc0")
                else "https://creativecommons.org/publicdomain/mark/1.0/"
            )
        elif lic_url.startswith("http://creativecommons.org/"):
            lic_url = "https://" + lic_url[len("http://"):]
        return {
            "file_title": str(page.get("title") or title),
            "title": str(page.get("title") or title).removeprefix("File:").rsplit(".", 1)[0].replace("_", " "),
            "creator": _strip_html((meta.get("Artist") or {}).get("value"), 140),
            "description": _strip_html((meta.get("ImageDescription") or {}).get("value"), 400),
            "credit": _strip_html((meta.get("Credit") or {}).get("value"), 300),
            "license_code": "cc0" if lic_short.lower().startswith("cc0") else "pdm",
            "license_short": lic_short,
            "license_url": lic_url,
            "mime_type": mime,
            "size_bytes": int(ii.get("size") or 0),
            "audio_url": audio_url,
            "audio_url_host": "upload.wikimedia.org",
            "source_landing_url": f"https://commons.wikimedia.org/wiki/{quote(str(page.get('title') or title).replace(' ', '_'), safe='/:()')}",
            "wikitext_snippet": str(wikitext)[:800],
            "source": "wikimedia",
        }


class ArchiveOrgClient:
    """Official Internet Archive metadata verifier for CC0 / Public Domain audio."""

    def __init__(self, session: requests.Session | None = None):
        self._session = session or requests.Session()

    def get_verified_audio_file(self, identifier: str, filename: str) -> dict:
        ident = str(identifier or "").strip()
        fname = str(filename or "").strip()
        if not _ARCHIVE_ID_RE.match(ident):
            raise OpenverseError("Invalid Archive.org identifier")
        if not fname or "/" in fname or ".." in fname or "\x00" in fname:
            raise OpenverseError("Invalid Archive.org filename")
        try:
            resp = self._session.get(f"{ARCHIVE_META_BASE}/{ident}", headers=_headers(), timeout=_TIMEOUT_S)
        except requests.exceptions.RequestException as exc:
            raise OpenverseError(f"Archive.org metadata lookup failed: {type(exc).__name__}") from exc
        if resp.status_code != 200:
            raise OpenverseError(f"Wikimedia Commons returned HTTP {resp.status_code}")
        try:
            data = resp.json()
        except ValueError as exc:
            raise OpenverseError("Archive.org metadata returned invalid JSON") from exc
        if not isinstance(data, dict):
            raise OpenverseError("Archive.org metadata returned unexpected payload")
        md = data.get("metadata") or {}
        lic_url = str(md.get("licenseurl") or "").strip()
        if not is_archive_pd_license_url(lic_url):
            raise OpenverseLicenseError(
                f"Archive.org item license '{lic_url or 'missing'}' is not CC0 or Public Domain."
            )
        match = next((f for f in (data.get("files") or []) if f.get("name") == fname), None)
        if not match:
            raise OpenverseError("Requested audio file not found inside Archive.org item")
        norm_lic_url = "https://" + lic_url[len("http://"):] if lic_url.startswith("http://") else lic_url
        creator = md.get("creator")
        if isinstance(creator, list):
            creator = ", ".join(str(c) for c in creator)
        duration_ms = None
        raw_len = match.get("length")
        if raw_len:
            try:
                if ":" in str(raw_len):
                    parts = [float(p) for p in str(raw_len).split(":")]
                    sec = 0.0
                    for p in parts:
                        sec = sec * 60 + p
                    duration_ms = int(round(sec * 1000))
                else:
                    duration_ms = int(round(float(raw_len) * 1000))
            except ValueError:
                duration_ms = None
        return {
            "identifier": ident,
            "filename": fname,
            "source_track_id": f"{ident}/{fname}",
            "title": str(md.get("title") or fname.rsplit(".", 1)[0]).strip()[:180],
            "creator": str(creator or "").strip()[:140],
            "license_code": "cc0" if "/zero/" in norm_lic_url.lower() else "pdm",
            "license_url": norm_lic_url[:300],
            "duration_ms": duration_ms,
            "size_bytes": int(match.get("size") or 0),
            "audio_url": f"https://archive.org/download/{quote(ident, safe='')}/{quote(fname, safe='')}",
            "audio_url_host": "archive.org",
            "source_landing_url": f"https://archive.org/details/{quote(ident, safe='')}",
            "source": "archive.org",
        }
