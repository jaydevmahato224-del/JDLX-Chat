"""Isolated database connection layer for JDLX Vibe (separate Turso DB).

Uses a lightweight pure-Python Turso Hrana v2 HTTP client (matching the
GIL-free approach in the main backend) and strictly refuses to connect to the
existing JDLX Chat database.
"""

from __future__ import annotations

import base64
import datetime
import logging
import math
import sqlite3
import threading
import time
from urllib.parse import urlparse

import requests
from requests.adapters import HTTPAdapter

from vibe.config import VibeConfigError, get_vibe_db_config, normalize_turso_http_url

logger = logging.getLogger("jdlx_vibe.db")

_CONNECT_TIMEOUT_S = 5.0
_READ_TIMEOUT_S = 12.0
_CLOSE_TIMEOUT_S = (3.0, 4.0)
_VIBE_MAX_ACTIVE_CONNS = 8
_VIBE_SEM_TIMEOUT_S = 8.0
_VIBE_POOL_MAX_IDLE = 6
_VIBE_POOL_IDLE_TTL_S = 25.0
_MAX_VIBE_CLOSE_THREADS = 8

_THREAD_LOCAL = threading.local()
_VIBE_CLOSE_SESSION = None
_VIBE_CLOSE_SESSION_LOCK = threading.Lock()
_VIBE_ACTIVE_SEM = threading.BoundedSemaphore(_VIBE_MAX_ACTIVE_CONNS)
_VIBE_POOL_LOCK = threading.Lock()
_VIBE_POOL: dict[tuple[str, str], list[tuple[float, VibeTursoConnection]]] = {}
_VIBE_CLOSE_THREADS = 0
_VIBE_CLOSE_LOCK = threading.Lock()


class VibeDatabaseUnavailable(RuntimeError):
    """Raised when the isolated Vibe database cannot be reached."""


def _http_session() -> requests.Session:
    session = getattr(_THREAD_LOCAL, "session", None)
    if session is None:
        session = requests.Session()
        adapter = HTTPAdapter(pool_connections=2, pool_maxsize=4)
        session.mount("https://", adapter)
        session.mount("http://", adapter)
        _THREAD_LOCAL.session = session
    return session


def _close_http_session() -> requests.Session:
    """Shared keep-alive session for async Vibe Hrana stream closes."""
    global _VIBE_CLOSE_SESSION
    session = _VIBE_CLOSE_SESSION
    if session is not None:
        return session
    with _VIBE_CLOSE_SESSION_LOCK:
        if _VIBE_CLOSE_SESSION is None:
            session = requests.Session()
            adapter = HTTPAdapter(pool_connections=2, pool_maxsize=4)
            session.mount("https://", adapter)
            session.mount("http://", adapter)
            _VIBE_CLOSE_SESSION = session
        return _VIBE_CLOSE_SESSION


def _destroy_vibe_stream_async(base_url: str, auth_token: str, baton: str) -> None:
    """Close a discarded Hrana stream off the request thread (bounded daemon slots)."""
    global _VIBE_CLOSE_THREADS
    with _VIBE_CLOSE_LOCK:
        if _VIBE_CLOSE_THREADS >= _MAX_VIBE_CLOSE_THREADS:
            return
        _VIBE_CLOSE_THREADS += 1

    def _run():
        global _VIBE_CLOSE_THREADS
        try:
            _close_http_session().post(
                f"{base_url}/v2/pipeline",
                json={"baton": baton, "requests": [{"type": "close"}]},
                headers={
                    "Authorization": f"Bearer {auth_token}",
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                },
                timeout=_CLOSE_TIMEOUT_S,
            )
        except Exception:
            pass
        finally:
            with _VIBE_CLOSE_LOCK:
                _VIBE_CLOSE_THREADS = max(0, _VIBE_CLOSE_THREADS - 1)

    try:
        threading.Thread(target=_run, name="jdlx-vibe-close", daemon=True).start()
    except Exception:
        with _VIBE_CLOSE_LOCK:
            _VIBE_CLOSE_THREADS = max(0, _VIBE_CLOSE_THREADS - 1)


def _encode_arg(val):
    if val is None:
        return {"type": "null"}
    if isinstance(val, bool):
        return {"type": "integer", "value": "1" if val else "0"}
    if isinstance(val, int):
        return {"type": "integer", "value": str(val)}
    if isinstance(val, float):
        if math.isnan(val) or math.isinf(val):
            return {"type": "null"}
        return {"type": "float", "value": val}
    if isinstance(val, (bytes, bytearray, memoryview)):
        return {"type": "blob", "base64": base64.b64encode(bytes(val)).decode("ascii")}
    if isinstance(val, (datetime.datetime, datetime.date)):
        return {"type": "text", "value": val.isoformat(" ")}
    return {"type": "text", "value": str(val)}


def _decode_cell(cell):
    if not cell or not isinstance(cell, dict):
        return None
    vtype = cell.get("type")
    if vtype in (None, "null"):
        return None
    if vtype == "integer":
        return int(cell["value"])
    if vtype == "float":
        return float(cell["value"])
    if vtype == "text":
        return cell.get("value", "")
    if vtype == "blob":
        return base64.b64decode(cell.get("base64", ""))
    return cell.get("value")


class VibeRow:
    """Dict/index accessible row compatible with sqlite3.Row."""

    def __init__(self, columns: list[str], values: tuple):
        self._keys = columns
        self._values = values
        self._index = {k: i for i, k in enumerate(columns)}

    def keys(self):
        return self._keys

    def __getitem__(self, key):
        if isinstance(key, int):
            return self._values[key]
        return self._values[self._index[key]]

    def __iter__(self):
        return iter(self._values)

    def __len__(self):
        return len(self._values)

    def as_dict(self) -> dict:
        return dict(zip(self._keys, self._values))


class VibeTursoCursor:
    def __init__(self, conn: VibeTursoConnection):
        self._conn = conn
        self._rows: list[VibeRow] = []
        self._idx = 0
        self.rowcount = -1
        self.lastrowid = None

    def fetchone(self):
        if self._idx < len(self._rows):
            row = self._rows[self._idx]
            self._idx += 1
            return row
        return None

    def fetchall(self):
        rows = self._rows[self._idx:]
        self._idx = len(self._rows)
        return list(rows)


class VibeTursoConnection:
    """Minimal DB-API-like wrapper around Turso Hrana v2 HTTP /v2/pipeline."""

    def __init__(self, url: str, auth_token: str, timeout: tuple[float, float] | None = None):
        self._initial_base_url = normalize_turso_http_url(url)
        self._base_url = self._initial_base_url
        self._auth_token = auth_token
        self._timeout = timeout or (_CONNECT_TIMEOUT_S, _READ_TIMEOUT_S)
        self._baton: str | None = None
        self._closed = False
        self._fk_applied = False
        self._healthy = True
        self._in_tx = False
        self._holds_permit = False
        self._pool_key: tuple[str, str] | None = None

    def _post_pipeline(self, requests_list: list[dict]) -> list[dict]:
        endpoint = f"{self._base_url}/v2/pipeline"
        headers = {
            "Authorization": f"Bearer {self._auth_token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        payload = {"baton": self._baton, "requests": requests_list}
        try:
            resp = _http_session().post(
                endpoint,
                json=payload,
                headers=headers,
                timeout=self._timeout,
            )
        except requests.exceptions.RequestException as exc:
            self._healthy = False
            raise VibeDatabaseUnavailable(f"Vibe Turso request failed: {type(exc).__name__}") from exc

        if resp.status_code in (401, 403):
            self._healthy = False
            raise VibeDatabaseUnavailable(
                f"Vibe Turso authentication failed (HTTP {resp.status_code}). Check VIBE_TURSO_AUTH_TOKEN."
            )
        if resp.status_code == 404:
            self._baton = None
            self._base_url = self._initial_base_url
            self._fk_applied = False
            self._in_tx = False
            raise VibeDatabaseUnavailable("Vibe Turso stream expired (HTTP 404)")
        if resp.status_code >= 400:
            self._healthy = False
            raise VibeDatabaseUnavailable(f"Vibe Turso HTTP {resp.status_code}")

        try:
            data = resp.json()
        except ValueError as exc:
            self._healthy = False
            raise VibeDatabaseUnavailable("Vibe Turso returned invalid JSON") from exc

        next_base = data.get("base_url")
        if next_base:
            candidate = normalize_turso_http_url(next_base)
            init_p = urlparse(self._initial_base_url)
            next_p = urlparse(candidate)
            if init_p.scheme == "https" and next_p.scheme != "https":
                raise VibeDatabaseUnavailable("Vibe Turso refused non-HTTPS base_url redirect")
            init_host = (init_p.hostname or "").lower()
            next_host = (next_p.hostname or "").lower()
            init_suffix = ".".join(init_host.split(".")[-2:]) if init_host.count(".") >= 1 else init_host
            if not next_host or (
                next_host != init_host
                and not (init_suffix and (next_host == init_suffix or next_host.endswith("." + init_suffix)))
            ):
                raise VibeDatabaseUnavailable("Vibe Turso refused unexpected base_url redirect host")
            self._base_url = candidate

        self._baton = data.get("baton")
        if self._baton is None:
            self._base_url = self._initial_base_url
            self._fk_applied = False
        return data.get("results") or []

    def execute(self, sql: str, parameters=()) -> VibeTursoCursor:
        if self._closed:
            raise sqlite3.ProgrammingError("Vibe database connection is closed")
        args = [_encode_arg(p) for p in (parameters or ())]
        for attempt in (0, 1):
            had_baton = self._baton is not None
            requests_list = []
            added_fk = not self._fk_applied
            if added_fk:
                requests_list.append({"type": "execute", "stmt": {"sql": "PRAGMA foreign_keys = ON"}})
            requests_list.append({"type": "execute", "stmt": {"sql": sql, "args": args}})
            try:
                results = self._post_pipeline(requests_list)
                if added_fk and results and results[0].get("type") != "error":
                    self._fk_applied = True
                break
            except VibeDatabaseUnavailable as exc:
                # Turso drops idle Hrana streams with HTTP 404. Replay once on a fresh stream.
                if attempt == 0 and had_baton and "HTTP 404" in str(exc):
                    continue
                raise
        item = results[-1] if results else {}
        if item.get("type") == "error":
            err = item.get("error") or {}
            msg = str(err.get("message") or "Hrana SQL error")
            if "constraint" in msg.lower():
                raise sqlite3.IntegrityError(msg)
            raise sqlite3.OperationalError(msg)
        exec_res = (item.get("response") or {}).get("result") or {}
        cols = [str(c.get("name", "")) for c in (exec_res.get("cols") or [])]
        raw_rows = exec_res.get("rows") or []
        cursor = VibeTursoCursor(self)
        cursor._rows = [
            VibeRow(cols, tuple(_decode_cell(cell) for cell in row)) for row in raw_rows
        ]
        affected = exec_res.get("affected_row_count")
        cursor.rowcount = -1 if cols else (int(affected) if affected is not None else -1)
        rowid = exec_res.get("last_insert_rowid")
        if rowid is not None:
            cursor.lastrowid = int(rowid)
        return cursor

    def execute_transaction(self, statements: list[tuple[str, tuple]]) -> None:
        """Execute multiple write statements atomically using explicit BEGIN/COMMIT/ROLLBACK."""
        if self._closed:
            raise sqlite3.ProgrammingError("Vibe database connection is closed")
        if not statements:
            return
        for attempt in (0, 1):
            had_baton = self._baton is not None
            reqs: list[dict] = []
            added_fk = not self._fk_applied
            if added_fk:
                reqs.append({"type": "execute", "stmt": {"sql": "PRAGMA foreign_keys = ON"}})
            reqs.append({"type": "execute", "stmt": {"sql": "BEGIN"}})
            for sql, params in statements:
                args = [_encode_arg(p) for p in (params or ())]
                reqs.append({"type": "execute", "stmt": {"sql": sql, "args": args}})
            self._in_tx = True
            try:
                results = self._post_pipeline(reqs)
                if added_fk and results and results[0].get("type") != "error":
                    self._fk_applied = True
                break
            except VibeDatabaseUnavailable as exc:
                self._in_tx = False
                if attempt == 0 and had_baton and "HTTP 404" in str(exc):
                    continue
                raise
        try:
            for item in results:
                if item.get("type") == "error":
                    err = item.get("error") or {}
                    msg = str(err.get("message") or "Hrana transaction error")
                    try:
                        self._post_pipeline([{"type": "execute", "stmt": {"sql": "ROLLBACK"}}])
                    except Exception:
                        self._healthy = False
                    finally:
                        self._in_tx = False
                    if "constraint" in msg.lower():
                        raise sqlite3.IntegrityError(msg)
                    raise sqlite3.OperationalError(msg)
            commit_results = self._post_pipeline([{"type": "execute", "stmt": {"sql": "COMMIT"}}])
            if commit_results and commit_results[0].get("type") == "error":
                err = commit_results[0].get("error") or {}
                msg = str(err.get("message") or "Hrana commit error")
                self._healthy = False
                raise sqlite3.OperationalError(msg)
            self._in_tx = False
        except Exception:
            if self._in_tx:
                try:
                    self._post_pipeline([{"type": "execute", "stmt": {"sql": "ROLLBACK"}}])
                except Exception:
                    self._healthy = False
                self._in_tx = False
            raise

    def commit(self) -> None:
        # Hrana executes standalone statements with autocommit unless BEGIN is sent.
        return None

    def rollback(self) -> None:
        return None

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        holds_permit = self._holds_permit
        self._holds_permit = False
        pool_key = self._pool_key
        baton = self._baton
        base_url = self._base_url
        auth_token = self._auth_token

        try:
            if pool_key is not None and self._healthy and not self._in_tx and baton:
                evicted = None
                with _VIBE_POOL_LOCK:
                    bucket = _VIBE_POOL.setdefault(pool_key, [])
                    if len(bucket) < _VIBE_POOL_MAX_IDLE:
                        bucket.append((time.monotonic(), self))
                        return
                    evicted = bucket.pop(0)[1]
                    bucket.append((time.monotonic(), self))
                if evicted is not None and evicted._baton:
                    _destroy_vibe_stream_async(evicted._base_url, evicted._auth_token, evicted._baton)
                    evicted._baton = None
                return

            if baton:
                self._baton = None
                _destroy_vibe_stream_async(base_url, auth_token, baton)
        finally:
            if holds_permit:
                _VIBE_ACTIVE_SEM.release()


def execute_atomic(conn, statements: list[tuple[str, tuple]]) -> None:
    """Run ``statements`` atomically on either ``VibeTursoConnection`` or ``sqlite3.Connection``."""
    if not statements:
        return
    if hasattr(conn, "execute_transaction"):
        conn.execute_transaction(statements)
        return
    try:
        for sql, params in statements:
            conn.execute(sql, params or ())
        conn.commit()
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        raise


def open_vibe_connection():
    """Open or borrow a pooled, concurrency-capped isolated JDLX Vibe DB connection."""
    cfg = get_vibe_db_config()
    if not cfg.is_configured:
        missing = ", ".join(cfg.missing_vars()) or "VIBE_TURSO_DATABASE_URL, VIBE_TURSO_AUTH_TOKEN"
        raise VibeConfigError(f"JDLX Vibe database is not configured (missing: {missing}).")

    if cfg.uses_turso:
        if not _VIBE_ACTIVE_SEM.acquire(timeout=_VIBE_SEM_TIMEOUT_S):
            raise VibeDatabaseUnavailable("Vibe database pool saturated; please retry shortly.")
        pool_key = (normalize_turso_http_url(cfg.turso_url), cfg.turso_token)
        now = time.monotonic()
        stale_handles = []
        borrowed = None
        with _VIBE_POOL_LOCK:
            bucket = _VIBE_POOL.get(pool_key)
            while bucket:
                last_used, candidate = bucket.pop()
                if (now - last_used) <= _VIBE_POOL_IDLE_TTL_S and candidate._healthy and candidate._baton:
                    borrowed = candidate
                    break
                stale_handles.append(candidate)
        for stale in stale_handles:
            if stale._baton:
                _destroy_vibe_stream_async(stale._base_url, stale._auth_token, stale._baton)
                stale._baton = None
        if borrowed is not None:
            borrowed._closed = False
            borrowed._holds_permit = True
            borrowed._pool_key = pool_key
            return borrowed
        try:
            conn = VibeTursoConnection(cfg.turso_url, cfg.turso_token)
        except Exception:
            _VIBE_ACTIVE_SEM.release()
            raise
        conn._holds_permit = True
        conn._pool_key = pool_key
        return conn

    conn = sqlite3.connect(cfg.sqlite_path, timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def row_to_dict(row) -> dict:
    if row is None:
        return {}
    if isinstance(row, VibeRow):
        return row.as_dict()
    if hasattr(row, "keys"):
        return {k: row[k] for k in row.keys()}
    return dict(row)


def check_vibe_db_connectivity() -> dict:
    """Minimal SELECT 1 probe against the isolated Vibe database."""
    try:
        cfg = get_vibe_db_config()
    except VibeConfigError as exc:
        return {"configured": False, "reachable": False, "mode": "invalid", "error": str(exc)}

    if not cfg.is_configured:
        return {
            "configured": False,
            "reachable": False,
            "mode": "unconfigured",
            "missing_vars": cfg.missing_vars(),
        }

    mode = "turso" if cfg.uses_turso else "local_sqlite"
    conn = None
    try:
        conn = open_vibe_connection()
        row = conn.execute("SELECT 1 AS ok").fetchone()
        ok = bool(row and row[0] == 1)
        return {"configured": True, "reachable": ok, "mode": mode}
    except Exception as exc:
        logger.warning("Vibe DB connectivity check failed (%s): %s", mode, type(exc).__name__)
        return {"configured": True, "reachable": False, "mode": mode, "error": type(exc).__name__}
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
