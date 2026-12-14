"""Notify sibling Gunicorn workers of committed panel changes on this host.

Only empty files are shared. Workers get all values from their own database
connection. Atomic replacement also distinguishes updates in the same second.
"""

import hashlib
import logging
import os
import tempfile

_instance = hashlib.sha256(os.path.realpath(__file__).encode()).hexdigest()[:16]
_prefix = os.path.join(tempfile.gettempdir(), f'jdlx-panel-{_instance}-')
_local = {}


def revision(channel):
    try:
        info = os.stat(_prefix + channel, follow_symlinks=False)
        return info.st_ino, info.st_mtime_ns, _local.get(channel)
    except OSError:
        return _local.get(channel)


def invalidate(channel):
    # Keep in-process invalidation even if the shared temp directory is down.
    _local[channel] = object()
    try:
        atomic_write(_prefix + channel, b'')
    except OSError:
        logging.getLogger(__name__).warning('Panel signal unavailable. Workers will refresh on expiry.')


def atomic_write(path, data):
    # mkstemp creates an owner-only file before any boot-cache secrets are written.
    fd, pending = tempfile.mkstemp(dir=os.path.dirname(path), prefix=os.path.basename(path) + '.')
    try:
        with os.fdopen(fd, 'wb') as fh:
            fh.write(data)
        os.replace(pending, path)
    finally:
        try:
            os.unlink(pending)
        except FileNotFoundError:
            pass
