"""Projects: create, edit, delete — the local grouping for all research."""

from __future__ import annotations

import streamlit as st

from ... import db
from ..helpers import fmt_ts, project_counts


def render(project: dict | None) -> None:
    st.title("📁 Projects")
    st.caption("Projects group audits, keyword sets, articles and content plans in the local database.")

    with st.form("new_project", border=True):
        st.subheader("New project")
        name = st.text_input("Name", placeholder="My site")
        url = st.text_input("Site URL", placeholder="https://example.com")
        notes = st.text_area("Notes (optional)", placeholder="What is this site about? Monetization goals?")
        if st.form_submit_button("Create project", type="primary"):
            if not name.strip() or not url.strip().strip():
                st.error("Give the project both a name and a URL.")
            else:
                p = db.create_project(name, url if url.startswith("http") else "https://" + url, notes)
                st.success(f"Created project #{p['id']}: {p['name']} → {p['url']}")
                st.rerun()

    projects = db.list_projects()
    if not projects:
        st.info("No projects yet — create one above, or work without a project (scratch space).")
        return

    st.subheader(f"Your projects ({len(projects)})")
    for p in projects:
        counts = project_counts(p["id"])
        with st.expander(
            f"#{p['id']} · {p['name']} — {p['url']}"
            + ("" if project is None or project["id"] != p["id"] else "  ⬅ active"),
        ):
            st.markdown(
                f"Created {fmt_ts(p['created_at'])} · "
                f"**{counts['audits']}** audits · **{counts['keywords']}** keyword sets · "
                f"**{counts['articles']}** articles · **{counts['plan_items']}** plan items · "
                f"**{counts['reports']}** report files"
            )
            if p.get("notes"):
                st.markdown(f"> {p['notes']}")

            with st.form(f"edit_{p['id']}", border=False):
                new_name = st.text_input("Name", value=p["name"])
                new_url = st.text_input("URL", value=p["url"])
                new_notes = st.text_area("Notes", value=p.get("notes") or "")
                if st.form_submit_button("Save changes"):
                    db.update_project(p["id"], new_name, new_url, new_notes)
                    st.success("Project updated.")
                    st.rerun()

            if st.button(f"Delete project #{p['id']}"):
                db.delete_project(p["id"])  # cascades to audits, keywords, articles, plans
                st.success(f"Deleted project “{p['name']}” and its data.")
                st.rerun()
