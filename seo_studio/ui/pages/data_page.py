"""Reports & data: download generated report files, back up / restore the database."""

from __future__ import annotations

import os
import sqlite3
import tempfile

import streamlit as st

from ... import db
from ..helpers import df_table, fmt_ts

MIME = {"html": "text/html", "csv": "text/csv", "json": "application/json"}


def render(project: dict | None) -> None:
    st.title("💾 Reports & data")
    st.caption(
        f"Everything lives in `{db.data_home()}` — one SQLite database plus generated report files. "
        "No cloud storage, no accounts."
    )

    _reports(project)
    st.divider()
    _backup_restore()
    st.divider()
    _danger_zone(project)


def _reports(project: dict | None) -> None:
    pid = project["id"] if project else None
    rows = db.list_reports(pid, limit=100)
    st.subheader(f"Generated report files ({len(rows)})")
    if not rows:
        st.info("No report files yet. Generate them from the audit, keywords or monetization pages.")
        return
    import pandas as pd

    df_table(pd.DataFrame(
        [
            {"id": r["id"], "kind": r["kind"], "format": r["fmt"], "file": os.path.basename(r["path"]),
             "created": fmt_ts(r["created_at"])}
            for r in rows
        ]
    ))
    for r in rows[:25]:
        if not os.path.isfile(r["path"]):
            continue
        with open(r["path"], "rb") as fh:
            st.download_button(
                f"⬇ {r['kind']}.{r['fmt']} — {os.path.basename(r['path'])}",
                data=fh.read(), file_name=os.path.basename(r["path"]),
                mime=MIME.get(r["fmt"], "application/octet-stream"), key=f"rep_{r['id']}",
            )


def _backup_restore() -> None:
    st.subheader("Database backup & restore")
    st.markdown(
        "**Heads-up for Streamlit Community Cloud:** the free hosting container has an *ephemeral* "
        "filesystem — data survives while the app is awake but is wiped when Streamlit redeploys or "
        "restarts the container. Download a backup before you change the code (or regularly), and "
        "restore it after any restart. Locally, `data/` is permanent and this is just a safety copy."
    )
    c1, c2 = st.columns(2)
    with c1:
        if st.button("📦 Create backup file"):
            with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tmp:
                path = tmp.name
            conn = sqlite3.connect(db.db_path())
            try:
                conn.execute("VACUUM INTO ?", (path,))  # clean consistent snapshot
            finally:
                conn.close()
            with open(path, "rb") as fh:
                st.download_button(
                    "⬇ Download database backup", data=fh.read(),
                    file_name="seostudio-backup.db", mime="application/octet-stream",
                )
            os.unlink(path)
    with c2:
        up = st.file_uploader("Restore from backup (.db)", type=["db"])
        if up is not None and st.button("♻️ Restore database", type="primary"):
            _restore(up)


def _restore(up) -> None:
    blob = up.getvalue()
    if not blob.startswith(b"SQLite format 3\x00"):
        st.error("That does not look like a SQLite database file.")
        return
    # close nothing persistent (connections are per-call), replace files, re-init
    for suffix in ("", "-wal", "-shm"):
        try:
            os.unlink(db.db_path() + suffix)
        except FileNotFoundError:
            pass
    with open(db.db_path(), "wb") as fh:
        fh.write(blob)
    db.init_db()
    st.success(f"Database restored from “{up.name}” ({len(blob):,} bytes).")
    st.rerun()


def _danger_zone(project: dict | None) -> None:
    with st.expander("⚠️ Danger zone"):
        st.markdown(
            "Delete **all** local data (projects, audits, keywords, articles, plans, reports registry) "
            "for this workspace. Files on disk in `data/reports/` are kept."
        )
        if st.button("Delete all data", type="primary"):
            for table in ("reports", "jobs", "monetization_reports", "plan_items", "articles",
                          "keyword_sets", "audits", "projects"):
                conn = db.get_conn()
                try:
                    conn.execute(f"DELETE FROM {table}")
                    conn.commit()
                finally:
                    conn.close()
            st.warning("All data deleted.")
            st.rerun()
