"""Article optimizer: analyze markdown drafts, generate meta/title, save to the database."""

from __future__ import annotations

import streamlit as st

from ... import db
from ...optimizer import analyze_article, optimize_and_save
from ..helpers import df_table, fmt_ts, score_hero


def render(project: dict | None) -> None:
    st.title("✍️ Article optimizer")
    st.caption(
        "Deterministic on-page analysis of your draft: title, headings, keyword placement & density, "
        "readability (Flesch estimate), links, images, meta description. The suggested meta description "
        "and title variants are generated from YOUR text."
    )

    pid = project["id"] if project else None
    articles = db.list_articles(pid)

    sel = "➕ New article"
    if articles:
        options = [sel] + [f"#{a['id']} · {a['title']}" for a in articles]
        choice = st.selectbox("Article", options)
        article = None
        if choice != sel:
            aid = int(choice.split("·")[0].strip().lstrip("#"))
            article = db.get_article(aid)
    else:
        article = None
    _editor(pid, article)


def _editor(pid, article: dict | None) -> None:
    if article:
        st.info(f"Editing #{article['id']} — last saved {fmt_ts(article['updated_at'])} · "
                f"score {article['score'] if article['score'] is not None else '—'}")
        title_v = article["title"]
        kw_v = article.get("keyword") or ""
        meta_v = article.get("meta_desc") or ""
        content_v = article["content"]
    else:
        title_v, kw_v, meta_v, content_v = "", "", "", ""

    use_meta = st.session_state.pop("use_meta", "")
    title = st.text_input("Article title", value=title_v, placeholder="Fix a Flat Bike Tire: Step-by-Step")
    keyword = st.text_input("Target keyword", value=kw_v, placeholder="fix a flat bike tire")
    meta_desc = st.text_input(
        "Meta description", value=meta_v or use_meta,
        placeholder="Leave empty to use the generated one below",
    )
    content = st.text_area("Article content (Markdown)", value=content_v, height=320, placeholder="## Intro\n\nYour markdown draft…")

    c1, c2, c3 = st.columns([1, 1, 4])
    analyze_clicked = c1.button("Analyze", type="primary")
    save_clicked = c2.button("Analyze & save")
    if article and c3.button(f"Delete article #{article['id']}"):
        db.delete_article(article["id"])
        st.success("Article deleted.")
        st.rerun()

    if not (analyze_clicked or save_clicked):
        if not content.strip():
            st.info("Paste a markdown draft above and press **Analyze**.")
        return

    analysis = analyze_article(title, content, keyword, meta_desc)
    if save_clicked:
        aid, saved = optimize_and_save(pid, title, content, keyword, meta_desc)
        st.toast(f"Saved article #{aid} (score {saved['score']}/100)", icon="💾")

    _show_analysis(analysis)


def _show_analysis(analysis: dict) -> None:
    import pandas as pd

    read = analysis.get("readability") or {}
    score_hero(
        float(analysis["score"]), str(analysis["grade"]),
        [
            ("Words", analysis["word_count"]),
            ("Flesch (est.)", read.get("flesch_reading_ease")),
            ("Words/sentence", read.get("avg_words_per_sentence")),
            ("Fixes suggested", len(analysis.get("suggestions") or [])),
        ],
    )
    st.caption(str(analysis.get("meta_note") or ""))

    df = pd.DataFrame(
        [
            {"check": c["check"], "passed": "✅" if c["passed"] else "❌",
             "points": f"{c['points']}/{c['max']}", "detail": c["detail"]}
            for c in analysis.get("checks") or []
        ]
    )
    df_table(df)

    c1, c2 = st.columns(2)
    with c1:
        st.subheader("Suggested meta description")
        st.markdown(f"> {analysis['generated_meta_desc']}")
        st.caption(f"{len(analysis['generated_meta_desc'])} characters")
        if st.button("Use this meta description"):
            st.session_state["use_meta"] = str(analysis["generated_meta_desc"])
            st.rerun()
    with c2:
        st.subheader("Title variants")
        for t in analysis.get("title_variants") or []:
            st.markdown(f"- {t} ({len(t)} chars)")
        if not (analysis.get("title_variants") or []):
            st.caption("Set a target keyword to get title variants.")

    if analysis.get("suggestions"):
        st.subheader("Suggestions (highest severity first)")
        for s in analysis["suggestions"]:
            sev = s["severity"]
            icon = {"high": "🔴", "medium": "🟠", "low": "🔵"}.get(sev, "⚪")
            with st.expander(f"{icon} [{sev}] {s['title']} — {s['detail']}"):
                st.markdown(f"**How to fix:** {s['how']}")
