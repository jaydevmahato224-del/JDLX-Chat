"""Reviewed, plain-text cues for a specific catalogue recording."""
import json
import re
import uuid

from vibe.permissions import RIGHTS

VERSION_SQL = f"""(SELECT y.version FROM vibe_track_lyrics y
    WHERE y.track_id=t.id AND y.recording_key=t.audio_object_key
    AND (l.usage_mask & {RIGHTS['lyrics']}) != 0)"""

_LINE = re.compile(r"\[(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?\](.*)")


def parse_lrc(text, duration):
    if not isinstance(text, str) or len(text.encode("utf-8")) > 64000:
        raise ValueError("Use up to 64 KB of timed plain text.")
    cues = []
    for n, raw in enumerate(text.splitlines(), 1):
        if not raw.strip():
            continue
        match = _LINE.fullmatch(raw.strip())
        if not match:
            raise ValueError(f"Line {n} needs one timestamp in [mm:ss.xx] format.")
        minutes, seconds, fraction, label = match.groups()
        ms = (int(minutes)*60 + int(seconds))*1000 + int((fraction or '').ljust(3, '0'))
        label = label.strip()
        if (ms >= (duration or 21600000) or (cues and ms <= cues[-1][0])
                or len(label) > 240 or _LINE.match(label) or len(cues) >= 800
                or any(ord(c) < 32 or c in '<>' for c in label)):
            raise ValueError(f"Check timing and plain text on line {n}. Use up to 800 ordered lines.")
        cues.append([ms, label])
    if not any(label for _, label in cues):
        raise ValueError("Add at least one timed line.")
    return cues


def update_lyrics(conn, tid, mask, text):
    if not mask & RIGHTS["lyrics"]:
        conn.execute("DELETE FROM vibe_track_lyrics WHERE track_id=?", (tid,))
        return
    row = conn.execute("""SELECT t.audio_object_key,t.duration_ms,y.version
        FROM vibe_tracks t LEFT JOIN vibe_track_lyrics y
        ON y.track_id=t.id AND y.recording_key=t.audio_object_key WHERE t.id=?""", (tid,)).fetchone()
    if not row or not row["audio_object_key"]:
        raise ValueError("Attach the verified recording before adding lyrics.")
    if text is None or text == "":
        if row["version"]:
            return
        raise ValueError("Add approved timed lyrics for this recording.")
    cues = parse_lrc(text, row["duration_ms"])
    conn.execute("""INSERT INTO vibe_track_lyrics(track_id,recording_key,version,cues_json)
        VALUES(?,?,?,?) ON CONFLICT(track_id) DO UPDATE SET recording_key=excluded.recording_key,
        version=excluded.version,cues_json=excluded.cues_json""",
        (tid, row["audio_object_key"], uuid.uuid4().hex, json.dumps(cues, ensure_ascii=False)))
