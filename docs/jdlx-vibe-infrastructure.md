# JDLX Vibe — Phase 2 Infrastructure Setup Guide

This document describes the isolated backend music infrastructure for JDLX Vibe (`backend/vibe/`).
Never commit real tokens or keys to the repository or frontend environment files.

## Architecture Isolation

- **Database:** Separate Turso database exclusively for JDLX Vibe (`VIBE_TURSO_DATABASE_URL`, `VIBE_TURSO_AUTH_TOKEN`). Hard-guarded against matching `TURSO_DATABASE_URL` or `DATABASE_PATH`.
- **Storage:** Private Backblaze B2 bucket `jdlx-vibe-audio` (`eu-central-003`, `https://s3.eu-central-003.backblazeb2.com`). Never made public.
- **Audio Client:** Pure-Python AWS Signature Version 4 (`AWS4-HMAC-SHA256`) over `requests` — matches the backend's GIL-free `TursoHttpConnection` pattern without adding `boto3`/`botocore` bloat to `Dockerfile.chat`.
- **Streaming:** Online-only via short-lived presigned B2 `GET` URLs (`60-300s`, default `180s`) with `response-content-disposition=inline` and `response-cache-control=private, no-store, max-age=0`. Supports HTTP `Range` seeking directly from Backblaze B2 without proxying full audio through Railway.
- **Openverse Discovery:** Official `https://api.openverse.org/v1` API with anonymous access by default, cached in `vibe_openverse_cache`, restricted to verified `cc0` / `pdm` Creative Commons URLs, SSRF-checked against global public IPs and allowlisted audio hosts, audio magic-byte checked, and always imported as `pending_review` / `unverified` requiring explicit admin approval.
- **Chat Isolation:** Registered as a separate Flask blueprint (`vibe_bp` at `/api/vibe`). Does not alter chat routes, E2EE, messaging, notifications, calling, or chat database tables.

## Required Server-Side Environment Variables (Railway / Local)

Configure these ONLY on the backend (Railway service variables or local shell/`backend/.env`):

| Variable | Required | Default / Example | Purpose |
| --- | --- | --- | --- |
| `VIBE_TURSO_DATABASE_URL` | Yes | `libsql://<your-vibe-db>.turso.io` | Dedicated Turso DB URL for JDLX Vibe (must differ from `TURSO_DATABASE_URL`) |
| `VIBE_TURSO_AUTH_TOKEN` | Yes | `<secret>` | Scoped read/write auth token for the Vibe Turso DB |
| `VIBE_B2_KEY_ID` | Yes | `<secret>` | Backblaze B2 application key ID scoped only to `jdlx-vibe-audio` |
| `VIBE_B2_APPLICATION_KEY` | Yes | `<secret>` | Backblaze B2 application key secret |
| `VIBE_B2_BUCKET` | Optional | `jdlx-vibe-audio` | Private bucket name |
| `VIBE_B2_REGION` | Optional | `eu-central-003` | Bucket region |
| `VIBE_B2_ENDPOINT` | Optional | `https://s3.eu-central-003.backblazeb2.com` | B2 S3-compatible HTTPS endpoint |
| `VIBE_B2_CORS_EXTRA_ORIGINS` | Optional | `http://localhost:5173,http://localhost:5177` | Extra exact origins for local dev CORS XML |
| `VIBE_STREAM_URL_TTL_S` | Optional | `180` | Presigned URL lifetime in seconds (clamped `60-300`) |
| `VIBE_MAX_IMPORT_BYTES` | Optional | `52428800` (50 MiB) | Max single audio file import size |
| `VIBE_DAILY_EGRESS_CAP_BYTES` | Optional | `943718400` (900 MiB) | Daily estimated egress safeguard under B2 free tier |
| `VIBE_OPENVERSE_ACCESS_TOKEN` | Optional | unset (anonymous) | Future OAuth token if exceeding anonymous limits |
| `VIBE_OPENVERSE_ANON_DAILY_SEARCH_CAP` | Optional | `8` | Local daily safeguard below Openverse's `10/day` anonymous search cap |
| `VIBE_OPENVERSE_CACHE_TTL_S` | Optional | `86400` (24h) | Search result cache TTL |
| `VIBE_ALLOWED_AUDIO_HOSTS` | Optional | unset | Extra exact HTTPS hostnames allowed for Openverse downloads |
| `VIBE_FORCE_LOCAL_DB` | Dev/Test only | `0` | Opt-in local SQLite file (`VIBE_SQLITE_PATH`, separate from `jdlx.db`) |

## Verification & Operator Commands

Run from `backend/`:

```bash
# 1. Verify isolated Vibe Turso DB connectivity (no DDL)
python3 -m vibe.migrations --check

# 2. Apply safe, idempotent, non-destructive Vibe schema migrations
python3 -m vibe.migrations

# 3. Verify private Backblaze B2 connectivity (minimal ListObjectsV2 max-keys=1)
python3 -m vibe.b2_cli --check

# 4. Inspect minimal read-only CORS XML for approved origins
python3 -m vibe.b2_cli --print-cors

# 5. Apply CORS rules to jdlx-vibe-audio (operator action)
python3 -m vibe.b2_cli --apply-cors
```

## Backblaze B2 Key Scope Recommendation

Create a dedicated Application Key restricted to:
- Bucket: `jdlx-vibe-audio` only
- Capabilities: `listFiles`, `readFiles`, `writeFiles`, `deleteFiles` (plus `writeBucketCors`/`readBucketCors` only if using `--apply-cors`, or apply CORS once via dashboard/CLI and remove CORS-write capability afterward)
- Bucket remains **Private**.

## Approved Default CORS Origins (Read-Only `GET` / `HEAD`)

- `https://chat.jdlxmobile.in`
- `https://www.chat.jdlxmobile.in`
- `https://jdlx-chat.vercel.app`
- `https://localhost` (Capacitor Android WebView; Backblaze B2 S3 CORS only accepts `http`/`https` origins)

Allowed headers: `Range`, `If-None-Match`, `If-Modified-Since`.
Exposed headers: `Accept-Ranges`, `Content-Length`, `Content-Range`, `Content-Type`, `ETag`.

## API Summary (`/api/vibe`)

- `GET /api/vibe/health` — Public, non-secret booleans only.
- `GET /api/vibe/tracks` — Authenticated listener list of published, license-verified tracks only.
- `GET /api/vibe/tracks/<track_id>` — Authenticated track metadata + attribution.
- `POST /api/vibe/tracks/<track_id>/stream` — Authenticated short-lived presigned B2 GET URL (`inline`, `no-store`, Range-capable).
- `GET /api/vibe/admin/status` — Admin live diagnostics (DB, B2, Openverse quota, missing env names).
- `GET /api/vibe/admin/openverse/search` — Admin cached CC0/PDM discovery search.
- `GET /api/vibe/admin/openverse/tracks/<openverse_id>` — Admin single-track metadata + license check.
- `POST /api/vibe/admin/openverse/import` — Admin single-track verified import (always `pending_review` / `unverified`).
- `GET /api/vibe/admin/tracks` — Admin catalogue list.
- `POST /api/vibe/admin/tracks/<track_id>/verify-license` — Admin rights verification.
- `POST /api/vibe/admin/tracks/<track_id>/review` — Admin `approve` / `publish` / `reject` / `archive`.
- `DELETE /api/vibe/admin/tracks/<track_id>` — Admin delete non-published track + B2 object.
