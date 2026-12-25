"""Explicit rights per licence. Bit assignments are persistent storage format."""
from vibe.youtube import playable_track_sql

RIGHTS = {"stream": 1, "reference": 2, "profile": 4, "mood": 8, "listen": 16,
          "status": 32, "excerpt": 64, "promotion": 128, "modify": 256, "visual_sync": 512,
          "lyrics": 1024}
USES = {"share": "reference", "profile": "profile", "mood": "mood",
        "listen": "listen", "status": "status"}


def grants(mask):
    return {name: bool(int(mask or 0) & bit) for name, bit in RIGHTS.items()}


def encode_grants(raw):
    if not isinstance(raw, dict) or any(k not in RIGHTS or type(v) is not bool for k, v in raw.items()):
        raise ValueError("Invalid licence permissions")
    return sum(RIGHTS[k] for k, v in raw.items() if v)


def required_mask(use):
    return RIGHTS["stream"] | RIGHTS["reference"] | RIGHTS[USES[use]]


def permitted_sql(use, *, allow_youtube=False):
    mask = required_mask(use)
    media_sql = playable_track_sql("t", allow_b2=True, allow_youtube=allow_youtube)
    return (f"(l.usage_mask & {mask}) = {mask} AND l.composition_verified=1 "
            f"AND l.recording_verified=1 AND {media_sql}")
