"""Private Backblaze B2 (S3-compatible) client for JDLX Vibe audio assets.

Uses pure-Python AWS Signature Version 4 (AWS4-HMAC-SHA256) over the existing
`requests` library — zero extra heavy SDK dependencies, GIL-free sockets,
explicit timeouts, and full control over presigned streaming query headers.

Security rules:
- Bucket stays private at all times.
- Credentials come only from VIBE_B2_KEY_ID / VIBE_B2_APPLICATION_KEY.
- Never logs, prints, or returns credentials or signed query secrets.
- Only short-lived read-only presigned GET URLs are issued to clients.
- Supports HTTP Range requests natively from Backblaze B2 (never proxied through Railway).
"""

from __future__ import annotations

import base64
import datetime
import hashlib
import hmac
import logging
import re
import xml.etree.ElementTree as ET
from urllib.parse import quote, urlencode, urlparse

import requests

from vibe.config import (
    ALLOWED_AUDIO_EXTENSIONS,
    ALLOWED_AUDIO_MIME_TYPES,
    VibeB2Config,
    VibeConfigError,
    get_vibe_b2_config,
)

logger = logging.getLogger("jdlx_vibe.b2")

_CONNECT_TIMEOUT_S = 10.0
_READ_TIMEOUT_S = 20.0
_UPLOAD_TIMEOUT_S = 60.0
_UPLOAD_MAX_ATTEMPTS = 2
_OBJECT_KEY_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9/_\-.]{0,254}$")
_SAFE_META_KEY_RE = re.compile(r"^[a-z0-9-]{1,40}$")
_EMPTY_SHA256 = hashlib.sha256(b"").hexdigest()


class VibeStorageError(RuntimeError):
    """Sanitized storage error safe to log without leaking secrets."""


def _sigv4_quote(value: str, safe: str = "-_.~") -> str:
    return quote(str(value), safe=safe)


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def _signing_key(secret_key: str, date_stamp: str, region: str, service: str = "s3") -> bytes:
    k_date = _hmac_sha256(("AWS4" + secret_key).encode("utf-8"), date_stamp)
    k_region = _hmac_sha256(k_date, region)
    k_service = _hmac_sha256(k_region, service)
    return _hmac_sha256(k_service, "aws4_request")


def validate_object_key(key: str) -> str:
    """Ensure B2 object keys are safe relative audio paths."""
    raw = str(key or "").strip()
    if not raw or raw.startswith("/") or ".." in raw or "//" in raw or "\\" in raw:
        raise ValueError("Invalid audio object key")
    if "?" in raw or "#" in raw or "\x00" in raw or not _OBJECT_KEY_RE.match(raw):
        raise ValueError("Invalid audio object key")
    ext = raw.rsplit(".", 1)[-1].lower() if "." in raw else ""
    if ext not in ALLOWED_AUDIO_EXTENSIONS:
        raise ValueError("Audio object key must use an allowed audio extension")
    return raw


def _canonical_query(params: dict[str, str]) -> str:
    pairs = [
        (_sigv4_quote(k), _sigv4_quote(v))
        for k, v in params.items()
    ]
    pairs.sort(key=lambda item: (item[0], item[1]))
    return "&".join(f"{k}={v}" for k, v in pairs)


def build_cors_xml(approved_origins: tuple[str, ...] | list[str]) -> bytes:
    """Build minimal read-only S3 CORS XML for approved application origins."""
    cleaned: list[str] = []
    for origin in approved_origins:
        val = str(origin or "").strip().rstrip("/")
        if not val or "*" in val:
            raise ValueError(f"Refusing invalid or wildcard CORS origin: {val!r}")
        parsed = urlparse(val)
        if parsed.scheme == "https" and parsed.hostname:
            pass
        elif parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1"):
            pass
        else:
            raise ValueError(f"Refusing non-approved CORS origin: {val!r}")
        if val not in cleaned:
            cleaned.append(val)

    if not cleaned:
        raise ValueError("At least one approved CORS origin is required")

    root = ET.Element("CORSConfiguration", xmlns="http://s3.amazonaws.com/doc/2006-03-01/")
    rule = ET.SubElement(root, "CORSRule")
    for origin in cleaned:
        ET.SubElement(rule, "AllowedOrigin").text = origin
    # Read-only browser access for online audio streaming and Range seeking.
    for method in ("GET", "HEAD"):
        ET.SubElement(rule, "AllowedMethod").text = method
    for header in ("Range", "If-None-Match", "If-Modified-Since"):
        ET.SubElement(rule, "AllowedHeader").text = header
    for header in ("Accept-Ranges", "Content-Length", "Content-Range", "Content-Type", "ETag"):
        ET.SubElement(rule, "ExposeHeader").text = header
    ET.SubElement(rule, "MaxAgeSeconds").text = "3600"
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


class BackblazeB2Client:
    """Minimal S3-compatible Backblaze B2 client for JDLX Vibe private audio."""

    def __init__(self, config: VibeB2Config | None = None, session: requests.Session | None = None):
        self.config = config or get_vibe_b2_config()
        self._session = session or requests.Session()
        parsed = urlparse(self.config.endpoint)
        self._host = parsed.netloc
        self._base_url = f"{parsed.scheme}://{parsed.netloc}"

    def _require_credentials(self) -> tuple[str, str]:
        if not self.config.is_configured:
            missing = ", ".join(self.config.missing_vars()) or "VIBE_B2_KEY_ID, VIBE_B2_APPLICATION_KEY"
            raise VibeConfigError(f"Backblaze B2 is not configured (missing: {missing}).")
        return self.config.key_id, self.config.application_key  # type: ignore[return-value]

    def _path_uri(self, object_key: str | None = None) -> str:
        bucket_seg = _sigv4_quote(self.config.bucket)
        if object_key is None:
            return f"/{bucket_seg}"
        safe_key = validate_object_key(object_key)
        encoded_key = "/".join(_sigv4_quote(seg) for seg in safe_key.split("/"))
        return f"/{bucket_seg}/{encoded_key}"

    def _sign_headers(
        self,
        method: str,
        canonical_uri: str,
        query_params: dict[str, str] | None,
        extra_headers: dict[str, str] | None,
        payload_hash: str,
        now: datetime.datetime | None = None,
    ) -> tuple[str, dict[str, str]]:
        key_id, app_key = self._require_credentials()
        ts = now or datetime.datetime.now(datetime.timezone.utc)
        amz_date = ts.strftime("%Y%m%dT%H%M%SZ")
        date_stamp = ts.strftime("%Y%m%d")

        headers: dict[str, str] = {
            "host": self._host,
            "x-amz-content-sha256": payload_hash,
            "x-amz-date": amz_date,
        }
        if extra_headers:
            for k, v in extra_headers.items():
                headers[k.lower().strip()] = str(v).strip()

        sorted_header_keys = sorted(headers.keys())
        canonical_headers = "".join(f"{k}:{headers[k]}\n" for k in sorted_header_keys)
        signed_headers = ";".join(sorted_header_keys)
        canonical_qs = _canonical_query(query_params or {})

        canonical_request = "\n".join(
            [
                method.upper(),
                canonical_uri,
                canonical_qs,
                canonical_headers,
                signed_headers,
                payload_hash,
            ]
        )
        credential_scope = f"{date_stamp}/{self.config.region}/s3/aws4_request"
        string_to_sign = "\n".join(
            [
                "AWS4-HMAC-SHA256",
                amz_date,
                credential_scope,
                hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
            ]
        )
        k_signing = _signing_key(app_key, date_stamp, self.config.region, "s3")
        signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

        req_headers = {k: v for k, v in headers.items() if k != "host"}
        req_headers["Authorization"] = (
            f"AWS4-HMAC-SHA256 Credential={key_id}/{credential_scope}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        )
        url = f"{self._base_url}{canonical_uri}"
        if canonical_qs:
            url = f"{url}?{canonical_qs}"
        return url, req_headers

    def generate_presigned_stream_url(
        self,
        object_key: str,
        *,
        expires_in: int | None = None,
        content_type: str | None = None,
        now: datetime.datetime | None = None,
    ) -> dict[str, object]:
        """Generate a short-lived read-only presigned GET URL for online streaming."""
        key_id, app_key = self._require_credentials()
        canonical_uri = self._path_uri(object_key)
        ttl = self.config.stream_url_ttl_s if expires_in is None else int(expires_in)
        ttl = max(60, min(300, ttl))

        ts = now or datetime.datetime.now(datetime.timezone.utc)
        amz_date = ts.strftime("%Y%m%dT%H%M%SZ")
        date_stamp = ts.strftime("%Y%m%d")
        credential_scope = f"{date_stamp}/{self.config.region}/s3/aws4_request"

        query_params = {
            "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
            "X-Amz-Credential": f"{key_id}/{credential_scope}",
            "X-Amz-Date": amz_date,
            "X-Amz-Expires": str(ttl),
            "X-Amz-SignedHeaders": "host",
            # Discourage saving or long-lived local caching on browsers/players.
            "response-cache-control": "private, no-store, max-age=0",
            "response-content-disposition": "inline",
        }
        if content_type:
            ct = str(content_type).split(";", 1)[0].strip().lower()
            if ct in ALLOWED_AUDIO_MIME_TYPES:
                query_params["response-content-type"] = ct

        canonical_qs = _canonical_query(query_params)
        canonical_request = "\n".join(
            [
                "GET",
                canonical_uri,
                canonical_qs,
                f"host:{self._host}\n",
                "host",
                "UNSIGNED-PAYLOAD",
            ]
        )
        string_to_sign = "\n".join(
            [
                "AWS4-HMAC-SHA256",
                amz_date,
                credential_scope,
                hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
            ]
        )
        k_signing = _signing_key(app_key, date_stamp, self.config.region, "s3")
        signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

        expires_at = (ts + datetime.timedelta(seconds=ttl)).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        return {
            "url": f"{self._base_url}{canonical_uri}?{canonical_qs}&X-Amz-Signature={signature}",
            "expires_in_seconds": ttl,
            "expires_at": expires_at,
        }

    def check_connectivity(self) -> dict:
        """Minimal ListObjectsV2 (max-keys=1) probe against the private B2 bucket."""
        if not self.config.is_configured:
            return {
                "configured": False,
                "reachable": False,
                "bucket": self.config.bucket,
                "region": self.config.region,
                "missing_vars": self.config.missing_vars(),
            }
        try:
            url, headers = self._sign_headers(
                "GET",
                self._path_uri(None),
                {"list-type": "2", "max-keys": "1"},
                None,
                _EMPTY_SHA256,
            )
            resp = self._session.get(
                url,
                headers=headers,
                timeout=(_CONNECT_TIMEOUT_S, _READ_TIMEOUT_S),
                allow_redirects=False,
            )
            if resp.status_code == 200:
                return {
                    "configured": True,
                    "reachable": True,
                    "bucket": self.config.bucket,
                    "region": self.config.region,
                    "bucket_private_required": True,
                }
            return {
                "configured": True,
                "reachable": False,
                "bucket": self.config.bucket,
                "region": self.config.region,
                "status_code": resp.status_code,
                "error": f"B2 responded with HTTP {resp.status_code}",
            }
        except requests.exceptions.RequestException as exc:
            logger.warning("B2 connectivity probe failed: %s", type(exc).__name__)
            return {
                "configured": True,
                "reachable": False,
                "bucket": self.config.bucket,
                "region": self.config.region,
                "error": type(exc).__name__,
            }

    def _execute_put_upload(
        self,
        safe_key: str,
        ct: str,
        size_bytes: int,
        sha256_hex: str,
        body_factory,
        metadata: dict[str, str] | None = None,
    ) -> dict:
        extra_headers: dict[str, str] = {
            "content-type": ct,
            "content-length": str(size_bytes),
            "cache-control": "private, no-store, max-age=0",
        }
        if metadata:
            for k, v in metadata.items():
                mk = str(k).strip().lower()
                if _SAFE_META_KEY_RE.match(mk):
                    extra_headers[f"x-amz-meta-{mk}"] = re.sub(r"[\r\n]", " ", str(v))[:180]

        url, headers = self._sign_headers(
            "PUT",
            self._path_uri(safe_key),
            None,
            extra_headers,
            sha256_hex,
        )
        resp = None
        last_exc: Exception | None = None
        for attempt in range(_UPLOAD_MAX_ATTEMPTS):
            req_headers = dict(headers)
            if attempt > 0:
                req_headers["Connection"] = "close"
            try:
                # Pass a single float timeout so urllib3 applies the full upload
                # window to socket sendall() writes, not just connect timeout.
                with body_factory() as body_ctx:
                    resp = self._session.put(
                        url,
                        headers=req_headers,
                        data=body_ctx,
                        timeout=_UPLOAD_TIMEOUT_S,
                        allow_redirects=False,
                    )
                break
            except (requests.exceptions.ConnectionError, requests.exceptions.Timeout) as exc:
                last_exc = exc
                logger.warning(
                    "B2 upload attempt %d/%d failed (%s)",
                    attempt + 1,
                    _UPLOAD_MAX_ATTEMPTS,
                    type(exc).__name__,
                )
                if attempt + 1 < _UPLOAD_MAX_ATTEMPTS:
                    import time as _time
                    _time.sleep(1.5 * (attempt + 1))
                    # Re-sign fresh timestamp on retry so clock skew never triggers 403.
                    url, headers = self._sign_headers(
                        "PUT",
                        self._path_uri(safe_key),
                        None,
                        extra_headers,
                        sha256_hex,
                    )
            except requests.exceptions.RequestException as exc:
                raise VibeStorageError(f"B2 upload failed: {type(exc).__name__}") from exc
        if resp is None:
            raise VibeStorageError(f"B2 upload failed: {type(last_exc).__name__ if last_exc else 'RequestException'}")
        if resp.status_code not in (200, 201):
            raise VibeStorageError(f"B2 upload rejected with HTTP {resp.status_code}")

        etag = (resp.headers.get("ETag") or "").strip('"')
        return {
            "object_key": safe_key,
            "size_bytes": size_bytes,
            "sha256": sha256_hex,
            "etag": etag,
            "content_type": ct,
        }

    def put_audio_file(
        self,
        object_key: str,
        file_path: str,
        size_bytes: int,
        sha256_hex: str,
        content_type: str,
        metadata: dict[str, str] | None = None,
    ) -> dict:
        """Stream a validated local audio file directly to private B2 without buffering in RAM."""
        safe_key = validate_object_key(object_key)
        ct = str(content_type or "").split(";", 1)[0].strip().lower()
        if ct not in ALLOWED_AUDIO_MIME_TYPES:
            raise VibeStorageError("Unsupported audio content type")
        if size_bytes <= 0:
            raise VibeStorageError("Audio payload is empty")
        if size_bytes > self.config.max_import_bytes:
            raise VibeStorageError("Audio payload exceeds configured size limit")
        return self._execute_put_upload(
            safe_key,
            ct,
            int(size_bytes),
            sha256_hex,
            lambda: open(file_path, "rb"),
            metadata=metadata,
        )

    def put_audio_object(
        self,
        object_key: str,
        data: bytes,
        content_type: str,
        metadata: dict[str, str] | None = None,
    ) -> dict:
        """Upload validated audio bytes to the private B2 bucket."""
        from contextlib import nullcontext

        safe_key = validate_object_key(object_key)
        ct = str(content_type or "").split(";", 1)[0].strip().lower()
        if ct not in ALLOWED_AUDIO_MIME_TYPES:
            raise VibeStorageError("Unsupported audio content type")
        if not data:
            raise VibeStorageError("Audio payload is empty")
        if len(data) > self.config.max_import_bytes:
            raise VibeStorageError("Audio payload exceeds configured size limit")

        sha256_hex = hashlib.sha256(data).hexdigest()
        return self._execute_put_upload(
            safe_key,
            ct,
            len(data),
            sha256_hex,
            lambda: nullcontext(data),
            metadata=metadata,
        )

    def head_object(self, object_key: str) -> dict | None:
        """Fetch object metadata from private B2 without downloading audio bytes."""
        url, headers = self._sign_headers("HEAD", self._path_uri(object_key), None, None, _EMPTY_SHA256)
        try:
            resp = self._session.head(
                url,
                headers=headers,
                timeout=(_CONNECT_TIMEOUT_S, _READ_TIMEOUT_S),
                allow_redirects=False,
            )
        except requests.exceptions.RequestException as exc:
            raise VibeStorageError(f"B2 HEAD failed: {type(exc).__name__}") from exc
        if resp.status_code == 404:
            return None
        if resp.status_code != 200:
            raise VibeStorageError(f"B2 HEAD failed with HTTP {resp.status_code}")
        return {
            "content_length": int(resp.headers.get("Content-Length") or 0),
            "content_type": resp.headers.get("Content-Type"),
            "etag": (resp.headers.get("ETag") or "").strip('"'),
            "accept_ranges": resp.headers.get("Accept-Ranges"),
        }

    def delete_object(self, object_key: str) -> bool:
        """Delete an object from private B2 (admin cleanup / rollback only)."""
        url, headers = self._sign_headers("DELETE", self._path_uri(object_key), None, None, _EMPTY_SHA256)
        try:
            resp = self._session.delete(
                url,
                headers=headers,
                timeout=(_CONNECT_TIMEOUT_S, _READ_TIMEOUT_S),
                allow_redirects=False,
            )
        except requests.exceptions.RequestException as exc:
            raise VibeStorageError(f"B2 DELETE failed: {type(exc).__name__}") from exc
        if resp.status_code not in (200, 204, 404):
            raise VibeStorageError(f"B2 DELETE failed with HTTP {resp.status_code}")
        return resp.status_code in (200, 204)

    def get_bucket_cors(self) -> dict:
        """Read current bucket CORS XML from B2."""
        url, headers = self._sign_headers("GET", self._path_uri(None), {"cors": ""}, None, _EMPTY_SHA256)
        try:
            resp = self._session.get(
                url,
                headers=headers,
                timeout=(_CONNECT_TIMEOUT_S, _READ_TIMEOUT_S),
                allow_redirects=False,
            )
        except requests.exceptions.RequestException as exc:
            raise VibeStorageError(f"B2 get CORS failed: {type(exc).__name__}") from exc
        if resp.status_code == 404:
            return {"configured": False, "status_code": 404, "xml": ""}
        if resp.status_code != 200:
            raise VibeStorageError(f"B2 get CORS failed with HTTP {resp.status_code}")
        return {"configured": True, "status_code": 200, "xml": resp.text}

    def put_bucket_cors(self, approved_origins: tuple[str, ...] | list[str] | None = None) -> dict:
        """Apply minimal read-only CORS rules for approved app origins."""
        xml_bytes = build_cors_xml(approved_origins or self.config.approved_origins)
        content_md5 = base64.b64encode(hashlib.md5(xml_bytes).digest()).decode("ascii")
        payload_hash = hashlib.sha256(xml_bytes).hexdigest()
        url, headers = self._sign_headers(
            "PUT",
            self._path_uri(None),
            {"cors": ""},
            {"content-type": "application/xml", "content-md5": content_md5},
            payload_hash,
        )
        try:
            resp = self._session.put(
                url,
                headers=headers,
                data=xml_bytes,
                timeout=(_CONNECT_TIMEOUT_S, _READ_TIMEOUT_S),
                allow_redirects=False,
            )
        except requests.exceptions.RequestException as exc:
            raise VibeStorageError(f"B2 put CORS failed: {type(exc).__name__}") from exc
        if resp.status_code not in (200, 204):
            raise VibeStorageError(f"B2 put CORS failed with HTTP {resp.status_code}")
        return {
            "ok": True,
            "origins": list(approved_origins or self.config.approved_origins),
        }


def build_presigned_url_summary_safe(url: str) -> str:
    """Return scheme://host/path without query signature tokens for safe logging."""
    parsed = urlparse(url)
    return f"{parsed.scheme}://{parsed.netloc}{parsed.path}"


def encode_debug_query_preview(params: dict[str, str]) -> str:
    """Unused-free helper kept internal if needed by diagnostics."""
    return urlencode({k: ("<redacted>" if "signature" in k.lower() or "credential" in k.lower() else v) for k, v in params.items()})
