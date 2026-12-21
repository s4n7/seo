"""Content planner: topic clusters, dated calendar, stage tracking, CSV export."""

from __future__ import annotations

import streamlit as st

from ... import db
from ...planner import STAGES, build_plan, calendar_view
from ...reports import save_plan_csv
from ..helpers import df_table, fmt_ts


def render(project: dict | None) -> None:
    st.title("🗓️ Content planner")
    st.caption(
        "Clusters (pillar + supporting pages) built from your seeds or keyword research, spread over a "
        "dated calendar starting next Monday. Stages are tracked in the local database."
    )

    if not project:
        st.warning("Content plans belong to a project. Create/select one in **📁 Projects** first.")
        return
    pid = project["id"]

    with st.form("plan_form", border=True):
        seeds = st.text_input("Seed topics (comma separated)", placeholder="electric bikes, commuting by bike")
        c1, c2, c3 = st.columns(3)
        with c1:
            items_per_cluster = st.slider("Items per cluster", 3, 10, 5)
        with c2:
            cadence = st.slider("Days between items", 1, 14, 3)
        with c3:
            from_kw = st.checkbox("Use latest keyword set too", value=True,
                                  help="Adds phrases from the project's latest keyword research to the clustering.")
        if st.form_submit_button("Build plan", type="primary"):
            _build(pid, seeds, items_per_cluster, cadence, from_kw)

    st.divider()
    items = db.list_plan_items(pid)
    if not items:
        st.info("No plan yet — enter seed topics above and press **Build plan**.")
        return
    _show_items(pid, project, items)


def _build(pid: int, seeds: str, items_per_cluster: int, cadence: int, from_kw: bool) -> None:
    seed_list = [s.strip() for s in seeds.split(",") if s.strip()]
    if not seed_list:
        st.error("Enter at least one seed topic.")
        return
    kw_results = None
    if from_kw:
        sets = db.list_keyword_sets(pid, limit=1)
        if sets:
            kw_results = sets[0]["data"].get("keywords")
        else:
            st.toast("No keyword set found — using seeds only.", icon="ℹ️")
    existing = db.list_plan_items(pid)
    if existing:
        st.toast(f"Replaced the previous plan ({len(existing)} items)", icon="♻️")
    items = build_plan(pid, seed_keywords=seed_list, keyword_results=kw_results,
                       items_per_cluster=items_per_cluster, cadence_days=cadence)
    st.success(f"Plan built: {len(items)} items in {len({i['cluster'] for i in items})} clusters.")
    st.rerun()


def _show_items(pid: int, project: dict, items: list) -> None:
    import pandas as pd

    st.subheader(f"{len(items)} items · {len({i['cluster'] for i in items})} clusters · starting {min(i['due_date'] for i in items if i.get('due_date'))}")

    c1, c2 = st.columns([1, 4])
    with c1:
        if st.button("Download plan CSV"):
            f = save_plan_csv(pid)
            with open(f["path"], "rb") as fh:
                st.download_button("Download", data=fh.read(), file_name=f["name"], mime="text/csv")

    # editable stage tracking
    df = pd.DataFrame(
        [
            {"id": it["id"], "cluster": it["cluster"], "title": it["title"], "type": it["item_type"],
             "due": it["due_date"], "keywords": ", ".join(it["keywords"]), "stage": it["stage"]}
            for it in items
        ]
    )
    edited = st.data_editor(
        df, key="plan_editor", disabled=["id", "cluster", "title", "type", "due", "keywords"],
        column_config={
            "id": None,
            "stage": st.column_config.SelectboxColumn("stage", options=STAGES),
            "type": st.column_config.TextColumn("type"),
            "due": st.column_config.TextColumn("due date"),
        },
    )
    if st.button("Save stage changes"):
        changed = 0
        by_id = {it["id"]: it for it in items}
        for _idx, row in edited.iterrows():
            if row["stage"] != by_id[int(row["id"])]["stage"]:
                db.update_plan_item(int(row["id"]), stage=str(row["stage"]))
                changed += 1
        if changed:
            st.success(f"Updated {changed} item(s).")
            st.rerun()
        else:
            st.info("No stage changes to save.")

    st.subheader("Calendar")
    weeks = calendar_view(items)
    for due, week_items in weeks.items():
        with st.expander(f"📌 Week of {due} — {len(week_items)} item(s)"):
            for it in week_items:
                kind = "🟪 PILLAR" if it["item_type"] == "pillar" else "⬜ support"
                stage_badge = {
                    "planned": "⚪", "research": "🔵", "outline": "🟦",
                    "draft": "🟧", "review": "🟨", "published": "🟢",
                }.get(it["stage"], "⚪")
                st.markdown(f"{stage_badge} {kind} **{it['title']}** — `{', '.join(it['keywords'])}`")
                st.caption(it.get("notes") or "")

    with st.expander("Raw data"):
        df_table(pd.DataFrame([
            {"id": it["id"], "cluster": it["cluster"], "title": it["title"], "type": it["item_type"],
             "stage": it["stage"], "due": it["due_date"], "keywords": "; ".join(it["keywords"]),
             "created": fmt_ts(it["created_at"])} for it in items
        ]))
