"""Keyword research: seed expansion + mining your crawled pages, deterministic."""

from __future__ import annotations

import streamlit as st

from ... import db
from ...keywords import research
from ...reports import save_keyword_report
from ..helpers import df_table, fmt_ts, latest_completed_audit


def render(project: dict | None) -> None:
    st.title("🔑 Keyword research")
    st.caption(
        "Deterministic expansion of your seeds + phrases mined from your own crawled pages. "
        "Intent is rule-based; difficulty is a labeled heuristic. "
        "Search volume and CPC are never shown — they cannot be known without an API, and we refuse to fabricate them."
    )

    pid = project["id"] if project else None

    with st.form("kw_form", border=True):
        seeds = st.text_input("Seed keywords (comma separated)", placeholder="electric bikes, bike maintenance")
        c1, c2 = st.columns(2)
        with c1:
            mine = st.checkbox("Also mine phrases from the latest crawled pages", value=True)
        with c2:
            max_results = st.slider("Max results", 20, 150, 60)
        if st.form_submit_button("Research keywords", type="primary"):
            _run(pid, seeds, mine, max_results)

    st.divider()

    sets = db.list_keyword_sets(pid, limit=25)
    if not sets:
        st.info("No keyword sets yet — enter seeds above.")
        return
    options = {s["id"]: f"#{s['id']} · {s['seed']} · {s['data'].get('count', '?')} phrases · {fmt_ts(s['created_at'])}" for s in sets}
    sid = st.selectbox(
        "Past keyword sets", list(options), format_func=options.get,
        index=next((i for i, s in enumerate(sets) if s["id"] == st.session_state.get("view_kw_id")), 0),
    )
    data = next(s for s in sets if s["id"] == sid)
    _show_keywords(data["data"], data, pid)


def _run(pid, seeds: str, mine: bool, max_results: int) -> None:
    seed_list = [s.strip() for s in seeds.split(",") if s.strip()]
    pages = None
    if mine:
        audit = latest_completed_audit(pid)
        if audit:
            pages = audit["data"].get("pages")
        else:
            st.warning("No completed audit found — mining skipped. Run an audit first to mine your own pages.")
    if not seed_list and not pages:
        st.error("Enter at least one seed keyword (or run an audit first for mining).")
        return
    result = research(seeds=seed_list or None, pages=pages, max_results=max_results)
    sid = db.save_keyword_set(pid, ", ".join(seed_list) or "corpus mining", "streamlit", result)
    st.session_state["view_kw_id"] = sid
    st.toast(f"{result['count']} phrases generated", icon="🔑")
    st.rerun()


def _show_keywords(data: dict, stored: dict | None, pid) -> None:
    st.subheader(f"{data.get('count', 0)} phrases · sources: {', '.join(data.get('sources') or []) or '—'}")
    st.caption(str(data.get("methodology") or ""))

    import pandas as pd

    df = pd.DataFrame(
        [
            {
                "phrase": k["phrase"], "intent": k["intent"], "source": k["source"],
                "difficulty (heuristic)": k["difficulty_est"], "opportunity": k["opportunity"],
                "in your pages": k.get("corpus_frequency") or "—",
                "volume": "n/a — no API, never fabricated",
            }
            for k in data.get("keywords") or []
        ]
    )
    if len(df):
        df_table(df)
    else:
        st.warning("No keywords in this set.")

    c1, c2 = st.columns(2)
    with c1:
        st.bar_chart(df.set_index("phrase")["opportunity"].head(20), x_label="opportunity (0–100)")
        st.caption("Top 20 phrases by opportunity = intent value ÷ (1 + difficulty/22), +bonus if already in your pages.")
    with c2:
        if st.button("Generate report files"):
            f = save_keyword_report(data, pid)
            with open(f["path"], "rb") as fh:
                st.download_button("Download keywords HTML", data=fh.read(), file_name=f["name"], mime="text/html")
            with open(f["csv_path"], "rb") as fh:
                st.download_button(
                    "Download keywords CSV", data=fh.read(),
                    file_name=f["csv_path"].rsplit("/", 1)[-1], mime="text/csv",
                )
