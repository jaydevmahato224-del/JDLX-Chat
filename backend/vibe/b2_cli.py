"""Operator CLI for JDLX Vibe private Backblaze B2 checks and CORS setup.

Usage:
    python -m vibe.b2_cli --check
    python -m vibe.b2_cli --print-cors
    python -m vibe.b2_cli --apply-cors
"""

from __future__ import annotations

import argparse
import json
import os
import sys

from vibe.b2_storage import BackblazeB2Client, VibeStorageError, build_cors_xml
from vibe.config import VibeConfigError, get_vibe_b2_config


def _load_cli_dotenv() -> None:
    """Load backend/.env for standalone CLI runs without overriding shell env."""
    if os.environ.get("RENDER", "").lower() == "true":
        return
    if "pytest" in sys.modules or os.environ.get("PYTEST_CURRENT_TEST"):
        return
    try:
        from dotenv import load_dotenv

        env_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env")
        load_dotenv(env_path, override=False)
    except Exception:
        pass


def main(argv: list[str] | None = None) -> int:
    _load_cli_dotenv()
    parser = argparse.ArgumentParser(description="JDLX Vibe private Backblaze B2 operator CLI")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true", help="Run minimal ListObjectsV2 max-keys=1 connectivity check")
    group.add_argument("--print-cors", action="store_true", help="Print minimal read-only CORS XML for approved origins")
    group.add_argument("--get-cors", action="store_true", help="Read current bucket CORS configuration")
    group.add_argument("--apply-cors", action="store_true", help="Apply minimal read-only CORS rules to bucket")
    args = parser.parse_args(argv)

    try:
        cfg = get_vibe_b2_config()
    except VibeConfigError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, indent=2))
        return 1

    if args.print_cors:
        print(build_cors_xml(cfg.approved_origins).decode("utf-8"))
        return 0

    client = BackblazeB2Client(cfg)
    try:
        if args.check:
            result = client.check_connectivity()
            print(json.dumps(result, indent=2))
            return 0 if result.get("reachable") else 1
        if args.get_cors:
            print(json.dumps(client.get_bucket_cors(), indent=2))
            return 0
        if args.apply_cors:
            print(json.dumps(client.put_bucket_cors(), indent=2))
            return 0
    except (VibeConfigError, VibeStorageError) as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, indent=2))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
