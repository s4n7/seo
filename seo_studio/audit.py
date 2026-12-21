"""SEO audit engine: deterministic checks + a transparent weighted score.

Every deduction is visible in the methodology table — no black box, no AI,
no external API. Page speed is the real fetch time measured from this
machine and is labeled as such.
"""

from __future__ import annotations

import json
import re
import time
from typing import Dict, List, Optional, Tuple

from . import text as T
from .crawler import crawl_site, PageData

# ── methodology (also rendered into reports) ─────────────────────────────────

SEVERITY_DEDUCTION = {"high": 25.0, "medium": 10.0, "low": 4.0}

CATEGORIES: Dict[str, Dict[str, object]] = {
    "technical": {
        "weight": 0.30,
        "label": "Technical health",
        "checks": [
            "Pages reachable (no 4xx/5xx, no redirect hops on entry links)",
            "robots.txt present and not blocking crawled pages",
            "XML sitemap discoverable",
            "Page response time measured from this machine",
            "HTML language attribute set",
            "No mixed http content on https pages",
        ],
    },
    "on_page": {
        "weight": 0.25,
        "label": "On-page optimization",
        "checks": [
            "Title present, 30–60 chars, unique across the site",
            "Meta description present, ≤160 chars, unique",
            "Exactly one H1 per page",
            "All images have alt text",
            "Canonical link present",
            "Page not blocked by noindex",
        ],
    },
    "content": {
        "weight": 0.25,
        "label": "Content quality",
        "checks": [
            "Word count (300+ expected, 150 minimum)",
            "Readability (Flesch estimate)",
            "No single-term stuffing (>5.5% density)",
            "No near-duplicate pages (5-word shingle overlap ≥ 80%)",
        ],
    },
    "structure": {
        "weight": 0.20,
        "label": "Site structure",
        "checks": [
            "Internal links: every crawled page has ≥1 internal inlink",
            "Sitemap URLs are internally linked (no orphans)",
            "Valid JSON-LD structured data present",
            "Heading outline (H2/H3 present under H1)",
        ],
    },
}

KNOWN_JSONLD_TYPES = {
    "organization", "website", "webpage", "websitemap", "article", "newsarticle",
    "blogposting", "product", "offer", "aggregateoffer", "aggregaterating",
    "review", "breadcrumblist", "itemlist", "faqpage", "howto", "localbusiness",
    "person", "event", "recipe", "videoobject", "imageobject", "sitelinkssearchbox",
}


def _issue(category: str, severity: str, title: str, detail: str, recommendation: str,
           page: Optional[str] = None, evidence: str = "") -> Dict[str, object]:
    return {
        "category": category,
        "severity": severity,
        "title": title,
        "detail": detail,
        "recommendation": recommendation,
        "page": page,
        "evidence": evidence,
    }


def grade_for(score: float) -> str:
    if score >= 90:
        return "A"
    if score >= 80:
        return "B"
    if score >= 70:
        return "C"
    if score >= 60:
        return "D"
    return "F"


def _analyze_jsonld(page: PageData) -> Tuple[List[Dict[str, object]], List[str]]:
    issues: List[Dict[str, object]] = []
    valid_types: List[str] = []
    for raw in page["jsonld"]:  # type: ignore[index]
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            issues.append(
                _issue(
                    "structure", "low", "Invalid JSON-LD block",
                    "A structured-data script could not be parsed.",
                    "Fix or remove the malformed JSON-LD.",
                    page=str(page["url"]),  # type: ignore[arg-type]
                    evidence=raw[:120],
                )
            )
            continue
        for node in (data if isinstance(data, list) else [data]):
            t = (node.get("@type") or "") if isinstance(node, dict) else ""
            tl = str(t).lower()
            if not t:
                issues.append(
                    _issue(
                        "structure", "low", "JSON-LD missing @type",
                        "A structured-data node has no @type.",
                        "Add an explicit @type so search engines can classify the entity.",
                        page=str(page["url"]),  # type: ignore[arg-type]
                    )
                )
            else:
                valid_types.append(str(t))
                if tl not in KNOWN_JSONLD_TYPES and "." not in tl:
                    issues.append(
                        _issue(
                            "structure", "low", f"Uncommon JSON-LD type “{t}”",
                            "This @type is not in the common schema.org set the checker knows.",
                            "Verify the type against schema.org (custom types are legal but worth double-checking).",
                            page=str(page["url"]),  # type: ignore[arg-type]
                        )
                    )
    return issues, valid_types


def _page_issues(page: PageData) -> Tuple[List[Dict[str, object]], Dict[str, object]]:
    issues: List[Dict[str, object]] = []
    url = str(page["url"])
    title = str(page.get("title") or "")
    meta_desc = str(page.get("meta_desc") or "")
    h1s = page.get("h1s") or []
    images = page.get("images") or []
    body_text = str(page.get("text") or "")
    word_count = len(T.words(body_text))

    # ── on-page ───────────────────────────────────────────────────────────
    if not title:
        issues.append(_issue("on_page", "high", "Missing <title>",
                             "The page has no title element.",
                             "Add a unique 50–60 character title with the primary keyword near the front.",
                             page=url))
    else:
        if len(title) < 30:
            issues.append(_issue("on_page", "low", "Title too short",
                                 f"Title is {len(title)} characters.",
                                 "Expand toward 50–60 characters to include qualifiers and the brand.",
                                 page=url, evidence=title))
        if len(title) > 65:
            issues.append(_issue("on_page", "low", "Title too long",
                                 f"Title is {len(title)} characters; it may be truncated in results.",
                                 "Trim to ≤60 characters, keeping the primary keyword.",
                                 page=url, evidence=title[:80]))

    if not meta_desc:
        issues.append(_issue("on_page", "medium", "Missing meta description",
                             "No meta description found.",
                             "Write a 140–160 character description with the keyword and a reason to click.",
                             page=url))
    elif len(meta_desc) > 165:
        issues.append(_issue("on_page", "low", "Meta description too long",
                             f"{len(meta_desc)} characters; likely truncated.",
                             "Trim to ≤160 characters.",
                             page=url, evidence=meta_desc[:100]))

    if len(h1s) == 0:
        issues.append(_issue("on_page", "medium", "No H1 heading",
                             "The page has no H1.",
                             "Use exactly one H1 that states the page topic.",
                             page=url))
    elif len(h1s) > 1:
        issues.append(_issue("on_page", "low", "Multiple H1 headings",
                             f"{len(h1s)} H1 tags found.",
                             "Keep one H1; demote the others to H2.",
                             page=url, evidence=" | ".join(h1s)[:120]))

    no_alt = [im for im in images if not (im.get("alt") or "").strip()]  # type: ignore[union-attr]
    if no_alt:
        issues.append(_issue("on_page", "medium", "Images missing alt text",
                             f"{len(no_alt)} of {len(images)} images have no alt attribute.",
                             "Describe every image in alt text (accessibility + image search).",
                             page=url))

    if not page.get("canonical"):
        issues.append(_issue("on_page", "low", "No canonical link",
                             "The page does not declare a canonical URL.",
                             "Add rel=canonical to consolidate duplicates (parameters, trailing slashes).",
                             page=url))

    if "noindex" in str(page.get("meta_robots") or ""):
        issues.append(_issue("on_page", "high", "Page blocked by noindex",
                             "meta robots contains noindex.",
                             "Remove noindex if this page should be indexed.",
                             page=url))

    # ── technical ─────────────────────────────────────────────────────────
    if not page.get("lang"):
        issues.append(_issue("technical", "low", "Missing lang attribute",
                             "<html> has no lang attribute.",
                             "Set lang (e.g. lang=\"en\") to declare the content language.",
                             page=url))

    if page.get("mixed_content"):
        issues.append(_issue("technical", "medium", "Mixed content on HTTPS page",
                             "The page loads http:// resources.",
                             "Serve all subresources over https to avoid browser warnings.",
                             page=url))

    elapsed = int(page.get("elapsed_ms") or 0)
    if elapsed > 2500:
        issues.append(_issue("technical", "medium", "Slow response (measured locally)",
                             f"Fetch took {elapsed} ms from this machine (server + network, no rendering).",
                             "Investigate server response time; verify with real-user data.",
                             page=url, evidence=f"{elapsed} ms"))

    chain = page.get("redirect_chain") or []
    if chain:
        issues.append(_issue("technical", "low", "Redirected URL",
                             f"Redirect chain: {' → '.join(chain[:3])}",
                             "Link directly to the final URL to remove redirect hops.",
                             page=url))

    if int(page.get("status") or 200) not in (200,):
        issues.append(_issue("technical", "high", "Non-200 status",
                             f"HTTP status {page.get('status')}.",
                             "Fix the server so the URL returns 200.",
                             page=url))

    # ── content ───────────────────────────────────────────────────────────
    if word_count < 150:
        issues.append(_issue("content", "high", "Very thin content",
                             f"Only {word_count} words of body text.",
                             "Expand to at least 300 words, or merge/redirect if the page has no purpose.",
                             page=url))
    elif word_count < 300:
        issues.append(_issue("content", "medium", "Thin content",
                             f"Only {word_count} words of body text.",
                             "Aim for 300+ words (800+ for pillar pages).",
                             page=url))

    read = T.readability(body_text)
    if read["word_count"] >= 100 and read["flesch_reading_ease"] < 30:
        issues.append(_issue("content", "low", "Difficult to read",
                             f"Flesch estimate {read['flesch_reading_ease']} ({T.readability_label(read['flesch_reading_ease'])}).",
                             "Shorten sentences and use simpler words (target 50–70).",
                             page=url))

    term, density = T.stuffiness(body_text)
    if density > 5.5:
        issues.append(_issue("content", "medium", "Possible keyword stuffing",
                             f"“{term}” appears at {density}% density.",
                             "Reduce to ≤2.5%; use synonyms and natural phrasing.",
                             page=url))

    # ── structure ─────────────────────────────────────────────────────────
    schema_issues, schema_types = _analyze_jsonld(page)
    issues.extend(schema_issues)
    if not page.get("jsonld"):
        issues.append(_issue("structure", "low", "No structured data",
                             "No JSON-LD found on the page.",
                             "Add schema.org JSON-LD (Article, Product, FAQPage…) appropriate to the page.",
                             page=url))

    headings = page.get("headings") or []
    h2_count = sum(1 for lvl, _ in headings if lvl == 2)  # type: ignore[misc]
    if h1s and h2_count == 0 and word_count > 500:
        issues.append(_issue("structure", "low", "No H2 subheadings",
                             "A long page with no H2 sections.",
                             "Split the content into H2/H3 sections for scannability.",
                             page=url))

    inlinks = page.get("inlinks") or []
    from urllib.parse import urlsplit as _urlsplit

    page_path = _urlsplit(url).path
    if len(inlinks) == 0 and page_path not in ("", "/"):
        issues.append(_issue("structure", "medium", "No internal inlinks (orphan risk)",
                             "No other crawled page links to this URL.",
                             "Add internal links from related pages (menus, related-posts, body text).",
                             page=url))

    return issues, {
        "word_count": word_count,
        "readability": read,
        "schema_types": schema_types,
    }


def _score_pages(pages: List[PageData], page_issues: Dict[str, List[Dict[str, object]]]) -> Dict[str, Dict[str, float]]:
    out: Dict[str, Dict[str, float]] = {}
    for p in pages:
        url = str(p["url"])
        cats: Dict[str, float] = {}
        for cat in CATEGORIES:
            ded = sum(SEVERITY_DEDUCTION[str(i["severity"])] for i in page_issues[url] if i["category"] == cat)
            cats[cat] = round(max(0.0, 100.0 - ded), 1)
        overall = sum(cats[c] * float(CATEGORIES[c]["weight"]) for c in CATEGORIES)  # type: ignore[arg-type]
        out[url] = {**cats, "overall": round(overall, 1)}
    return out


def run_audit(
    target: str,
    max_pages: int = 25,
    use_sitemap: bool = True,
    on_progress=None,
) -> Dict[str, object]:
    """Crawl + analyze a target URL. Returns the full audit report dict."""
    started = time.time()
    crawl: Dict[str, object] = crawl_site(target, max_pages=max_pages, use_sitemap=use_sitemap, on_progress=on_progress)
    if crawl.get("error"):
        return {"error": crawl["error"], "target": target}

    pages: List[PageData] = crawl["pages"]  # type: ignore[assignment]

    # Per-page issues.
    page_issues: Dict[str, List[Dict[str, object]]] = {}
    page_stats: Dict[str, Dict[str, object]] = {}
    for p in pages:
        iss, stats = _page_issues(p)
        page_issues[str(p["url"])] = iss
        p["stats"] = stats  # type: ignore[assignment]
    page_scores = _score_pages(pages, page_issues)

    # Site-level issues.
    site_issues: List[Dict[str, object]] = []
    title_map: Dict[str, List[str]] = {}
    desc_map: Dict[str, List[str]] = {}
    for p in pages:
        t = str(p.get("title") or "∅missing")
        title_map.setdefault(t, []).append(str(p["url"]))
        d = str(p.get("meta_desc") or "∅missing")
        if d != "∅missing":
            desc_map.setdefault(d, []).append(str(p["url"]))
    for t, urls in title_map.items():
        if len(urls) > 1 and t != "∅missing":
            site_issues.append(_issue("on_page", "medium", "Duplicate titles",
                                      f"{len(urls)} pages share the same title.",
                                      "Give each page a unique title.",
                                      evidence=f"“{t[:70]}” — {', '.join(urls[:4])}"))
        if t == "∅missing" and len(urls) > 1:
            site_issues.append(_issue("on_page", "high", "Multiple pages missing titles",
                                      f"{len(urls)} pages have no title.",
                                      "Add unique titles to every page.",
                                      evidence=", ".join(urls[:4])))
    for d, urls in desc_map.items():
        if len(urls) > 1:
            site_issues.append(_issue("on_page", "low", "Duplicate meta descriptions",
                                      f"{len(urls)} pages share the same description.",
                                      "Write a unique description per page.",
                                      evidence=f"“{d[:70]}” — {', '.join(urls[:4])}"))

    if not crawl.get("robots_txt_present"):
        site_issues.append(_issue("technical", "medium", "No robots.txt",
                                  "robots.txt could not be fetched.",
                                  "Publish a robots.txt that allows crawling and points to your sitemap."))
    if not crawl.get("sitemaps"):
        site_issues.append(_issue("technical", "medium", "No XML sitemap found",
                                  "No sitemap declared in robots.txt and /sitemap.xml returned nothing usable.",
                                  "Generate a sitemap.xml and reference it from robots.txt."))

    for url, reason in crawl["skipped"]:  # type: ignore[misc]
        if reason.startswith("HTTP "):
            site_issues.append(_issue("technical", "high", "Broken linked page",
                                      f"{url} returned {reason}.",
                                      "Fix the URL or remove/repair the links pointing to it.",
                                      evidence=f"{url} → {reason}"))
        if reason == "blocked by robots.txt":
            site_issues.append(_issue("technical", "low", "Internally linked page blocked by robots.txt",
                                      f"{url} is linked from your content but disallowed.",
                                      "Decide intentionally: allow it, or stop linking to it."))

    # Orphan check: in sitemap but zero internal inlinks.
    crawled_urls = {str(p["url"]) for p in pages}
    sitemap_urls: List[str] = crawl.get("sitemap_urls") or []  # type: ignore[assignment]
    orphans = [
        u for u in sitemap_urls
        if u in crawled_urls and not (next((p.get("inlinks") for p in pages if str(p["url"]) == u), None) or [])
    ]
    if orphans:
        site_issues.append(_issue("structure", "medium", "Sitemap orphans",
                                  f"{len(orphans)} sitemap URLs have no internal links pointing to them.",
                                  "Interlink orphan pages from menus or related content so they can be discovered and ranked.",
                                  evidence=", ".join(orphans[:6])))

    # Near-duplicate content (pairwise shingles, capped).
    dup_pairs: List[Tuple[str, str, float]] = []
    shingle_cache = {str(p["url"]): T.shingles(str(p.get("text") or "")) for p in pages}
    urls_list = list(shingle_cache)
    for i in range(len(urls_list)):
        for j in range(i + 1, len(urls_list)):
            a, b = urls_list[i], urls_list[j]
            sim = T.jaccard(shingle_cache[a], shingle_cache[b])
            if sim >= 0.8:
                dup_pairs.append((a, b, round(sim * 100)))
    for a, b, sim in dup_pairs[:10]:
        site_issues.append(_issue("content", "medium", "Near-duplicate content",
                                  f"{sim}% 5-word-shingle overlap between two pages.",
                                  "Differentiate the pages, merge them, or canonicalize one to the other.",
                                  evidence=f"{a} ↔ {b}"))

    # ── scoring ───────────────────────────────────────────────────────────
    n = max(1, len(pages))
    category_scores: Dict[str, float] = {}
    for cat in CATEGORIES:
        page_ded = sum(
            SEVERITY_DEDUCTION[str(i["severity"])]
            for iss in page_issues.values() for i in iss if i["category"] == cat
        ) / n
        site_ded = sum(
            SEVERITY_DEDUCTION[str(i["severity"])] for i in site_issues if i["category"] == cat
        )
        category_scores[cat] = round(max(0.0, min(100.0, 100.0 - page_ded - site_ded)), 1)
    overall = sum(category_scores[c] * float(CATEGORIES[c]["weight"]) for c in CATEGORIES)  # type: ignore[arg-type]

    for p in pages:
        url = str(p["url"])
        p["score"] = page_scores[url]  # type: ignore[assignment]
        p["issues"] = page_issues[url]  # type: ignore[assignment]

    stats = {
        "pages_crawled": len(pages),
        "pages_skipped": len(crawl["skipped"]),
        "avg_word_count": round(sum(int(p["stats"]["word_count"]) for p in pages) / n),  # type: ignore[index]
        "total_issues": sum(len(v) for v in page_issues.values()) + len(site_issues),
        "high_severity": sum(
            1 for iss in page_issues.values() for i in iss if i["severity"] == "high"
        ) + sum(1 for i in site_issues if i["severity"] == "high"),
        "near_duplicates": len(dup_pairs),
        "orphan_pages": len(orphans),
        "crawl_duration_ms": crawl.get("duration_ms"),
    }

    return {
        "target": crawl["start_url"],
        "origin": crawl["origin"],
        "started_at": started,
        "completed_at": time.time(),
        "max_pages": max_pages,
        "crawl": {k: v for k, v in crawl.items() if k != "pages"},
        "pages": pages,
        "site_issues": site_issues,
        "page_issues": page_issues,
        "category_scores": category_scores,
        "overall_score": round(overall, 1),
        "grade": grade_for(overall),
        "stats": stats,
        "methodology": {
            c: {"label": CATEGORIES[c]["label"], "weight": CATEGORIES[c]["weight"], "checks": CATEGORIES[c]["checks"]}
            for c in CATEGORIES
        },
        "scoring_rules": {
            "severity_deductions": SEVERITY_DEDUCTION,
            "note": (
                "Category score = 100 − (average per-page deductions) − (site-level deductions), clamped to 0–100. "
                "Overall = 30% technical + 25% on-page + 25% content + 20% structure. All checks are deterministic; "
                "readability is a Flesch estimate; response time is measured from this machine."
            ),
        },
    }


def issue_counts_by_severity(audit: Dict[str, object]) -> Dict[str, int]:
    counts = {"high": 0, "medium": 0, "low": 0}
    for iss in audit["page_issues"].values():  # type: ignore[union-attr]
        for i in iss:
            counts[str(i["severity"])] += 1
    for i in audit["site_issues"]:  # type: ignore[index]
        counts[str(i["severity"])] += 1
    return counts
