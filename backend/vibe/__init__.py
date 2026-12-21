"""JDLX Vibe — isolated backend music infrastructure package.

Keeps all music catalogue DB access, private Backblaze B2 storage, Openverse
discovery/import verification, rate limiting, and API routes completely
separate from JDLX Chat's database, messaging, auth, E2EE, and calling logic.
"""
