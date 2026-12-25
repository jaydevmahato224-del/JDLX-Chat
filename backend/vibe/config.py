"""Environment configuration and isolation guards for JDLX Vibe.

All secrets are read strictly from server-side environment variables.
Never logs, prints, or returns secret values.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from urllib.parse import urlparse

DEFAULT_B2_BUCKET = "jdlx-vibe-audio"
DEFAULT_B2_REGION = "eu-central-003"
DEFAULT_B2_ENDPOINT = "https://s3.eu-central-003.backblazeb2.com"

# Approved application origins for private B2 read-only streaming CORS.
# Exact matches only — never wildcards. Backblaze B2 only accepts http/https
# origins (Capacitor Android uses https://localhost per capacitor.config.json).
DEFAULT_APPROVED_STREAM_ORIGINS = (
    "https://chat.jdlxmobile.in",
    "https://www.chat.jdlxmobile.in",
    "https://jdlx-chat.vercel.app",
    "https://localhost",
)

DEFAULT_STREAM_URL_TTL_S = 180
MIN_STREAM_URL_TTL_S = 60
MAX_STREAM_URL_TTL_S = 300

DEFAULT_MAX_IMPORT_BYTES = 50 * 1024 * 1024  # 50 MiB cap per audio file
# Conservative daily safeguard below Backblaze B2 free-tier 1 GB/day egress.
DEFAULT_DAILY_EGRESS_CAP_BYTES = 900 * 1024 * 1024

DEFAULT_OPENVERSE_API_BASE = "https://api.openverse.org/v1"
DEFAULT_OPENVERSE_USER_AGENT = "JDLX-Vibe/1.0 (https://chat.jdlxmobile.in; contact: jdlxofficial@gmail.com)"
DEFAULT_OPENVERSE_CACHE_TTL_S = 24 * 3600
# Live anonymous header reports 10/day for search; leave headroom.
DEFAULT_OPENVERSE_ANON_DAILY_SEARCH_CAP = 8

# YouTube Data API v3 backend-only defaults (1 unit per videos.list call out of 10k free/day).
DEFAULT_YOUTUBE_CACHE_TTL_S = 3600
DEFAULT_YOUTUBE_DAILY_LOOKUP_CAP = 100
DEFAULT_YOUTUBE_CONNECT_TIMEOUT_S = 4.0
DEFAULT_YOUTUBE_READ_TIMEOUT_S = 8.0

ALLOWED_AUDIO_MIME_TYPES = {
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/ogg": "ogg",
    "audio/opus": "ogg",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/aac": "aac",
    "audio/flac": "flac",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/webm": "webm",
}
ALLOWED_AUDIO_EXTENSIONS = frozenset({"mp3", "ogg", "m4a", "aac", "flac", "wav", "webm"})
EXT_TO_CANONICAL_MIME = {
    "mp3": "audio/mpeg",
    "ogg": "audio/ogg",
    "m4a": "audio/mp4",
    "aac": "audio/aac",
    "flac": "audio/flac",
    "wav": "audio/wav",
    "webm": "audio/webm",
}


class VibeConfigError(RuntimeError):
    """Raised when JDLX Vibe configuration is missing or violates isolation."""


def clean_env(name: str) -> str | None:
    raw = os.environ.get(name)
    if not raw:
        return None
    val = raw.strip().strip('"').strip("'")
    if not val:
        return None
    if val.lower().startswith("bearer "):
        val = val[7:].strip()
    return val or None


def _clean_int_env(name: str, default: int, minimum: int, maximum: int) -> int:
    raw = clean_env(name)
    if raw is None:
        return default
    try:
        parsed = int(raw)
    except ValueError:
        return default
    return max(minimum, min(maximum, parsed))


def normalize_turso_http_url(url: str | None) -> str:
    """Convert libsql:// or ws(s):// URLs to normalized HTTPS/HTTP base URL."""
    raw = (url or "").strip().rstrip("/")
    if raw.startswith("libsql://"):
        raw = "https://" + raw[len("libsql://"):]
    elif raw.startswith("wss://"):
        raw = "https://" + raw[len("wss://"):]
    elif raw.startswith("ws://"):
        raw = "http://" + raw[len("ws://"):]
    elif raw and "://" not in raw:
        raw = "https://" + raw
    return raw


def _url_identity(url: str | None) -> tuple[str, str]:
    normalized = normalize_turso_http_url(url)
    if not normalized:
        return ("", "")
    parsed = urlparse(normalized)
    host = (parsed.hostname or "").lower()
    path = (parsed.path or "").rstrip("/")
    return (host, path)


def _is_valid_approved_origin(origin: str) -> bool:
    if not origin or "*" in origin:
        return False
    parsed = urlparse(origin)
    if parsed.scheme not in ("https", "http"):
        return False
    host = (parsed.hostname or "").lower()
    if not host or parsed.path not in ("", "/") or parsed.query or parsed.fragment:
        return False
    if parsed.scheme == "http" and host not in ("localhost", "127.0.0.1"):
        return False
    return True


def is_allowed_b2_endpoint(endpoint: str) -> bool:
    parsed = urlparse(endpoint)
    if parsed.scheme != "https":
        return False
    host = (parsed.hostname or "").lower()
    if not host or parsed.path not in ("", "/") or parsed.query or parsed.fragment:
        return False
    # Only Backblaze B2 S3-compatible hosts are accepted.
    return host.endswith(".backblazeb2.com") and host.startswith("s3.")


@dataclass(frozen=True)
class VibeDBConfig:
    turso_url: str | None
    turso_token: str | None
    sqlite_path: str | None
    force_local_db: bool

    @property
    def uses_turso(self) -> bool:
        return bool(self.turso_url and self.turso_token and not self.force_local_db)

    @property
    def is_configured(self) -> bool:
        return self.uses_turso or bool(self.sqlite_path and self.force_local_db)

    def missing_vars(self) -> list[str]:
        if self.force_local_db and self.sqlite_path:
            return []
        missing = []
        if not self.turso_url:
            missing.append("VIBE_TURSO_DATABASE_URL")
        if not self.turso_token:
            missing.append("VIBE_TURSO_AUTH_TOKEN")
        return missing


@dataclass(frozen=True)
class VibeB2Config:
    bucket: str
    region: str
    endpoint: str
    key_id: str | None
    application_key: str | None
    stream_url_ttl_s: int
    max_import_bytes: int
    daily_egress_cap_bytes: int
    approved_origins: tuple[str, ...]

    @property
    def is_configured(self) -> bool:
        return bool(self.bucket and self.region and self.endpoint and self.key_id and self.application_key)

    def missing_vars(self) -> list[str]:
        missing = []
        if not self.key_id:
            missing.append("VIBE_B2_KEY_ID")
        if not self.application_key:
            missing.append("VIBE_B2_APPLICATION_KEY")
        return missing


@dataclass(frozen=True)
class VibeOpenverseConfig:
    api_base: str
    user_agent: str
    access_token: str | None
    cache_ttl_s: int
    anon_daily_search_cap: int
    extra_allowed_audio_hosts: tuple[str, ...]


@dataclass(frozen=True)
class VibeYouTubeDataConfig:
    api_key: str | None
    cache_ttl_s: int
    daily_lookup_cap: int
    connect_timeout_s: float
    read_timeout_s: float

    @property
    def is_configured(self) -> bool:
        return bool(self.api_key)

    def missing_vars(self) -> list[str]:
        return [] if self.api_key else ["YOUTUBE_API_KEY"]


def get_vibe_db_config() -> VibeDBConfig:
    turso_url = clean_env("VIBE_TURSO_DATABASE_URL")
    turso_token = clean_env("VIBE_TURSO_AUTH_TOKEN")
    force_local = (clean_env("VIBE_FORCE_LOCAL_DB") or "").lower() in ("1", "true", "yes")
    sqlite_path = clean_env("VIBE_SQLITE_PATH")

    # Never allow local SQLite fallback when running on Render/production unless
    # explicitly opted in during non-prod testing.
    if force_local and not sqlite_path:
        base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        sqlite_path = os.path.join(base_dir, "vibe_local.db")

    # Hard isolation: Vibe must NEVER point at the existing JDLX Chat database.
    chat_turso = clean_env("TURSO_DATABASE_URL") or clean_env("LIBSQL_URL")
    if turso_url and chat_turso and _url_identity(turso_url) == _url_identity(chat_turso):
        raise VibeConfigError(
            "VIBE_TURSO_DATABASE_URL must point to a separate Turso database, not the chat database."
        )

    if sqlite_path:
        base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        chat_db_path = clean_env("DATABASE_PATH") or os.path.join(base_dir, "jdlx.db")
        if os.path.realpath(sqlite_path) == os.path.realpath(chat_db_path):
            raise VibeConfigError(
                "VIBE_SQLITE_PATH must be separate from the chat SQLite database."
            )

    return VibeDBConfig(
        turso_url=turso_url,
        turso_token=turso_token,
        sqlite_path=sqlite_path,
        force_local_db=force_local,
    )


def get_vibe_b2_config() -> VibeB2Config:
    bucket = clean_env("VIBE_B2_BUCKET") or DEFAULT_B2_BUCKET
    region = clean_env("VIBE_B2_REGION") or DEFAULT_B2_REGION
    endpoint = (clean_env("VIBE_B2_ENDPOINT") or DEFAULT_B2_ENDPOINT).rstrip("/")
    if not is_allowed_b2_endpoint(endpoint):
        raise VibeConfigError(
            "VIBE_B2_ENDPOINT must be a valid HTTPS Backblaze B2 S3 endpoint (https://s3.<region>.backblazeb2.com)."
        )

    extra_raw = clean_env("VIBE_B2_CORS_EXTRA_ORIGINS") or ""
    origins: list[str] = list(DEFAULT_APPROVED_STREAM_ORIGINS)
    for item in extra_raw.split(","):
        origin = item.strip().rstrip("/")
        if origin and _is_valid_approved_origin(origin) and origin not in origins:
            origins.append(origin)

    return VibeB2Config(
        bucket=bucket,
        region=region,
        endpoint=endpoint,
        key_id=clean_env("VIBE_B2_KEY_ID"),
        application_key=clean_env("VIBE_B2_APPLICATION_KEY"),
        stream_url_ttl_s=_clean_int_env(
            "VIBE_STREAM_URL_TTL_S",
            DEFAULT_STREAM_URL_TTL_S,
            MIN_STREAM_URL_TTL_S,
            MAX_STREAM_URL_TTL_S,
        ),
        max_import_bytes=_clean_int_env(
            "VIBE_MAX_IMPORT_BYTES",
            DEFAULT_MAX_IMPORT_BYTES,
            1024 * 1024,
            50 * 1024 * 1024,
        ),
        daily_egress_cap_bytes=_clean_int_env(
            "VIBE_DAILY_EGRESS_CAP_BYTES",
            DEFAULT_DAILY_EGRESS_CAP_BYTES,
            10 * 1024 * 1024,
            10 * 1024 * 1024 * 1024,
        ),
        approved_origins=tuple(origins),
    )


def get_vibe_openverse_config() -> VibeOpenverseConfig:
    api_base = (clean_env("VIBE_OPENVERSE_API_BASE") or DEFAULT_OPENVERSE_API_BASE).rstrip("/")
    parsed = urlparse(api_base)
    if parsed.scheme != "https" or not parsed.hostname:
        raise VibeConfigError("VIBE_OPENVERSE_API_BASE must be a valid HTTPS URL.")
    extra_hosts_raw = clean_env("VIBE_ALLOWED_AUDIO_HOSTS") or ""
    extra_hosts = tuple(
        h.strip().lower()
        for h in extra_hosts_raw.split(",")
        if h.strip() and "*" not in h and "/" not in h
    )
    return VibeOpenverseConfig(
        api_base=api_base,
        user_agent=clean_env("VIBE_OPENVERSE_USER_AGENT") or DEFAULT_OPENVERSE_USER_AGENT,
        access_token=clean_env("VIBE_OPENVERSE_ACCESS_TOKEN"),
        cache_ttl_s=_clean_int_env("VIBE_OPENVERSE_CACHE_TTL_S", DEFAULT_OPENVERSE_CACHE_TTL_S, 60, 7 * 86400),
        anon_daily_search_cap=_clean_int_env(
            "VIBE_OPENVERSE_ANON_DAILY_SEARCH_CAP",
            DEFAULT_OPENVERSE_ANON_DAILY_SEARCH_CAP,
            1,
            10,
        ),
        extra_allowed_audio_hosts=extra_hosts,
    )


def get_vibe_youtube_data_config() -> VibeYouTubeDataConfig:
    """Read backend-only YouTube Data API v3 config; never exposes the key."""
    return VibeYouTubeDataConfig(
        api_key=clean_env("YOUTUBE_API_KEY"),
        cache_ttl_s=_clean_int_env("VIBE_YOUTUBE_CACHE_TTL_S", DEFAULT_YOUTUBE_CACHE_TTL_S, 60, 86400),
        daily_lookup_cap=_clean_int_env(
            "VIBE_YOUTUBE_DAILY_LOOKUP_CAP",
            DEFAULT_YOUTUBE_DAILY_LOOKUP_CAP,
            1,
            2000,
        ),
        connect_timeout_s=DEFAULT_YOUTUBE_CONNECT_TIMEOUT_S,
        read_timeout_s=DEFAULT_YOUTUBE_READ_TIMEOUT_S,
    )


def missing_vibe_env_summary() -> dict[str, list[str]]:
    """Return missing server env var names without exposing any secret values."""
    missing: dict[str, list[str]] = {"database": [], "backblaze_b2": []}
    try:
        missing["database"] = get_vibe_db_config().missing_vars()
    except VibeConfigError:
        missing["database"] = ["VIBE_TURSO_DATABASE_URL (must be separate from chat DB)"]
    try:
        missing["backblaze_b2"] = get_vibe_b2_config().missing_vars()
    except VibeConfigError:
        missing["backblaze_b2"] = ["VIBE_B2_ENDPOINT (invalid B2 HTTPS endpoint)"]
    return missing
