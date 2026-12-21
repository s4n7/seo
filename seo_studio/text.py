"""Deterministic text analysis: readability, keyword density, duplication.

All formulas are computed locally from the text itself. The syllable counter
is a documented English heuristic, so readability scores are labeled as
estimates wherever they are displayed.
"""

from __future__ import annotations

import re
from typing import Dict, List, Tuple

WORD_RE = re.compile(r"[A-Za-z0-9']+")
SENTENCE_SPLIT_RE = re.compile(r"[.!?]+(?:\s+|$)")
PARAGRAPH_RE = re.compile(r"\n\s*\n")
MARKDOWN_CODE_RE = re.compile(r"```.*?```", re.S)
MARKDOWN_IMAGE_RE = re.compile(r"!\[([^\]]*)\]\([^)]*\)")
MARKDOWN_LINK_RE = re.compile(r"\[([^\]]*)\]\([^)]*\)")
MARKDOWN_HEADING_RE = re.compile(r"^#{1,6}\s+", re.M)
MARKDOWN_BOLD_RE = re.compile(r"(\*\*|__|\*|_)")
MARKDOWN_BLOCKQUOTE_RE = re.compile(r"^>\s?", re.M)
HTML_TAG_RE = re.compile(r"<[^>]+>")

VOWEL_GROUPS_RE = re.compile(r"[aeiouy]+")


def strip_markdown(md: str) -> str:
    """Convert markdown to plain text (code blocks dropped, link text kept)."""
    text = MARKDOWN_CODE_RE.sub(" ", md)
    text = MARKDOWN_IMAGE_RE.sub(r" \1 ", text)
    text = MARKDOWN_LINK_RE.sub(r"\1", text)
    text = MARKDOWN_HEADING_RE.sub("", text)
    text = MARKDOWN_BLOCKQUOTE_RE.sub("", text)
    text = MARKDOWN_BOLD_RE.sub("", text)
    text = HTML_TAG_RE.sub(" ", text)
    return re.sub(r"[ \t]+", " ", text).strip()


def words(text: str) -> List[str]:
    return [w.lower() for w in WORD_RE.findall(text)]


def sentences(text: str) -> List[str]:
    return [s.strip() for s in SENTENCE_SPLIT_RE.split(text) if s and s.strip()]


def paragraphs(text: str) -> List[str]:
    return [p.strip() for p in PARAGRAPH_RE.split(text) if p and p.strip()]


def syllables(word: str) -> int:
    """English syllable heuristic: count vowel groups, trim silent trailing 'e'.

    Known limitations (documented, not hidden): irregular words such as
    'business' or 'restaurant' can be off by one.
    """
    w = word.lower().strip("'")
    if not w:
        return 0
    if len(w) <= 3:
        return 1
    groups = VOWEL_GROUPS_RE.findall(w)
    count = len(groups)
    if w.endswith("e") and not w.endswith(("le", "ee", "ye")) and count > 1:
        count -= 1
    return max(1, count)


def readability(text: str) -> Dict[str, float]:
    """Flesch Reading Ease and Flesch-Kincaid Grade (estimate).

    FRE: 206.835 - 1.015*(words/sentences) - 84.6*(syllables/words)
    FKGL: 0.39*(words/sentences) + 11.8*(syllables/words) - 15.59
    """
    ws = words(text)
    ss = sentences(text)
    syl = sum(syllables(w) for w in ws)
    n_w, n_s = max(1, len(ws)), max(1, len(ss))
    wps = n_w / n_s
    spw = syl / n_w
    fre = 206.835 - 1.015 * wps - 84.6 * spw
    fkgl = 0.39 * wps + 11.8 * spw - 15.59
    return {
        "flesch_reading_ease": round(fre, 1),
        "flesch_kincaid_grade": round(max(0, fkgl), 1),
        "word_count": n_w,
        "sentence_count": n_s,
        "avg_words_per_sentence": round(wps, 1),
        "avg_syllables_per_word": round(spw, 2),
        "long_sentence_ratio": round(
            sum(1 for s in ss if len(words(s)) > 25) / n_s, 3
        ),
    }


def readability_label(fre: float) -> str:
    if fre >= 80:
        return "very easy (6th grade)"
    if fre >= 70:
        return "easy (7th grade)"
    if fre >= 60:
        return "plain English (8–9th grade)"
    if fre >= 50:
        return "fairly difficult (10–12th grade)"
    if fre >= 30:
        return "difficult (college)"
    return "very difficult (graduate)"


def keyword_density(text: str, phrase: str) -> Dict[str, float]:
    """Exact and stem-based density of a phrase in text (percentage)."""
    ws = words(text)
    n = len(ws)
    if n == 0 or not phrase.strip():
        return {"exact": 0.0, "count": 0, "word_count": 0}
    toks = words(phrase)
    k = len(toks)
    if k == 0 or k > n:
        return {"exact": 0.0, "count": 0, "word_count": n}
    count = 0
    for i in range(n - k + 1):
        if ws[i : i + k] == toks:
            count += 1
    return {"exact": round(100.0 * count * k / n, 2), "count": count, "word_count": n}


def top_terms(text: str, n: int = 15, extra_stop: Tuple[str, ...] = ()) -> List[Tuple[str, int]]:
    """Most frequent non-stopword terms (lowercased)."""
    from .keywords import STOPWORDS

    stop = set(STOPWORDS) | set(extra_stop)
    freq: Dict[str, int] = {}
    for w in words(text):
        if len(w) < 3 or w in stop or w.isdigit():
            continue
        freq[w] = freq.get(w, 0) + 1
    return sorted(freq.items(), key=lambda kv: (-kv[1], kv[0]))[:n]


def shingles(text: str, size: int = 5) -> set:
    ws = words(text)
    if len(ws) < size:
        return {tuple(ws)} if ws else set()
    return {tuple(ws[i : i + size]) for i in range(len(ws) - size + 1)}


def jaccard(a: set, b: set) -> float:
    if not a and not b:
        return 0.0
    union = a | b
    if not union:
        return 0.0
    return len(a & b) / len(union)


def depth_label(word_count: int) -> str:
    if word_count >= 1500:
        return "pillar-depth"
    if word_count >= 800:
        return "in-depth"
    if word_count >= 400:
        return "moderate"
    if word_count >= 150:
        return "shallow"
    return "very shallow"


def stuffiness(text: str) -> Tuple[str, float]:
    """Highest single-term density — used to flag keyword stuffing (>5.5%).

    Stopwords are excluded: normal English is ~7% “the”; only content terms
    count as potential stuffing.
    """
    from .keywords import STOPWORDS

    ws = [w for w in words(text) if w not in STOPWORDS]
    n = len(ws)
    if n == 0:
        return "", 0.0
    freq: Dict[str, int] = {}
    for w in ws:
        if len(w) >= 3 and not w.isdigit():
            freq[w] = freq.get(w, 0) + 1
    if not freq:
        return "", 0.0
    term, count = max(freq.items(), key=lambda kv: kv[1])
    return term, round(100.0 * count / n, 2)
