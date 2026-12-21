"""Article optimizer: deterministic on-page analysis of your draft articles.

Checks the measurable on-page factors (title, headings, keyword placement,
density, readability, links, images, meta description), returns a score with
a full breakdown, generates a meta description and title variants from YOUR
text, and saves the article to the local database (articles table).
"""

from __future__ import annotations

import re
from typing import Dict, List, Optional, Tuple

from . import text as T

MARKDOWN_H2_RE = re.compile(r"^##\s+(.+)$", re.M)
MARKDOWN_H3_RE = re.compile(r"^###\s+(.+)$", re.M)
MARKDOWN_IMG_RE = re.compile(r"!\[([^\]]*)\]\(([^)]+)\)")
MARKDOWN_LINK_RE = re.compile(r"(?<!\!)\[([^\]]*)\]\(([^)]+)\)")
MARKDOWN_LIST_RE = re.compile(r"^\s*(?:[-*+]|\d+\.)\s+", re.M)

TITLE_TEMPLATES = [
    "{k} — The Complete {YEAR} Guide",
    "{k}: {n} Practical Tips That Work",
    "How to {k} (Step-by-Step)",
    "{k} — Everything You Need to Know",
    "The Best {k} Approach for {YEAR}",
]

DENSITY_IDEAL = (0.5, 2.5)
DENSITY_STUFFED = 5.5


def _kw_variants(keyword: str) -> List[str]:
    k = keyword.lower().strip()
    toks = [w for w in T.words(k) if w]
    return list({k, " ".join(toks)}) if toks else []


def generate_meta_desc(content: str, keyword: str = "", max_len: int = 158) -> str:
    """Deterministic meta description from the article's own first sentences."""
    plain = T.strip_markdown(content)
    sents = T.sentences(plain)
    best = ""
    for s in sents[:5]:
        if keyword.lower() in s.lower():
            best = s
            break
    if not best and sents:
        best = sents[0]
    if len(best) > max_len:
        cut = best[:max_len]
        if " " in cut:
            cut = cut[: cut.rfind(" ")]
        best = cut.rstrip(",;: ")
    if keyword and keyword.lower() not in best.lower() and len(best) + len(keyword) + 2 <= max_len:
        best = f"{keyword}: {best}"
    best = best.strip()
    return best[0].upper() + best[1:] if best else best


def title_variants(keyword: str) -> List[str]:
    from datetime import date

    year = date.today().year
    k = keyword.strip() or "your topic"
    words = len(T.words(k))
    n = 7 if words < 3 else 9
    out = []
    for tpl in TITLE_TEMPLATES:
        t = tpl.format(k=k.capitalize() if words == 1 else k, YEAR=year, n=n)
        if 30 <= len(t) <= 60:
            out.append(t)
    return out[:4]


def analyze_article(title: str, content: str, keyword: str = "", meta_desc: str = "") -> Dict[str, object]:
    """Analyze a markdown article. Returns score, checks, suggestions, generated assets."""
    plain = T.strip_markdown(content)
    ws = T.words(plain)
    word_count = len(ws)
    checks: List[Dict[str, object]] = []
    suggestions: List[Dict[str, str]] = []

    def check(name: str, ok: bool, points: float, max_pts: float, detail: str, fix: str = "", severity: str = "info") -> None:
        checks.append({
            "check": name, "passed": ok, "points": round(points, 1), "max": max_pts,
            "detail": detail, "severity": severity,
        })
        if not ok and fix:
            suggestions.append({"severity": severity, "title": name, "how": fix, "detail": detail})

    kw = keyword.strip()
    kw_l = kw.lower()

    # ── title ──────────────────────────────────────────────────────────────
    tl = len(title.strip())
    check("Title length 30–60 chars", 30 <= tl <= 60,
          10.0 if 30 <= tl <= 60 else (7.0 if 20 <= tl < 30 or 60 < tl <= 70 else 4.0), 10.0,
          f"{tl} characters",
          "Aim for 50–60 characters so the full title shows in results.", "high")
    if kw:
        check("Keyword in title", kw_l in title.lower(),
              10.0 if kw_l in title.lower() else 0.0, 10.0,
              f"Looking for “{kw}”" + (" — found" if kw_l in title.lower() else " — NOT found"),
              "Put the exact keyword in the title, as close to the front as reads naturally.", "high")

    # ── meta description ───────────────────────────────────────────────────
    if meta_desc:
        md_ok = 120 <= len(meta_desc) <= 160
        check("Meta description 120–160 chars", md_ok,
              8.0 if md_ok else 5.0, 8.0, f"{len(meta_desc)} characters",
              f"Trim or expand the description toward 155 characters (currently {len(meta_desc)}).", "medium")
        if kw and kw_l not in meta_desc.lower():
            check("Keyword in meta description", False, 0.0, 4.0, "Keyword missing.",
                  "Include the keyword once in the meta description.", "medium")
        else:
            check("Keyword in meta description", True, 4.0, 4.0, "Found." if kw else "No keyword set — skipped.")
    else:
        check("Meta description present", False, 0.0, 12.0, "No meta description provided.",
              "Use the generated description below (or edit it) and save it with the article.", "high")

    # ── content fundamentals ───────────────────────────────────────────────
    check("Word count ≥ 800", word_count >= 800,
          12.0 if word_count >= 800 else (8.0 if word_count >= 500 else 4.0 if word_count >= 300 else 0.0), 12.0,
          f"{word_count} words" + (" (in-depth)" if word_count >= 800 else ""),
          f"Expand to 800+ words (currently {word_count}); add examples, FAQ, or a comparison table.", "high")

    read = T.readability(plain)
    fre = float(read["flesch_reading_ease"])
    check("Readability (Flesch ≥ 50)", fre >= 50,
          8.0 if fre >= 60 else (6.0 if fre >= 50 else 3.0 if fre >= 30 else 0.0), 8.0,
          f"Flesch {fre} — {T.readability_label(fre)}; avg {read['avg_words_per_sentence']} words/sentence",
          "Shorten sentences (target ≤20 words) and prefer common words.", "medium")

    # ── keyword usage ──────────────────────────────────────────────────────
    if kw:
        dens = T.keyword_density(plain, kw)
        d = float(dens["exact"])
        check("Keyword density 0.5–2.5%", 0.5 <= d <= 2.5,
              8.0 if 0.5 <= d <= 2.5 else (5.0 if d > 0 else 0.0), 8.0,
              f"{d}% ({dens['count']} occurrences, {dens['word_count']} words)",
              "Adjust usage: 1–2 mentions per 100 words is natural; more than 5.5% looks like stuffing.", "high")
        first100 = " ".join(ws[:100])
        check("Keyword in first 100 words", kw_l in first100,
              6.0 if kw_l in first100 else 0.0, 6.0, "Position check in the opening paragraph.",
              "Mention the keyword once in the opening two sentences.", "medium")
        h2s = MARKDOWN_H2_RE.findall(content)
        h3s = MARKDOWN_H3_RE.findall(content)
        in_headings = any(kw_l in h.lower() for h in h2s + h3s)
        check("Keyword (or variant) in a subheading", in_headings,
              4.0 if in_headings else 0.0, 4.0, f"{len(h2s)} H2, {len(h3s)} H3 checked.",
              "Work the keyword into one H2 naturally.", "low")
    else:
        check("Target keyword set", False, 0.0, 10.0, "No keyword provided.",
              "Set a target keyword so placement and density can be checked.", "medium")

    # ── structure ──────────────────────────────────────────────────────────
    h2s = MARKDOWN_H2_RE.findall(content)
    h3s = MARKDOWN_H3_RE.findall(content)
    check("H2 subheadings present (≥2)", len(h2s) >= 2,
          8.0 if len(h2s) >= 2 else (4.0 if len(h2s) == 1 else 0.0), 8.0,
          f"{len(h2s)} H2, {len(h3s)} H3",
          "Split the content into scannable H2 sections.", "medium")

    paras = T.paragraphs(plain)
    long_paras = [p for p in paras if len(T.words(p)) > 120]
    check("No wall-of-text paragraphs", len(long_paras) == 0,
          4.0 if not long_paras else 2.0 if len(long_paras) <= 2 else 0.0, 4.0,
          f"{len(long_paras)} of {len(paras)} paragraphs exceed 120 words",
          "Break long paragraphs into 2–4 sentence chunks.", "low")

    lists = len(MARKDOWN_LIST_RE.findall(content))
    check("Uses lists or steps", lists >= 1, 4.0 if lists >= 1 else 0.0, 4.0,
          f"{lists} list items",
          "Convert procedural advice into a bulleted or numbered list.", "low")

    # ── links & images (markdown) ──────────────────────────────────────────
    imgs = MARKDOWN_IMG_RE.findall(content)
    no_alt = [alt for alt, _src in imgs if not alt.strip()]
    check("All markdown images have alt text", imgs and not no_alt,
          4.0 if imgs and not no_alt else (2.0 if not imgs else 0.0), 4.0,
          f"{len(imgs)} images, {len(no_alt)} missing alt",
          "Add descriptive alt text to every image (image search + accessibility).", "medium")

    links = MARKDOWN_LINK_RE.findall(content)
    internal = [u for _t, u in links if u.startswith("/") or "http" not in u[:8]]
    check("Contains internal links (≥2)", len(internal) >= 2,
          4.0 if len(internal) >= 2 else 0.0, 4.0,
          f"{len(internal)} internal, {len(links) - len(internal)} external",
          "Link to 2–3 related pages on your site with descriptive anchors.", "medium")

    if kw:
        term, max_d = T.stuffiness(plain)
        check("No single-term overuse (>5.5%)", max_d <= DENSITY_STUFFED,
              4.0 if max_d <= DENSITY_STUFFED else 0.0, 4.0,
              f"highest term “{term}” at {max_d}%" if term else "n/a",
              "Reduce repetition of the dominant term; use synonyms.", "medium")

    # ── score ──────────────────────────────────────────────────────────────
    total_max = sum(float(c["max"]) for c in checks)
    total_pts = sum(float(c["points"]) for c in checks)
    score = round(100.0 * total_pts / total_max, 1) if total_max else 0.0

    return {
        "title": title,
        "keyword": kw,
        "word_count": word_count,
        "readability": read,
        "score": score,
        "grade": ("A" if score >= 90 else "B" if score >= 80 else "C" if score >= 70 else "D" if score >= 60 else "F"),
        "checks": checks,
        "suggestions": sorted(suggestions, key=lambda s: {"high": 0, "medium": 1, "low": 2}[s["severity"]]),
        "generated_meta_desc": generate_meta_desc(content, kw),
        "title_variants": title_variants(kw) if kw else [],
        "meta_note": "Readability is a Flesch estimate (syllable heuristic); all other checks are exact counts from your text.",
    }


def optimize_and_save(
    project_id: Optional[int],
    title: str,
    content: str,
    keyword: str = "",
    meta_desc: str = "",
    article_id: Optional[int] = None,
) -> Tuple[int, Dict[str, object]]:
    """Analyze an article and persist it (insert or update). Returns (id, analysis)."""
    from . import db

    analysis = analyze_article(title, content, keyword, meta_desc)
    final_meta = meta_desc.strip() or str(analysis["generated_meta_desc"])
    aid = db.save_article(
        project_id=project_id,
        title=title,
        content=content,
        keyword=keyword,
        meta_desc=final_meta,
        score=float(analysis["score"]),
        data=analysis,
        article_id=article_id,
    )
    return aid, {**analysis, "id": aid, "saved": True, "meta_desc": final_meta}
