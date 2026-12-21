"""Opportunity finder: turns audit measurements into a prioritized action list.

Deterministic rules over the crawled data — every opportunity cites its
evidence. Impact/effort ratings are rule-based (high/medium/low), never
invented "scores" from an external source.
"""

from __future__ import annotations

from typing import Dict, List, Optional


def _opp(kind: str, priority: str, title: str, description: str, recommendation: str,
         evidence: str, impact: str, effort: str) -> Dict[str, object]:
    return {
        "type": kind,
        "priority": priority,           # high / medium / low
        "title": title,
        "description": description,
        "recommendation": recommendation,
        "evidence": evidence,
        "impact": impact,
        "effort": effort,
    }


def build_opportunities(audit: Optional[Dict[str, object]]) -> List[Dict[str, object]]:
    if not audit or audit.get("error") or not audit.get("pages"):
        return []
    pages: List[Dict[str, object]] = audit["pages"]  # type: ignore[assignment]
    opps: List[Dict[str, object]] = []

    # ── quick wins: high-severity page fixes ───────────────────────────────
    high_pages = []
    for p in pages:
        highs = [i for i in p.get("issues") or [] if i.get("severity") == "high"]  # type: ignore[union-attr]
        if highs:
            high_pages.append((p, highs))
    if high_pages:
        opps.append(_opp(
            "quick_fix", "high",
            f"Fix {sum(len(h) for _p, h in high_pages)} critical on-page problems",
            "Pages with high-severity issues (missing titles, noindex, broken status, very thin content) cannot compete while these remain.",
            "Work top-down: one issue class at a time (all missing titles first, then thin pages, …).",
            "; ".join(f"{p.get('url')} → {', '.join(str(i['title']) for i in hs[:2])}" for p, hs in high_pages[:5]),
            "high", "low",
        ))

    # ── thin content upgrade list ──────────────────────────────────────────
    thin = [
        p for p in pages
        if isinstance(p.get("stats"), dict) and int(p["stats"].get("word_count") or 0) < 300  # type: ignore[index]
    ]
    if thin:
        opps.append(_opp(
            "content", "high",
            f"Expand {len(thin)} thin pages (<300 words)",
            "Thin pages dilute site quality and rarely rank; expanding the strongest of them is the cheapest traffic you can get.",
            "Prioritize pages that already have internal links pointing at them; expand to 800+ words with examples and FAQ.",
            ", ".join(str(p["url"]) for p in thin[:6]),
            "high", "medium",
        ))

    # ── internal linking opportunities (semantic, measured) ────────────────
    orphanish = [p for p in pages if len(p.get("inlinks") or []) <= 1]  # type: ignore[union-attr]
    if orphanish:
        opps.append(_opp(
            "structure", "high",
            f"Strengthen internal links to {len(orphanish)} under-linked pages",
            "Pages with ≤1 internal inlink are hard for crawlers and users to discover; they also receive almost no link equity.",
            "Add contextual links from your strongest pages (most inlinks) using descriptive anchors.",
            ", ".join(str(p["url"]) for p in orphanish[:6]),
            "high", "low",
        ))

    # ── titles/descriptions rewrites with the worst lengths ────────────────
    bad_titles = [p for p in pages if not str(p.get("title") or "") or len(str(p.get("title"))) < 30 or len(str(p.get("title"))) > 65]
    bad_desc = [p for p in pages if not str(p.get("meta_desc") or "")]
    if bad_titles or bad_desc:
        opps.append(_opp(
            "serp", "medium",
            f"Rewrite {len(bad_titles)} weak titles and {len(bad_desc)} missing meta descriptions",
            "Title + description are your snippet in the results; weak ones cost clicks even at the same rank.",
            "Rewrite the flagged titles to 50–60 chars with the primary keyword front-loaded; write 150-char descriptions with a reason to click.",
            f"titles: {', '.join(str(p['url']) for p in bad_titles[:4]) or 'none'} | missing desc: {', '.join(str(p['url']) for p in bad_desc[:4]) or 'none'}",
            "medium", "low",
        ))

    # ── images missing alt ─────────────────────────────────────────────────
    no_alt_total = sum(
        1 for p in pages for im in p.get("images") or [] if not (im.get("alt") or "").strip()  # type: ignore[union-attr]
    )
    if no_alt_total:
        opps.append(_opp(
            "quick_fix", "medium",
            f"Add alt text to {no_alt_total} images",
            "Missing alt attributes remove you from image search and hurt accessibility scores.",
            "Write 5–12 word descriptions; include the keyword only where it genuinely describes the image.",
            f"{no_alt_total} images across the crawl",
            "medium", "low",
        ))

    # ── structured data gap ────────────────────────────────────────────────
    no_schema = [p for p in pages if not p.get("jsonld")]
    if no_schema and len(pages) >= 3:
        opps.append(_opp(
            "rich_results", "medium",
            f"Add JSON-LD structured data to {len(no_schema)}/{len(pages)} pages",
            "Structured data unlocks rich results (FAQ, breadcrumbs, products) that raise CTR.",
            "Start with site-wide Organization + BreadcrumbList, then Article/FAQ on the key pages.",
            f"{len(no_schema)} pages without any JSON-LD",
            "medium", "medium",
        ))

    # ── readability batch ──────────────────────────────────────────────────
    hard = [
        p for p in pages
        if isinstance(p.get("stats"), dict)
        and float((p["stats"].get("readability") or {}).get("flesch_reading_ease") or 100) < 40  # type: ignore[union-attr,index]
    ]
    if hard:
        opps.append(_opp(
            "content", "low",
            f"Simplify {len(hard)} hard-to-read pages",
            "Flesch < 40 (estimate) suggests sentences that many readers abandon.",
            "Split sentences over 25 words and swap long words for common ones.",
            ", ".join(str(p["url"]) for p in hard[:5]),
            "low", "medium",
        ))

    # ── sitemap/robots gaps from the crawl ─────────────────────────────────
    crawl = audit.get("crawl") or {}  # type: ignore[assignment]
    if not crawl.get("sitemaps"):
        opps.append(_opp(
            "technical", "medium",
            "Publish an XML sitemap",
            "No sitemap was discovered; new/updated pages rely purely on link discovery.",
            "Generate sitemap.xml, reference it in robots.txt, and keep it fresh (most CMS can automate this).",
            "no sitemap found during the crawl",
            "medium", "low",
        ))

    order = {"high": 0, "medium": 1, "low": 2}
    opps.sort(key=lambda o: order.get(str(o["priority"]), 3))
    return opps


def opportunities_summary(opps: List[Dict[str, object]]) -> Dict[str, int]:
    out = {"high": 0, "medium": 0, "low": 0}
    for o in opps:
        out[str(o["priority"])] = out.get(str(o["priority"]), 0) + 1
    return out
