"""Arabic text normalization and Levenshtein distance utilities (no dictionary auto-correction)."""
from __future__ import annotations

import re
import unicodedata

# Arabic diacritics (tashkeel) and tatweel
_DIACRITICS_RE = re.compile(r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
_WHITESPACE_RE = re.compile(r"\s+")


def clean_arabic_display(text: str) -> str:
    """Minimal whitespace cleanup preserving exact OCR characters and diacritics."""
    if not text:
        return ""
    text = unicodedata.normalize("NFC", text)
    return _WHITESPACE_RE.sub(" ", text).strip()


def normalize_arabic(text: str) -> str:
    """Normalize Arabic text strictly for evaluation/matching (never alters stored raw OCR)."""
    if not text:
        return ""
    s = unicodedata.normalize("NFC", text)
    s = _DIACRITICS_RE.sub("", s)
    s = s.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا").replace("ٱ", "ا")
    s = s.replace("ى", "ي").replace("ئ", "ي").replace("ؤ", "و")
    s = s.replace("ة", "ه")
    # Normalize compound "عبد ال..." spacing ("عبد الله" -> "عبدالله") for matching
    s = re.sub(r"\bعبد\s+ال", "عبدال", s)
    s = _WHITESPACE_RE.sub(" ", s).strip()
    return s


def strip_family_surname(full_name: str, surname: str | None) -> str:
    """Extract given name by stripping a trailing family surname when present."""
    name = clean_arabic_display(full_name)
    if not surname:
        return name
    sur = clean_arabic_display(surname)
    if name.endswith(" " + sur):
        return name[: -(len(sur) + 1)].strip()
    norm_name = normalize_arabic(name)
    norm_sur = normalize_arabic(sur)
    if norm_name.endswith(" " + norm_sur):
        # Strip same number of trailing words
        n_words = len(sur.split())
        parts = name.split()
        if len(parts) > n_words:
            return " ".join(parts[:-n_words]).strip()
    return name


def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        curr = [i]
        for j, cb in enumerate(b, 1):
            cost = 0 if ca == cb else 1
            curr.append(min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost))
        prev = curr
    return prev[-1]


def char_similarity(a: str, b: str) -> float:
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0
    dist = levenshtein(a, b)
    return max(0.0, 1.0 - dist / max(len(a), len(b)))
