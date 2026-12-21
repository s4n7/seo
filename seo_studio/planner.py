"""Content planner: topic clusters + a dated publishing calendar.

Clusters are built from keyword research (shared head terms) or your seeds.
The calendar spreads work over weeks with explicit stages; everything is
stored locally (plan_items table) so progress survives restarts.
"""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Dict, List, Optional

from . import db
from .keywords import STOPWORDS, research as keyword_research

STAGES = ["planned", "research", "outline", "draft", "review", "published"]
PILLAR_TITLE_TEMPLATES = [
    "{topic}: The Complete Guide",
    "{topic} — Everything You Need to Know",
    "The Ultimate {topic} Resource",
]
SUPPORT_SUFFIXES = [
    "checklist", "mistakes", "examples", "for beginners", "tools", "template",
    "case study", "FAQ", "vs alternatives", "cost breakdown",
]


def _head_terms(phrase: str) -> List[str]:
    toks = [w for w in re.split(r"[^a-z0-9']+", phrase.lower()) if w and w not in STOPWORDS and len(w) >= 3]
    return toks


def build_clusters(seed_keywords: Optional[List[str]] = None,
                   keyword_results: Optional[List[Dict[str, object]]] = None,
                   max_clusters: int = 4) -> List[Dict[str, object]]:
    """Group keywords into clusters by shared head term."""
    kws = keyword_results or []
    if seed_keywords:
        kws = list(kws) + [
            {"phrase": s, "intent": "informational", "opportunity": 0} for s in seed_keywords
        ]
    if not kws:
        return []

    cluster_map: Dict[str, List[Dict[str, object]]] = {}
    for kw in kws:
        toks = _head_terms(str(kw["phrase"]))
        if not toks:
            continue
        key = " ".join(toks[:2])
        cluster_map.setdefault(key, []).append(kw)

    scored = []
    for key, members in cluster_map.items():
        if len(members) < 3:
            continue  # a cluster needs at least a pillar + 2 supports
        # Cluster strength: sum of member opportunity + variety of intents.
        opp = sum(float(m.get("opportunity") or 0) for m in members)
        intents = {str(m.get("intent")) for m in members}
        scored.append({
            "topic": key,
            "keywords": sorted({str(m["phrase"]) for m in members})[:12],
            "strength": round(opp + 10 * len(intents), 1),
            "member_count": len(members),
        })
    scored.sort(key=lambda c: -float(c["strength"]))
    return scored[:max_clusters]


def _next_monday() -> date:
    d = date.today()
    return d + timedelta(days=(7 - d.weekday()) % 7 or 7)


def build_plan(
    project_id: int,
    seed_keywords: Optional[List[str]] = None,
    keyword_results: Optional[List[Dict[str, object]]] = None,
    items_per_cluster: int = 5,
    cadence_days: int = 3,
    replace: bool = True,
) -> List[Dict[str, object]]:
    """Build cluster + calendar plan items and save them to the database."""
    # Plain seeds carry no variants — expand them through the keyword engine
    # so clusters have enough members (pillar + supports).
    if not keyword_results and seed_keywords:
        from .keywords import expand_seed

        keyword_results = []
        for s in seed_keywords:
            keyword_results.extend(expand_seed(s))
    clusters = build_clusters(seed_keywords, keyword_results)
    if not clusters:
        return []

    items: List[Dict[str, object]] = []
    start = _next_monday()
    week_slot = 0

    for ci, cluster in enumerate(clusters):
        topic = str(cluster["topic"]).strip()
        display_topic = topic.replace(" ", " ").strip().title()
        pillar_title = PILLAR_TITLE_TEMPLATES[ci % len(PILLAR_TITLE_TEMPLATES)].format(topic=display_topic)

        items.append({
            "cluster": display_topic,
            "title": pillar_title,
            "keywords": [topic] + [k for k in cluster["keywords"] if k != topic][:2],
            "item_type": "pillar",
            "stage": "planned",
            "due_date": (start + timedelta(days=cadence_days * week_slot)).isoformat(),
            "notes": f"Pillar for the “{display_topic}” cluster — target 1500+ words, link to every supporting article.",
        })
        week_slot += 1

        supports = [k for k in cluster["keywords"] if k != topic][: items_per_cluster - 1]
        for k in supports:
            title = k.strip().title()
            if len(title) < 18:
                title = f"{title}: {SUPPORT_SUFFIXES[len(items) % len(SUPPORT_SUFFIXES)].title()}"
            items.append({
                "cluster": display_topic,
                "title": title,
                "keywords": [k],
                "item_type": "supporting",
                "stage": "planned",
                "due_date": (start + timedelta(days=cadence_days * week_slot)).isoformat(),
                "notes": f"Supports the “{display_topic}” pillar — 800+ words, link up to the pillar and out to 1–2 siblings.",
            })
            week_slot += 1

        # Guarantee a minimum useful plan even with short keyword lists.
        while len([i for i in items if i["cluster"] == display_topic]) < 3:
            suffix = SUPPORT_SUFFIXES[len(items) % len(SUPPORT_SUFFIXES)]
            items.append({
                "cluster": display_topic,
                "title": f"{display_topic} {suffix.title()}",
                "keywords": [topic],
                "item_type": "supporting",
                "stage": "planned",
                "due_date": (start + timedelta(days=cadence_days * week_slot)).isoformat(),
                "notes": f"Supports the “{display_topic}” pillar.",
            })
            week_slot += 1

    db.save_plan_items(project_id, items, replace=replace)
    return items


def plan_from_keyword_set(project_id: int, seed: str) -> List[Dict[str, object]]:
    """Convenience: run keyword research on a seed, then plan from it."""
    result = keyword_research(seeds=[seed])
    return build_plan(project_id, seed_keywords=[seed], keyword_results=result["keywords"])


def calendar_view(items: List[Dict[str, object]]) -> Dict[str, List[Dict[str, object]]]:
    weeks: Dict[str, List[Dict[str, object]]] = {}
    for it in items:
        due = str(it.get("due_date") or "")
        weeks.setdefault(due, []).append(it)
    return dict(sorted(weeks.items()))
