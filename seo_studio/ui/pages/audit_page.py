"""Site audit: run a crawl with live progress, review results, download reports."""

from __future__ import annotations

import streamlit as st

from ... import db
from ...audit import run_audit
from ...opportunities import build_opportunities
from ...reports import save_audit_report
from ..helpers import df_table, fmt_ts, pill, score_hero, severity_line

SEV_ORDER = {"high": 0, "medium": 1, "low": 2}


def render(project: dict | None) -> None:
    st.title("🔍 Site audit")
    st.caption("Robots.txt-respecting crawl → deterministic checks → transparent weighted score. No API, no guessing.")

    pid = project["id"] if project else None
    default_url = project["url"] if project else ""

    c1, c2 = st.columns([4, 1])
    with c1:
        target = st.text_input("Target URL", value=default_url, placeholder="https://example.com")
    with c2:
        max_pages = st.slider("Max pages", 5, 50, 25, help="Politeness: 0.25s delay between requests (longer if robots.txt says so).")
    use_sitemap = st.checkbox("Discover URLs via sitemap.xml", value=True)

    if st.button("Run audit", type="primary"):
        _run_and_show(pid, target, max_pages, use_sitemap)

    st.divider()

    _show_stored(pid, target)


def _run_and_show(pid, target: str, max_pages: int, use_sitemap: bool) -> None:
    if not target.strip():
        st.error("Enter a URL to audit.")
        return
    url = target.strip() if target.strip().startswith("http") else "https://" + target.strip()

    audit_id = db.create_audit(pid, url, max_pages)
    status = st.status(f"Crawling {url} …", expanded=True)
    prog = st.progress(0.0, text="Starting crawl")

    def progress(done: int, total: int, msg: str) -> None:
        frac = min(1.0, done / total) if total else 0.0
        prog.progress(frac, text=f"[{done}/{total}] {msg}")

    report = run_audit(url, max_pages=max_pages, use_sitemap=use_sitemap, on_progress=progress)

    if report.get("error"):
        db.complete_audit(audit_id, report, None, None, error=str(report["error"]))
        status.update(label="Audit failed", state="error", expanded=True)
        st.error(f"Audit failed: {report['error']}")
        return

    db.complete_audit(audit_id, report, float(report["overall_score"]), str(report["grade"]))
    if not report.get("stats", {}).get("pages_crawled"):
        status.update(label="Audit finished but crawled 0 pages", state="error", expanded=True)
        st.error(
            "The crawl could not fetch any pages (site down? wrong URL? network blocked from this "
            "machine?). The score below is meaningless without pages — check the URL and try again."
        )
        prog.empty()
        return
    status.update(label=f"Done — {report['stats']['pages_crawled']} pages in {report['stats']['crawl_duration_ms']} ms", state="complete")
    prog.empty()
    st.session_state["view_audit_id"] = audit_id

    st.toast(f"Audit complete: {report['overall_score']}/100 (grade {report['grade']})", icon="✅")
    _show_report(report, audit_id, pid)


def _show_stored(pid, default_target: str) -> None:
    audits = db.list_audits(pid, limit=30)
    if not audits:
        st.info("No audits yet. Enter a URL above and press **Run audit**.")
        return
    options = {a["id"]: _audit_label(a) for a in audits}
    aid = st.selectbox(
        "Past audits",
        list(options),
        format_func=options.get,
        index=0 if "view_audit_id" not in st.session_state else next(
            (i for i, a in enumerate(audits) if a["id"] == st.session_state.get("view_audit_id")), 0
        ),
    )
    audit = db.get_audit(aid)
    if not audit or audit["status"] != "completed":
        if audit and audit["status"] == "failed":
            st.error(f"This audit failed: {audit.get('message')}")
        return
    _show_report(audit["data"], aid, pid)


def _audit_label(a: dict) -> str:
    score = f"{a['score']:.0f}" if a.get("score") is not None else "—"
    return f"#{a['id']} · {a['target']} · {score}/100 · {fmt_ts(a.get('completed_at') or a['created_at'])}"


def _show_report(report: dict, audit_id: int, pid) -> None:
    stats = report.get("stats") or {}
    from ...audit import issue_counts_by_severity

    sev = issue_counts_by_severity(report)

    score_hero(
        float(report.get("overall_score") or 0),
        str(report.get("grade") or "—"),
        [
            ("Critical issues", sev["high"]),
            ("Warnings", sev["medium"]),
            ("Pages crawled", stats.get("pages_crawled", 0)),
            ("Avg words/page", stats.get("avg_word_count", 0)),
            ("Near-duplicates", stats.get("near_duplicates", 0)),
        ],
    )
    st.caption(
        f"Crawled {stats.get('pages_crawled', 0)} pages, skipped {stats.get('pages_skipped', 0)} · "
        f"robots.txt {'present' if (report.get('crawl') or {}).get('robots_txt_present') else 'MISSING'} · "
        f"sitemap {'found' if (report.get('crawl') or {}).get('sitemaps') else 'not found'}"
    )

    c_chart, c_dl = st.columns([3, 1])
    with c_chart:
        import pandas as pd
        from ...audit import CATEGORIES

        cats = pd.DataFrame(
            {
                "score": [float((report.get("category_scores") or {}).get(c, 0)) for c in CATEGORIES],
                "category": [str(CATEGORIES[c]["label"]) for c in CATEGORIES],
                "weight": [f"{int(float(CATEGORIES[c]['weight']) * 100)}%" for c in CATEGORIES],
            }
        ).set_index("category")
        st.bar_chart(cats, x_label="category score /100")
        st.caption("Weights: 30% technical · 25% on-page · 25% content · 20% structure")
    with c_dl:
        st.markdown("**Download this audit**")
        if st.button("Generate report files", key=f"gen_{audit_id}"):
            files = save_audit_report(report, pid, audit_id)
            st.session_state[f"report_files_{audit_id}"] = files
        files = st.session_state.get(f"report_files_{audit_id}")
        if files:
            for f in files:
                with open(f["path"], "rb") as fh:
                    st.download_button(
                        f"{f['kind']}.{f['format']}", data=fh.read(),
                        file_name=f["name"], mime="application/octet-stream", key=f"dl_{f['id']}",
                    )

    tab_opp, tab_site, tab_pages, tab_meth = st.tabs(
        ["⚡ Opportunities", "⚠️ Site issues", "📄 Pages", "🔬 Methodology"]
    )

    with tab_opp:
        opps = build_opportunities(report)
        st.markdown(severity_line(opps, "priority"), unsafe_allow_html=True)
        import pandas as pd

        df = pd.DataFrame(
            [
                {
                    "priority": o["priority"], "title": o["title"], "impact": o["impact"],
                    "effort": o["effort"], "recommendation": o["recommendation"],
                    "evidence": o["evidence"],
                }
                for o in opps
            ]
        )
        df_table(df if len(df) else pd.DataFrame([{"info": "No opportunities — site looks clean."}]))
        for o in opps[:6]:
            with st.expander(f"[{o['priority']}] {o['title']}"):
                st.markdown(f"{o['description']}")
                st.markdown(f"**Do this:** {o['recommendation']}")
                if o.get("evidence"):
                    st.caption(f"Evidence: {o['evidence']}")

    with tab_site:
        site_issues = sorted(
            report.get("site_issues") or [], key=lambda i: SEV_ORDER.get(str(i["severity"]), 3)
        )
        st.markdown(severity_line(site_issues), unsafe_allow_html=True)
        import pandas as pd

        df = pd.DataFrame(
            [
                {"severity": i["severity"], "issue": i["title"], "detail": i["detail"],
                 "fix": i["recommendation"], "evidence": i.get("evidence") or ""}
                for i in site_issues
            ]
        )
        df_table(df if len(df) else pd.DataFrame([{"info": "No site-level issues found."}]))

    with tab_pages:
        import pandas as pd

        pages = report.get("pages") or []
        rows = []
        for p in pages:
            s = p.get("score") or {}
            st_ = p.get("stats") or {}
            read = (st_.get("readability") or {}).get("flesch_reading_ease") if isinstance(st_, dict) else None
            issues = p.get("issues") or []
            top = next(
                (f"{i['severity']}: {i['title']}" for i in sorted(issues, key=lambda x: SEV_ORDER.get(str(x["severity"]), 3))),
                "—",
            )
            rows.append(
                {
                    "url": p["url"], "score": s.get("overall"), "title": p.get("title"),
                    "words": (st_.get("word_count") if isinstance(st_, dict) else "") or 0,
                    "flesch": round(float(read), 1) if read is not None else None,
                    "inlinks": len(p.get("inlinks") or []),
                    "top issue": top,
                }
            )
        df_table(pd.DataFrame(rows))
        for p in pages[:15]:
            issues = sorted(p.get("issues") or [], key=lambda x: SEV_ORDER.get(str(x["severity"]), 3))
            if not issues:
                continue
            badges = " ".join(pill(str(i["severity"])) for i in issues[:6])
            with st.expander(f"{p['url']} — {len(issues)} issue(s) {'' if not badges else ''}"):
                st.markdown(badges, unsafe_allow_html=True)
                for i in issues:
                    st.markdown(f"- **{i['title']}** — {i['detail']}")

    with tab_meth:
        from ...audit import CATEGORIES

        st.markdown(str((report.get("scoring_rules") or {}).get("note", "")))
        for c, meta in CATEGORIES.items():
            st.markdown(f"**{meta['label']}** — {int(float(meta['weight']) * 100)}% weight")
            st.markdown("\n".join(f"- {chk}" for chk in meta["checks"]))
