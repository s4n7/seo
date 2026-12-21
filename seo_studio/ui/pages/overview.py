"""Overview: what the tool does, project stats, latest audit summary."""

from __future__ import annotations

import streamlit as st

from ... import APP_NAME, __version__
from ..helpers import fmt_ts, latest_completed_audit, project_counts

FEATURES = [
    ("🔍 Site audit", "Robots-respecting crawl of your site, then technical / on-page / content / structure checks with a transparent weighted score (30/25/25/20). Full methodology shown with every result."),
    ("⚡ Opportunities", "Deterministic rules over measured crawl data: quick wins, thin pages, under-linked pages, snippet rewrites, structured-data gaps — each item cites its evidence."),
    ("🔑 Keywords", "Seed expansion (modifiers, questions, comparisons), phrases mined from your own crawled pages, rule-based intent, a clearly-labeled difficulty heuristic."),
    ("💰 Monetization", "Affiliate links & networks detected in your HTML, rel=sponsored hygiene, disclosure compliance, ad-network signatures, trust pages, plus an editable revenue planning model."),
    ("✍️ Optimizer", "On-page analysis of markdown drafts (title, headings, density, readability, links, images), generated meta description + title variants, saved to the database."),
    ("🗓️ Planner", "Topic clusters (pillar + supporting) from your seeds or keyword research, dated calendar, stage tracking, CSV export."),
]


def render(project: dict | None) -> None:
    st.title(f"{APP_NAME}")
    st.caption(f"v{__version__} · a private, standalone, API-free SEO research toolkit — now hosted on Streamlit")

    left, right = st.columns([5, 2], gap="large")
    with left:
        st.markdown(
            "**No cloud database, no accounts, no third-party APIs, no AI services.** "
            "All analysis is deterministic and computed from pages you crawl; every "
            "estimate is labeled as a heuristic and never presented as measured data."
        )
        st.markdown(
            "Search volume, CPC and live rankings are **intentionally missing** — they "
            "cannot be known without a search API, and this tool refuses to fabricate them. "
            "Difficulty is labeled *heuristic*, readability is a *Flesch estimate*, "
            "response time is *measured from this machine*."
        )
    with right:
        counts = project_counts(project["id"] if project else None)
        c1, c2 = st.columns(2)
        c1.metric("Audits stored", counts["audits"])
        c2.metric("Articles saved", counts["articles"])
        c1.metric("Keyword sets", counts["keywords"])
        c2.metric("Plan items", counts["plan_items"])

    st.divider()

    if project:
        audit = latest_completed_audit(project["id"])
        if audit:
            grade = audit.get("grade") or "—"
            score = audit.get("score") or 0
            st.success(
                f"**Latest audit for {project['name']}** — {audit['target']} · "
                f"score **{score:.0f}/100** (grade {grade}) · {fmt_ts(audit.get('completed_at'))}"
            )
        else:
            st.info(
                f"Project **{project['name']}** has no completed audit yet — open "
                f"**🔍 Site audit** on the left to crawl {project['url']}."
            )
    else:
        st.info(
            "Create a project in **📁 Projects** to group audits, keywords, plans and "
            "articles — or just start crawling in **🔍 Site audit** (scratch space)."
        )

    st.subheader("What's inside")
    for title, desc in FEATURES:
        st.markdown(f"**{title}** — {desc}")

    with st.expander("Privacy & politeness model"):
        from ... import USER_AGENT

        st.markdown(
            f"- The crawler identifies itself (`{USER_AGENT}`), obeys robots.txt including "
            "Crawl-delay, and pauses 0.25s between requests.\n"
            "- Only links on the same host are followed; JavaScript is never executed, "
            "forms are never submitted.\n"
            "- All data lives in one local SQLite file; the only outbound requests are "
            "the pages of the site you explicitly audit.\n"
            "- On Streamlit Community Cloud the container filesystem is ephemeral — use "
            "**💾 Reports & data → Backup** to download your database and **Restore** to "
            "upload it back after a restart."
        )
