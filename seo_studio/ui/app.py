"""App shell: page config, sidebar (project selector + navigation), routing."""

from __future__ import annotations

import streamlit as st

from .. import __version__, APP_NAME, db
from .helpers import fmt_ts

PAGES = [
    ("overview", "🏠 Overview", "seo_studio.ui.pages.overview"),
    ("projects", "📁 Projects", "seo_studio.ui.pages.projects"),
    ("audit", "🔍 Site audit", "seo_studio.ui.pages.audit_page"),
    ("keywords", "🔑 Keywords", "seo_studio.ui.pages.keywords_page"),
    ("monetize", "💰 Monetization", "seo_studio.ui.pages.monetize_page"),
    ("optimizer", "✍️ Article optimizer", "seo_studio.ui.pages.optimizer_page"),
    ("planner", "🗓️ Content planner", "seo_studio.ui.pages.planner_page"),
    ("data", "💾 Reports & data", "seo_studio.ui.pages.data_page"),
]


def _current_project() -> dict | None:
    """Project chosen in the sidebar (None = scratch, not stored per project)."""
    projects = db.list_projects()
    if not projects:
        return None
    labels = ["(no project — scratch space)"] + [p["name"] for p in projects]
    choice = st.sidebar.selectbox("Active project", labels, index=0, help="Filters audits, keywords, plans and articles to the selected project.")
    if choice == labels[0]:
        return None
    return next(p for p in projects if p["name"] == choice)


def run() -> None:
    st.set_page_config(page_title=f"{APP_NAME} — private SEO research", page_icon="🔍", layout="wide")
    db.init_db()

    st.sidebar.title(f"🔍 {APP_NAME}")
    st.sidebar.caption(f"v{__version__} · local & API-free · Streamlit build")
    project = _current_project()

    labels = [label for _key, label, _mod in PAGES]
    page = st.sidebar.radio("Navigate", labels, label_visibility="collapsed")

    if project:
        st.sidebar.divider()
        st.sidebar.markdown(
            f"**{project['name']}**\n\n"
            f"`{project['url']}`\n\n"
            + (f"{fmt_ts(project['created_at'])} · {len(project.get('notes') or '') and (project['notes'][:60] + '…' if len(project['notes']) > 60 else project['notes'])}" if project.get("notes") else fmt_ts(project["created_at"]))
        )

    # import lazily so page code can import streamlit-only deps per page
    import importlib

    for key, label, mod in PAGES:
        if label == page:
            module = importlib.import_module(mod)
            module.render(project)
            return
