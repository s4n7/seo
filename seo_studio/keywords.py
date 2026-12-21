"""Deterministic keyword research — no search-engine API, no scraped data.

What this module does (and honestly labels):
- expands seed keywords into modifier / question / comparison variants
- mines real phrases from your own crawled pages (n-gram frequencies)
- classifies search intent with transparent keyword rules
- estimates difficulty with a *heuristic* (word count, head-term, commercial
  signals) — clearly labeled "heuristic", never presented as engine data
- does NOT show search volume or CPC: without an API those numbers would be
  fabricated, and this tool does not fabricate data.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Dict, List, Optional, Tuple

from . import text as T

STOPWORDS = {
    "a", "about", "above", "after", "again", "all", "also", "am", "an", "and",
    "any", "are", "as", "at", "be", "because", "been", "before", "being",
    "below", "between", "both", "but", "by", "can", "did", "do", "does",
    "doing", "down", "during", "each", "few", "for", "from", "further", "had",
    "has", "have", "having", "he", "her", "here", "hers", "him", "his", "how",
    "i", "if", "in", "into", "is", "it", "its", "itself", "just", "me", "more",
    "most", "my", "no", "nor", "not", "of", "off", "on", "once", "only", "or",
    "other", "our", "ours", "out", "over", "own", "same", "she", "should",
    "so", "some", "such", "than", "that", "the", "their", "theirs", "them",
    "then", "there", "these", "they", "this", "those", "through", "to", "too",
    "under", "until", "up", "very", "was", "we", "were", "what", "when",
    "where", "which", "while", "who", "whom", "why", "will", "with", "you",
    "your", "yours", "www", "com", "http", "https",
}

HEAD_MODIFIERS = ["best", "top", "cheap", "affordable", "free", "professional", "easy", "diy", "simple"]
TAIL_MODIFIERS = [
    "guide", "tutorial", "examples", "checklist", "tips", "ideas", "template",
    "software", "tool", "tools", "course", "certification", "services",
    "company", "agency", "alternatives", "comparison", "pricing", "cost",
    "review", "reviews", "statistics", "trends", "benefits", "pros and cons",
    "for beginners", "step by step", "mistakes", "questions", "faq",
    "strategies", "techniques", "process", "framework", "roadmap",
]
QUESTION_STEMS = ["how to", "how does", "what is", "what are", "why is", "why do",
                  "when to", "when should", "where to", "which", "who is"]
COMPARISON_TEMPLATES = ["{s} vs", "{s} alternatives", "alternative to {s}"]
YEAR = date.today().year

INTENT_RULES: List[Tuple[str, List[str]]] = [
    ("transactional", [
        r"\b(buy|order|purchase|shop|download|subscribe|get|hire|book|deal|deals|discount|coupon|price|pricing|cheap|for sale|sign up|trial)\b",
    ]),
    ("commercial", [
        r"\b(best|top|review|reviews|vs|versus|compare|comparison|alternatives|cheapest|ranking|rated|which)\b",
    ]),
    ("navigational", [
        r"\b(login|log in|sign in|official|website|homepage|download page)\b",
    ]),
]
INTENT_LABELS = {
    "informational": "Informational — searcher wants to learn",
    "commercial": "Commercial — comparing before a decision",
    "transactional": "Transactional — ready to act/buy",
    "navigational": "Navigational — looking for a specific site",
}


def classify_intent(phrase: str) -> str:
    p = phrase.lower()
    for intent, patterns in INTENT_RULES:
        if any(re.search(rx, p) for rx in patterns):
            return intent
    if p.endswith("?") or p.startswith(("how", "what", "why", "when", "where", "which", "who")):
        return "informational"
    return "informational"


def _difficulty_heuristic(phrase: str) -> int:
    """0–100 heuristic (NOT engine data): longer, more specific queries are
    assumed easier (less competition per phrase); commercial and
    transactional queries are assumed harder (more bidders and sellers
    targeting them)."""
    toks = [w for w in T.words(phrase) if w not in STOPWORDS]
    if not toks:
        return 50
    score = 30.0
    score += 8.0 * min(4, len(toks))          # longer tail = more specific
    intent = classify_intent(phrase)
    score += 18.0 if intent == "transactional" else (10.0 if intent == "commercial" else 0.0)
    score -= 6.0 if len(toks) >= 3 else 0.0
    return int(max(5, min(95, round(score))))


def _opportunity(phrase: str, corpus_freq: Optional[int]) -> float:
    intent = classify_intent(phrase)
    value = {"transactional": 3.0, "commercial": 2.5, "navigational": 1.0, "informational": 1.5}[intent]
    diff = _difficulty_heuristic(phrase)
    opp = 100.0 * value / (1.0 + diff / 22.0)
    if corpus_freq:
        opp += min(25.0, 2.5 * corpus_freq)   # already relevant to your content
    return round(min(100.0, opp), 1)


def _kw(phrase: str, source: str, corpus_freq: Optional[int] = None) -> Dict[str, object]:
    phrase = re.sub(r"\s+", " ", phrase).strip().lower()
    return {
        "phrase": phrase,
        "source": source,
        "intent": classify_intent(phrase),
        "intent_label": INTENT_LABELS[classify_intent(phrase)],
        "difficulty_est": _difficulty_heuristic(phrase),
        "difficulty_note": "heuristic — NOT search-engine data",
        "opportunity": _opportunity(phrase, corpus_freq),
        "corpus_frequency": corpus_freq,  # how often it appears in your crawled pages, if mined
        "volume": None,  # deliberately None: no API → we refuse to show volume
        "volume_note": "not available without a search API — never fabricated",
    }


def expand_seed(seed: str) -> List[Dict[str, object]]:
    """Deterministic expansion of one seed keyword."""
    seed = seed.strip().lower()
    if not seed:
        return []
    phrases = [seed]
    for m in HEAD_MODIFIERS:
        phrases.append(f"{m} {seed}")
    for m in TAIL_MODIFIERS:
        phrases.append(f"{seed} {m}")
    for stem in QUESTION_STEMS:
        phrases.append(f"{stem} {seed}" if stem in ("how to", "what is", "what are") else f"{stem} {seed}")
    for tpl in COMPARISON_TEMPLATES:
        phrases.append(tpl.format(s=seed))
    phrases.append(f"{seed} {YEAR}")
    phrases.append(f"{seed} {YEAR + 1}")

    seen = set()
    out: List[Dict[str, object]] = []
    for p in phrases:
        if p not in seen:
            seen.add(p)
            out.append(_kw(p, "seed expansion"))
    return out


def mine_corpus(pages: List[Dict[str, object]], max_n: int = 40) -> List[Dict[str, object]]:
    """Mine 2–4 word phrases that actually occur in your crawled page text."""
    from collections import Counter

    counter: Counter = Counter()
    for p in pages:
        ws = [w for w in T.words(str(p.get("text") or "")) if w not in STOPWORDS and len(w) >= 3 and not w.isdigit()]
        for n in (2, 3):
            for i in range(len(ws) - n + 1):
                gram = tuple(ws[i : i + n])
                if len(set(gram)) < n:  # skip "the the"-style repeats
                    continue
                counter[gram] += 1
    out: List[Dict[str, object]] = []
    for gram, freq in counter.most_common(400):
        phrase = " ".join(gram)
        out.append(_kw(phrase, "mined from your pages", corpus_freq=freq))
        if len(out) >= max_n:
            break
    return out


def research(
    seeds: Optional[List[str]] = None,
    pages: Optional[List[Dict[str, object]]] = None,
    max_results: int = 60,
) -> Dict[str, object]:
    """Run keyword research. Seeds expand deterministically; pages are mined."""
    results: List[Dict[str, object]] = []
    sources: List[str] = []
    if seeds:
        for s in seeds:
            results.extend(expand_seed(s))
        sources.append("seed expansion")
    if pages:
        results.extend(mine_corpus(pages))
        sources.append("corpus mining")

    # De-duplicate by phrase (seed wins over corpus).
    by_phrase: Dict[str, Dict[str, object]] = {}
    for kw in results:
        p = str(kw["phrase"])
        if p not in by_phrase:
            by_phrase[p] = kw
        elif kw["corpus_frequency"]:
            # Merge corpus frequency into the seed entry if it exists.
            if by_phrase[p]["corpus_frequency"] is None:
                by_phrase[p]["corpus_frequency"] = kw["corpus_frequency"]
                by_phrase[p]["opportunity"] = _opportunity(p, int(kw["corpus_frequency"]))
    results = sorted(
        by_phrase.values(),
        key=lambda k: (-float(k["opportunity"]), str(k["phrase"])),
    )[:max_results]

    intent_counts: Dict[str, int] = {}
    for kw in results:
        intent_counts[str(kw["intent"])] = intent_counts.get(str(kw["intent"]), 0) + 1

    return {
        "generated_at": date.today().isoformat(),
        "sources": sources,
        "count": len(results),
        "keywords": results,
        "methodology": (
            "Variants are generated by deterministic modifier/question templates; mined phrases come from "
            "your own crawled page text (2–3 word n-grams ranked by frequency). Intent is rule-based. "
            "Difficulty is a word-count/intent heuristic. Search volume and CPC are NOT shown: they cannot "
            "be known without a search API, and this tool never fabricates numbers."
        ),
    }
