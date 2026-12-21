"""Monetization research module — the "real research, no API" engine.

Everything here is measured from your own crawled pages:
- affiliate links detected by network domain + tracking-parameter signatures
- rel="sponsored"/nofollow hygiene on outbound money links
- affiliate disclosure presence (FTPR-style "we may earn a commission")
- ad networks present in the HTML (AdSense, Mediavine, Ezoic, …)
- AdSense-readiness signals (privacy policy / about / contact pages, email
  capture forms, product & review schema)
- a revenue *planning model*: you supply traffic and rates, the module does
  the math for low/mid/high scenarios. Assumptions are labeled as such and
  are editable — nothing is presented as measured ad-network data.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Dict, List, Optional, Tuple
from urllib.parse import urlsplit, parse_qs

# ── signature tables (extend freely — they are just data) ────────────────────

AFFILIATE_NETWORKS: Dict[str, List[str]] = {
    "Amazon Associates": ["amazon.", "amzn.to", "amzn.eu"],
    "ShareASale": ["shareasale.com"],
    "Awin": ["awin1.com", "awin.com"],
    "CJ Affiliate": ["cj.com", "anrdoezrs.net", "dpbolvw.net", "tkqlhce.com", "jdoqocy.com"],
    "Impact": ["impact.com", "imp5.com"],
    "ClickBank": ["clickbank.net", "hop.clickbank"],
    "Rakuten": ["click.linksynergy.com", "rakuten.com"],
    "PartnerStack": ["partnerstack.com", "psgtb.eu"],
    "eBay Partner Network": ["ebay.com"],
    "Booking.com": ["booking.com"],
    "Expedia": ["expedia.com"],
    "Hostinger": ["hostinger.com"],
    "Bluehost": ["bluehost.com"],
    "Namecheap": ["namecheap.com"],
    "Shopify": ["shopify.com"],
}

AFFILIATE_PARAMS = {"tag", "aff", "ref", "ref_id", "aff_id", "affiliate", "affiliate_id", "subid", "sub_id", "utm_medium=affiliate"}

AD_NETWORK_SIGNATURES: Dict[str, str] = {
    "Google AdSense": "adsbygoogle",
    "Google Ad Manager": "googlesyndication",
    "DoubleClick": "doubleclick",
    "Mediavine": "mediavine",
    "Raptive (AdThrive)": "adthrive",
    "Ezoic": "ezoic",
    "Carbon Ads": "carbonads",
    "BuySellAds": "buysellads",
    "Amazon Associates (ads)": "amazon-adsystem",
}

DISCLOSURE_PATTERNS = [
    r"affiliate disclosure",
    r"we may earn (?:a )?(?:small )?commission",
    r"as an affiliate",
    r"we earn from qualifying purchases",
    r"commission (?:at no (?:extra|additional) cost)",
    r"this post contains affiliate links",
    r"sponsored post",
]

PRIVACY_TERMS = [
    r"privacy policy",
    r"how we (?:collect|use|process) (?:your )?data",
    r"cookies? (?:policy|notice)",
    r"do not sell my personal information",
]

ADSENSE_TRUST_PAGES = {
    "about": [r"\babout (?:us|me)\b"],
    "contact": [r"\bcontact (?:us|me)\b"],
}

MONETIZATION_SCHEMA_TYPES = {"product", "offer", "aggregaterating", "review", "itemlist"}


def extract_html_signals(html: str, page_url: str) -> Dict[str, object]:
    """Per-page HTML signals computed during the crawl (keeps raw HTML out of storage)."""
    low = html.lower()

    ad_networks = [name for name, sig in AD_NETWORK_SIGNATURES.items() if sig in low]
    disclosures = [pat for pat in DISCLOSURE_PATTERNS if re.search(pat, low)]
    privacy_hits = [pat for pat in PRIVACY_TERMS if re.search(pat, low)]

    affiliate_links: List[Dict[str, object]] = []
    for m in re.finditer(r'<a\b[^>]*href="([^"]+)"[^>]*>', html, re.I):
        href = m.group(1)
        tag = _affiliate_tag(href)
        if tag:
            rel = re.search(r'\brel="([^"]*)"', m.group(0), re.I)
            affiliate_links.append(
                {"href": href[:300], "network": tag, "rel": (rel.group(1).lower() if rel else "")}
            )

    has_email_field = 'type="email"' in low or "type='email'" in low
    return {
        "ad_networks": ad_networks,
        "disclosures": disclosures,
        "privacy_hits": privacy_hits,
        "affiliate_links": affiliate_links,
        "email_capture": has_email_field,
        "mailto_cta": 'href="mailto:' in low or "href='mailto:" in low,
    }


def _affiliate_tag(href: str) -> Optional[str]:
    """Return the network name if a URL looks like an affiliate link."""
    try:
        p = urlsplit(href)
    except ValueError:
        return None
    host = (p.netloc or "").lower()
    query = (p.query or "").lower()
    for network, domains in AFFILIATE_NETWORKS.items():
        if any(d in host for d in domains):
            return network
    for param in AFFILIATE_PARAMS:
        if param in query:
            return f"tracking param ({param.split('=')[0]})"
    return None


# ── analysis ─────────────────────────────────────────────────────────────────

def _trust_page_present(pages: List[Dict[str, object]]) -> Dict[str, bool]:
    """AdSense-style trust pages (about/contact/privacy) detected by URL slug or text."""
    found = {"about": False, "contact": False, "privacy": False}
    for p in pages:
        url = str(p.get("url") or "").lower()
        text = str(p.get("text") or "").lower()
        signals = p.get("html_signals") or {}  # type: ignore[assignment]
        if not found["about"] and (
            "/about" in url or any(re.search(rx, text) for rx in ADSENSE_TRUST_PAGES["about"])
        ):
            found["about"] = True
        if not found["contact"] and ("/contact" in url or "contact" in str(p.get("title", "")).lower()):
            found["contact"] = True
        if not found["privacy"] and (
            "/privacy" in url or "/legal" in url or signals.get("privacy_hits")  # type: ignore[union-attr]
        ):
            found["privacy"] = True
    return found


def analyze_monetization(
    audit: Optional[Dict[str, object]] = None,
    inputs: Optional[Dict[str, object]] = None,
) -> Dict[str, object]:
    """Build the monetization research report from crawl data + user inputs.

    `inputs` (all optional, all editable in the UI):
      monthly_sessions, display_rpm (low/mid/high), affiliate_conversion_pct
      (low/mid/high), commission_per_sale, money_page_share_pct
    """
    inputs = inputs or {}
    pages: List[Dict[str, object]] = (audit or {}).get("pages") or []  # type: ignore[assignment]
    n = max(1, len(pages))

    # ── affiliate footprint (measured) ────────────────────────────────────
    pages_with_aff = 0
    total_aff_links = 0
    network_counts: Dict[str, int] = {}
    rel_hygiene = {"sponsored": 0, "nofollow": 0, "dofollow": 0}
    disclosure_ok = 0
    aff_no_disclosure: List[str] = []

    for p in pages:
        signals = p.get("html_signals") or {}  # type: ignore[assignment]
        links = signals.get("affiliate_links") or []  # type: ignore[union-attr]
        if links:
            pages_with_aff += 1
            total_aff_links += len(links)  # type: ignore[arg-type]
            if signals.get("disclosures"):  # type: ignore[union-attr]
                disclosure_ok += 1
            else:
                aff_no_disclosure.append(str(p.get("url")))
            for ln in links:  # type: ignore[union-attr]
                network_counts[str(ln["network"])] = network_counts.get(str(ln["network"]), 0) + 1
                rel = str(ln.get("rel") or "")
                if "sponsored" in rel:
                    rel_hygiene["sponsored"] += 1
                elif "nofollow" in rel:
                    rel_hygiene["nofollow"] += 1
                else:
                    rel_hygiene["dofollow"] += 1

    # ── ad footprint (measured) ───────────────────────────────────────────
    ad_networks: Dict[str, int] = {}
    for p in pages:
        for name in (p.get("html_signals") or {}).get("ad_networks") or []:
            ad_networks[str(name)] = ad_networks.get(str(name), 0) + 1  # type: ignore[union-attr]

    trust = _trust_page_present(pages)

    # ── capture / conversion assets (measured) ────────────────────────────
    email_capture_pages = sum(
        1 for p in pages if (p.get("html_signals") or {}).get("email_capture")  # type: ignore[union-attr]
    )
    mailto_pages = sum(
        1 for p in pages if (p.get("html_signals") or {}).get("mailto_cta")  # type: ignore[union-attr]
    )
    forms_total = sum(int(p.get("forms") or 0) for p in pages)

    # ── product / review schema (measured) ────────────────────────────────
    commerce_schema_pages = []
    for p in pages:
        types = {str(t).lower() for t in (p.get("stats") or {}).get("schema_types") or []}  # type: ignore[union-attr]
        hit = types & MONETIZATION_SCHEMA_TYPES
        if hit:
            commerce_schema_pages.append({"url": p.get("url"), "types": sorted(hit)})

    # ── monetization score (transparent rules) ────────────────────────────
    score = 0.0
    score_parts: List[Dict[str, object]] = []

    def part(label: str, earned: float, max_pts: float, note: str) -> None:
        nonlocal score
        score += min(earned, max_pts)
        score_parts.append({"check": label, "points": round(min(earned, max_pts), 1), "max": max_pts, "note": note})

    aff_share = 100.0 * pages_with_aff / n
    part("Affiliate coverage", 25.0 if aff_share >= 30 else 15.0 * aff_share / 30, 25,
         f"{pages_with_aff}/{n} pages carry affiliate links ({aff_share:.0f}%)")
    part("Affiliate link hygiene (rel=sponsored/nofollow)",
         10.0 if rel_hygiene["dofollow"] == 0 and total_aff_links > 0 else (0.0 if total_aff_links == 0 else 10.0 * (rel_hygiene["sponsored"] + rel_hygiene["nofollow"]) / max(1, total_aff_links)),
         10, f"{rel_hygiene['dofollow']} of {total_aff_links} affiliate links are plain dofollow")
    part("Disclosure compliance", 10.0 if pages_with_aff > 0 and disclosure_ok == pages_with_aff else (10.0 * disclosure_ok / n if pages_with_aff else 0),
         10, f"{disclosure_ok} of {pages_with_aff} money pages carry a disclosure")
    part("Display ads or ad networks live", 10.0 if ad_networks else 0.0, 10,
         ", ".join(ad_networks) or "no ad-network signatures found in HTML")
    part("Trust pages (about/contact/privacy)", sum(5.0 for v in trust.values() if v), 15,
         f"about={trust['about']}, contact={trust['contact']}, privacy={trust['privacy']}")
    part("Email capture / lead-gen assets", 10.0 if email_capture_pages > 0 else (5.0 if forms_total else 0.0), 10,
         f"{email_capture_pages} email-capture pages, {forms_total} forms total")
    part("Commerce structured data (Product/Offer/Review)", min(10.0, 2.5 * len(commerce_schema_pages)), 10,
         f"{len(commerce_schema_pages)} pages with commerce schema")

    # ── revenue planning model (all inputs user-editable, clearly labeled) ─
    scenarios = _revenue_scenarios(inputs, n, pages_with_aff)

    # ── recommendations (deterministic, evidence-based) ───────────────────
    recs: List[Dict[str, object]] = []
    if total_aff_links and rel_hygiene["dofollow"] > 0:
        recs.append({
            "priority": "high",
            "title": f"Mark {rel_hygiene['dofollow']} affiliate links rel=\"sponsored\"",
            "why": "Paid links without rel=sponsored/nofollow violate Google's link spam policy and can devalue the whole site.",
            "how": "Add rel=\"sponsored nofollow\" to every outbound affiliate/merchant URL (site-wide find & replace or via your link manager).",
        })
    if aff_no_disclosure:
        recs.append({
            "priority": "high",
            "title": f"Add an affiliate disclosure to {len(aff_no_disclosure)} money pages",
            "why": "FTC-style rules require disclosing material connections; it also builds reader trust.",
            "how": "Place a short disclosure above the first affiliate link (e.g. “We may earn a commission at no extra cost to you.”).",
            "evidence": ", ".join(aff_no_disclosure[:5]),
        })
    if not trust["privacy"]:
        recs.append({
            "priority": "high",
            "title": "Publish a privacy-policy page",
            "why": "Required by ad networks (AdSense) and most affiliate programs before approval.",
            "how": "Add /privacy covering cookies, analytics, and affiliate tracking.",
        })
    if not trust["about"] or not trust["contact"]:
        recs.append({
            "priority": "medium",
            "title": "Add missing trust pages (" + ", ".join(k for k, v in trust.items() if not v) + ")",
            "why": "YMYL-style quality signals; affiliate/ad programs expect an identifiable publisher.",
            "how": "Create a short about and contact page linked from the footer.",
        })
    if email_capture_pages == 0:
        recs.append({
            "priority": "medium",
            "title": "Add an email capture form",
            "why": "Email is the only monetization channel you own; it de-risks ad/platform changes.",
            "how": "Offer a lead magnet (checklist, mini-course) and embed one email form above the fold.",
        })
    if aff_share < 30 and n > 3:
        recs.append({
            "priority": "medium",
            "title": "Extend affiliate coverage beyond the current money pages",
            "why": f"Only {aff_share:.0f}% of crawled pages currently carry affiliate links.",
            "how": "Map products mentioned in your top content pages to merchant programs; add comparison tables.",
        })
    if not commerce_schema_pages:
        recs.append({
            "priority": "low",
            "title": "Add Product/Review JSON-LD where applicable",
            "why": "Rich results increase CTR on review and product pages.",
            "how": "Add schema.org Product + AggregateRating JSON-LD on pages that recommend products.",
        })
    if not ad_networks:
        recs.append({
            "priority": "low",
            "title": "Consider display ads once traffic justifies it",
            "why": "No ad-network signature detected — you may be leaving passive revenue unused, or intentionally ad-free.",
            "how": "With the traffic assumptions in the model above, compare display RPM vs. your affiliate earnings per 1,000 sessions.",
        })

    return {
        "generated_at": date.today().isoformat(),
        "basis": {
            "pages_analyzed": len(pages),
            "source": "latest crawl" if pages else "no crawl data — run an audit first",
        },
        "affiliate": {
            "pages_with_affiliate_links": pages_with_aff,
            "coverage_pct": round(aff_share, 1),
            "total_affiliate_links": total_aff_links,
            "networks": dict(sorted(network_counts.items(), key=lambda kv: -kv[1])),
            "rel_hygiene": rel_hygiene,
            "pages_with_disclosure": disclosure_ok,
            "pages_missing_disclosure": aff_no_disclosure[:20],
        },
        "ads": {
            "networks_detected": dict(sorted(ad_networks.items(), key=lambda kv: -kv[1])),
            "adsense_readiness": trust,
        },
        "capture": {
            "email_capture_pages": email_capture_pages,
            "mailto_pages": mailto_pages,
            "forms_total": forms_total,
        },
        "commerce_schema": commerce_schema_pages[:20],
        "monetization_score": round(min(100.0, score), 1),
        "score_breakdown": score_parts,
        "revenue_model": scenarios,
        "recommendations": recs,
        "notes": [
            "All link/ad/coverage numbers are measured from your crawled HTML — not estimates.",
            "The revenue model is arithmetic on the assumptions YOU provide (defaults are editable planning values, not market data).",
            "Recommendations are deterministic rules triggered by the measured evidence above.",
        ],
    }


def _revenue_scenarios(inputs: Dict[str, object], n_pages: int, pages_with_aff: int) -> Dict[str, object]:
    """Low/mid/high revenue arithmetic from user-supplied assumptions."""
    sessions = _num(inputs.get("monthly_sessions"), default=0)
    rpm = _num3(inputs.get("display_rpm"), default=(5.0, 12.0, 25.0))
    conv = _num3(inputs.get("affiliate_conversion_pct"), default=(0.5, 2.0, 4.0))
    commission = _num(inputs.get("commission_per_sale"), default=20.0)
    money_share = _num(inputs.get("money_page_share_pct"), default=60.0)

    def scenario(i: int, label: str) -> Dict[str, object]:
        if sessions <= 0:
            return {
                "label": label,
                "note": "Enter your monthly sessions in the form to compute this scenario.",
                "monthly_display": None, "monthly_affiliate": None, "monthly_total": None,
            }
        display = sessions / 1000.0 * rpm[i]
        money_sessions = sessions * (money_share / 100.0)
        sales = money_sessions * (conv[i] / 100.0)
        affiliate = sales * commission
        return {
            "label": label,
            "monthly_display": round(display),
            "monthly_affiliate": round(affiliate),
            "monthly_total": round(display + affiliate),
            "annual_total": round((display + affiliate) * 12),
            "formula": (
                f"display: {sessions:,.0f} sessions ÷1000 × ${rpm[i]:g} RPM; "
                f"affiliate: {money_sessions:,.0f} money-page sessions × {conv[i]:g}% × ${commission:g} per sale"
            ),
        }

    return {
        "assumptions": {
            "monthly_sessions": sessions,
            "display_rpm": {"low": rpm[0], "mid": rpm[1], "high": rpm[2]},
            "affiliate_conversion_pct": {"low": conv[0], "mid": conv[1], "high": conv[2]},
            "commission_per_sale": commission,
            "money_page_share_pct": money_share,
            "disclaimer": "Planning assumptions you can edit — not measured ad-network or affiliate-program data.",
        },
        "scenarios": [scenario(0, "Conservative"), scenario(1, "Mid"), scenario(2, "Optimistic")],
        "measured_context": {
            "money_pages_in_crawl": pages_with_aff,
            "pages_in_crawl": n_pages,
        },
    }


def _num(v: object, default: float = 0.0) -> float:
    try:
        return float(v)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default


def _num3(v: object, default: Tuple[float, float, float]) -> Tuple[float, float, float]:
    if isinstance(v, (list, tuple)) and len(v) == 3:
        return tuple(_num(x) for x in v)  # type: ignore[return-value]
    if isinstance(v, dict):
        return (_num(v.get("low")), _num(v.get("mid")), _num(v.get("high")))
    return default
