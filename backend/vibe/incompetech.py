"""Incompetech (Kevin MacLeod) CC BY 4.0 catalog verifier for JDLX Vibe.

Kevin MacLeod's official FAQ explicitly permits commercial use and online
streaming provided exact CC BY 4.0 attribution is displayed to listeners:
    "<Title>" Kevin MacLeod (incompetech.com)
    Licensed under Creative Commons: By Attribution 4.0 License
    https://creativecommons.org/licenses/by/4.0/

Both composition and sound recording are original works by Kevin MacLeod.
Imported tracks still enter strictly as `pending_review` / `unverified` and
require explicit admin verification and approval before publishing.
"""

from __future__ import annotations

from urllib.parse import quote

import requests

from vibe.config import get_vibe_openverse_config
from vibe.openverse import OpenverseError

PIECES_JSON_URL = "https://incompetech.com/music/royalty-free/pieces.json"
MP3_BASE_URL = "https://incompetech.com/music/royalty-free/mp3-royaltyfree"
CC_BY_40_URL = "https://creativecommons.org/licenses/by/4.0/"
_TIMEOUT_S = (5.0, 15.0)


def _parse_length_ms(length_str: str | None) -> int | None:
    raw = str(length_str or "").strip()
    if not raw or ":" not in raw:
        return None
    try:
        parts = [int(p) for p in raw.split(":")]
        seconds = 0
        for p in parts:
            seconds = seconds * 60 + p
        return seconds * 1000 if seconds >= 0 else None
    except ValueError:
        return None


def build_incompetech_attribution(title: str) -> str:
    clean = str(title or "").strip()[:140]
    return (
        f'"{clean}" Kevin MacLeod (incompetech.com) — '
        f"Licensed under Creative Commons: By Attribution 4.0 License ({CC_BY_40_URL})"
    )


class IncompetechClient:
    """Official Incompetech catalog lookup verifying filename and attribution."""

    def __init__(self, session: requests.Session | None = None):
        self._session = session or requests.Session()

    def _headers(self) -> dict[str, str]:
        return {"User-Agent": get_vibe_openverse_config().user_agent, "Accept": "application/json"}

    def get_track_by_filename(self, filename: str) -> dict:
        fname = str(filename or "").strip()
        if not fname or "/" in fname or "\\" in fname or ".." in fname or not fname.lower().endswith(".mp3"):
            raise OpenverseError("filename must be a valid .mp3 entry from Incompetech pieces.json")
        try:
            resp = self._session.get(PIECES_JSON_URL, headers=self._headers(), timeout=_TIMEOUT_S)
        except requests.exceptions.RequestException as exc:
            raise OpenverseError(f"Incompetech catalog lookup failed: {type(exc).__name__}") from exc
        if resp.status_code != 200:
            raise OpenverseError(f"Incompetech catalog returned HTTP {resp.status_code}")
        try:
            pieces = resp.json()
        except ValueError as exc:
            raise OpenverseError("Incompetech catalog returned invalid JSON") from exc
        if not isinstance(pieces, list):
            raise OpenverseError("Incompetech catalog returned unexpected payload")
        match = next((p for p in pieces if str(p.get("filename") or "").strip() == fname), None)
        if not match:
            raise OpenverseError("Requested MP3 filename was not found in Incompetech catalog")

        title = str(match.get("title") or fname[:-4]).strip()[:180]
        return {
            "source_track_id": fname,
            "filename": fname,
            "title": title,
            "creator": "Kevin MacLeod",
            "license_code": "cc-by",
            "license_version": "4.0",
            "license_url": CC_BY_40_URL,
            "duration_ms": _parse_length_ms(match.get("length")),
            "feel": str(match.get("feel") or "")[:120],
            "instruments": str(match.get("instruments") or "")[:180],
            "audio_url": f"{MP3_BASE_URL}/{quote(fname)}",
            "audio_url_host": "incompetech.com",
            "source_landing_url": "https://incompetech.com/music/royalty-free/music.html",
            "attribution": build_incompetech_attribution(title),
            "source": "incompetech",
        }
