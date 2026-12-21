"""Shared Streamlit widgets: full-width dataframes, score cards, pills."""

from __future__ import annotations

import html
import streamlit as st

# streamlit >= 1.46 replaced use_container_width with width="stretch"
_NEW_WIDTH_API = tuple(int(x) for x in st.__version__.split(".")[:2]) >= (1, 46)

SEV_COLOR = {"high": "#b02a2a", "medium": "#9a6100", "low": "#2456e6"}
GRADE_COLOR = {"A": "#177245", "B": "#3d8f4f", "C": "#b8860b", "D": "#c05e00", "F": "#b02a2a"}


def df_table(df, key: str | None = None, **kwargs):
    """st.dataframe stretched to the container, tolerant of both width APIs."""
    if _NEW_WIDTH_API:
        return st.dataframe(df, key=key, width="stretch", **kwargs)
    return st.dataframe(df, key=key, use_container_width=True, **kwargs)


def pill(severity: str) -> str:
    """HTML badge for a severity level (content is our own, still escaped)."""
    color = SEV_COLOR.get(severity, "#5a6478")
    label = html.escape(str(severity))
    return (f'<span style="background:{color}1a;color:{color};padding:1px 9px;'
            f'border-radius:999px;font-size:12px;font-weight:600">{label}</span>')


def score_hero(score: float, grade: str, extras: list[tuple[str, object]]) -> None:
    """Row of metric cards: big score/grade + labeled extra values."""
    c = st.columns(1 + len(extras))
    c[0].metric("Overall score", f"{score:.0f}/100", grade)
    for col, (label, value) in zip(c[1:], extras):
        col.metric(label, value)


def severity_line(items, key_name: str = "severity") -> str:
    """Inline pill summary like '● high ×3 · ● medium ×7' (HTML badges)."""
    counts: dict[str, int] = {}
    for it in items:
        s = str(it.get(key_name) or "").lower()
        if s in SEV_COLOR:
            counts[s] = counts.get(s, 0) + 1
    return " &nbsp; ".join(pill(s) + f" ×{n}" for s, n in sorted(counts.items())) or "—"


def fmt_ts(ts: object) -> str:
    from datetime import datetime

    try:
        return datetime.fromtimestamp(float(ts)).strftime("%Y-%m-%d %H:%M")
    except (TypeError, ValueError):
        return "—"


def latest_completed_audit(project_id: int | None) -> dict | None:
    """Most recent completed audit for the project (full row incl. `data`)."""
    from .. import db

    for a in db.list_audits(project_id, limit=20):
        if a["status"] == "completed":
            return db.get_audit(a["id"])
    return None


def project_counts(project_id: int | None) -> dict[str, int]:
    """Row counts per table for the active project, for overview/projects pages."""
    from .. import db

    pid = project_id
    return {
        "audits": sum(1 for a in db.list_audits(pid, limit=1000) if a["status"] == "completed"),
        "keywords": len(db.list_keyword_sets(pid, limit=1000)),
        "articles": len(db.list_articles(pid)),
        "plan_items": len(db.list_plan_items(pid)) if pid else 0,
        "reports": len(db.list_reports(pid, limit=1000)),
    }
