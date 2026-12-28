"""Deterministic metadata classifier for JDLX Vibe YouTube imports.

Analyzes track `title`, `search_tags` (or `tags` list), `description`, and
`artist_name` / channel name to suggest the best Vibe section (`region_tag`,
`category_slug`, `genre`, and `mood`) — especially routing Lo-Fi / Slowed +
Reverb / Chillhop tracks cleanly into the `Lo-Fi` Vibe category.

IMPORTANT:
- Metadata classification NEVER verifies or alters copyright/license status.
- Pure standard-library implementation; zero external API or LLM calls.
"""

from __future__ import annotations

import re
from typing import Iterable

# Ordered priority on tie (Lo-Fi wins for e.g. "Nonstop Lofi Love Songs").
_CATEGORY_RULES: tuple[dict, ...] = (
    {
        "region_tag": "lofi",
        "genre": "Lo-Fi",
        "mood": "Chill",
        "label": "Lo-Fi",
        "patterns": (
            (re.compile(r"\blo[\s\-_]?fi\b", re.I), 5),
            (re.compile(r"\bslowed\s*(?:&|and|\+|\/|,)?\s*reverb\b", re.I), 5),
            (re.compile(r"\bchill[\s\-_]?hop\b", re.I), 5),
            (re.compile(r"\bstudy\s+beats?\b", re.I), 4),
            (re.compile(r"\bmidnight\s+(?:lofi|chill|vibes?)\b", re.I), 4),
            (re.compile(r"\b(?:rainy|late)\s+night\s+(?:lofi|vibes?|beats?)\b", re.I), 3),
            (re.compile(r"\bslowed\s+version\b", re.I), 3),
            (re.compile(r"\breverb\s+mix\b", re.I), 3),
        ),
    },
    {
        "region_tag": "classical",
        "genre": "Classical",
        "mood": "Calm",
        "label": "Classical",
        "patterns": (
            (re.compile(r"\b(?:indian\s+)?classical\b", re.I), 5),
            (re.compile(r"\bhindustani\b", re.I), 5),
            (re.compile(r"\bcarnatic\b", re.I), 5),
            (re.compile(r"\braa?ga?\b", re.I), 4),
            (re.compile(r"\bsitar\b", re.I), 3),
            (re.compile(r"\bsarod\b", re.I), 4),
            (re.compile(r"\b(?:symphony|sonata|orchestra|beethoven|mozart)\b", re.I), 5),
        ),
    },
    {
        "region_tag": "instrumental",
        "genre": "Instrumental",
        "mood": "Focus",
        "label": "Indian Instrumental",
        "patterns": (
            (re.compile(r"\binstrumental\b", re.I), 5),
            (re.compile(r"\bbansuri\b", re.I), 5),
            (re.compile(r"\bflute\s+(?:music|cover|version|instrumental|meditation)\b", re.I), 4),
            (re.compile(r"\b(?:piano|guitar|violin)\s+(?:cover|instrumental|version|melody)\b", re.I), 4),
            (re.compile(r"\bbgm\b", re.I), 3),
            (re.compile(r"\bkaraoke\b", re.I), 3),
            (re.compile(r"\btabla\b", re.I), 2),
        ),
    },
    {
        "region_tag": "relaxing",
        "genre": "Relaxing",
        "mood": "Calm",
        "label": "Relaxing",
        "patterns": (
            (re.compile(r"\brelaxing\b", re.I), 4),
            (re.compile(r"\bmeditation\b", re.I), 5),
            (re.compile(r"\bdeep\s+sleep\b", re.I), 5),
            (re.compile(r"\bsleep\s+music\b", re.I), 5),
            (re.compile(r"\bhealing\s+music\b", re.I), 4),
            (re.compile(r"\bambient\b", re.I), 4),
            (re.compile(r"\b(?:rain|nature|ocean)\s+sounds?\b", re.I), 4),
            (re.compile(r"\b(?:stress\s+relief|yoga\s+music|spa\s+music)\b", re.I), 5),
            (re.compile(r"\bpeaceful\s+(?:music|melody|vibes?|piano)\b", re.I), 3),
        ),
    },
    {
        "region_tag": "indian_folk",
        "genre": "Folk",
        "mood": "Vibrant",
        "label": "Indian Folk",
        "patterns": (
            (re.compile(r"\bindian\s+folk\b", re.I), 5),
            (re.compile(r"\brajasthani\s+folk\b", re.I), 5),
            (re.compile(r"\bbaul\b", re.I), 4),
            (re.compile(r"\bqawwali\b", re.I), 5),
            (re.compile(r"\bsufi\b", re.I), 4),
            (re.compile(r"\bgarba\b", re.I), 4),
            (re.compile(r"\bdandiya\b", re.I), 4),
            (re.compile(r"\bbhangra\b", re.I), 4),
        ),
    },
    {
        "region_tag": "electronic",
        "genre": "Electronic",
        "mood": "Energy",
        "label": "Electronic",
        "patterns": (
            (re.compile(r"\bedm\b", re.I), 5),
            (re.compile(r"\bsynthwave\b", re.I), 5),
            (re.compile(r"\bphonk\b", re.I), 5),
            (re.compile(r"\bdubstep\b", re.I), 5),
            (re.compile(r"\btechno\b", re.I), 4),
            (re.compile(r"\btrance\b", re.I), 4),
            (re.compile(r"\bdj\s+mix\b", re.I), 4),
            (re.compile(r"\bbass\s+boosted\b", re.I), 4),
            (re.compile(r"\bdrill\s+(?:version|remix|type)\b", re.I), 4),
        ),
    },
    {
        "region_tag": "indian_independent",
        "genre": "Indie",
        "mood": "Chill",
        "label": "Indian Indie",
        "patterns": (
            (re.compile(r"\bindian\s+indie\b", re.I), 5),
            (re.compile(r"\bhindi\s+indie\b", re.I), 5),
            (re.compile(r"\bindie\s+(?:song|music|pop|artist|vibes?)\b", re.I), 4),
            (re.compile(r"\bcoke\s+studio\b", re.I), 4),
            (re.compile(r"\bunplugged\b", re.I), 3),
            (re.compile(r"\bacoustic\s+session\b", re.I), 4),
        ),
    },
    {
        "region_tag": "international",
        "genre": "International",
        "mood": "Pop",
        "label": "International",
        "patterns": (
            (re.compile(r"\bk[\-\s]?pop\b", re.I), 5),
            (re.compile(r"\benglish\s+pop\b", re.I), 4),
            (re.compile(r"\bbillboard\s+hot\b", re.I), 4),
            (re.compile(r"\blatin\s+pop\b", re.I), 4),
        ),
    },
)

# Minimum weighted score before assigning a category automatically.
_MIN_AUTO_SCORE = 5


def _coerce_tags_text(tags: object) -> str:
    if isinstance(tags, str):
        return tags[:1000]
    if isinstance(tags, (list, tuple, set)):
        return ", ".join(str(t).strip() for t in tags if isinstance(t, str) and t.strip())[:1000]
    return ""


def _resolve_category_slug(region_tag: str, categories: Iterable[dict] | None) -> str | None:
    if not categories:
        return None
    target = region_tag.strip().lower()
    exact_match = None
    region_match = None
    for cat in categories:
        if not isinstance(cat, dict):
            continue
        slug = str(cat.get("slug") or "").strip().lower()
        cat_region = str(cat.get("region_tag") or "").strip().lower()
        name = str(cat.get("name") or "").strip().lower().replace("-", "").replace(" ", "")
        if not slug:
            continue
        if slug == target or (target == "lofi" and name == "lofi"):
            exact_match = slug
            break
        if cat_region == target and region_match is None:
            region_match = slug
    return exact_match or region_match


def classify_youtube_metadata(
    *,
    title: str | None = "",
    tags: object = None,
    description: str | None = "",
    artist_name: str | None = "",
    categories: Iterable[dict] | None = None,
) -> dict:
    """Return weighted Vibe category suggestion from YouTube metadata.

    Weights: title = 3x, tags = 2x, artist/channel = 1.5x, description = 1x.
    Never infers or modifies copyright/license verification.
    """
    fields = (
        ("title", str(title or "")[:300], 3.0),
        ("tags", _coerce_tags_text(tags), 2.0),
        ("channel", str(artist_name or "")[:180], 1.5),
        # Restrict description scan to top 1200 chars to skip promo footers.
        ("description", str(description or "")[:1200], 1.0),
    )

    best = None
    best_score = 0.0
    best_reasons: list[str] = []

    for rule in _CATEGORY_RULES:
        score = 0.0
        reasons: list[str] = []
        matched_terms: set[str] = set()
        for field_name, text, weight in fields:
            if not text:
                continue
            for pat, pts in rule["patterns"]:
                m = pat.search(text)
                if not m:
                    continue
                token = m.group(0).strip().lower()
                # Count each field hit once per rule pattern to prevent spam stuffing.
                score += pts * weight
                if token not in matched_terms and len(reasons) < 3:
                    matched_terms.add(token)
                    reasons.append(f"{field_name}: '{token}'")
        if score > best_score:
            best_score = score
            best = rule
            best_reasons = reasons

    if best is None or best_score < _MIN_AUTO_SCORE:
        return {
            "matched": False,
            "region_tag": "other",
            "category_slug": None,
            "genre": None,
            "mood": None,
            "label": None,
            "score": round(best_score, 1),
            "reason": "",
        }

    slug = _resolve_category_slug(best["region_tag"], categories)
    return {
        "matched": True,
        "region_tag": best["region_tag"],
        "category_slug": slug,
        "genre": best["genre"],
        "mood": best["mood"],
        "label": best["label"],
        "score": round(best_score, 1),
        "reason": ", ".join(best_reasons),
    }
