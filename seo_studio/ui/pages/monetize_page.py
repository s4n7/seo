"""Monetization research: measured affiliate/ad footprint + editable revenue model."""

from __future__ import annotations

import streamlit as st

from ... import db
from ...monetize import analyze_monetization
from ...reports import save_monetization_report
from ..helpers import df_table, fmt_ts, latest_completed_audit, pill, score_hero, severity_line


def render(project: dict | None) -> None:
    st.title("💰 Monetization research")
    st.caption(
        "Affiliate links, rel hygiene, disclosures, ad networks, trust pages and commerce schema are "
        "**measured from your crawled HTML**. The revenue model is arithmetic on assumptions you edit "
        "— planning values, never ad-network data."
    )

    pid = project["id"] if project else None
    audit = latest_completed_audit(pid)
    if not audit:
        st.warning(
            "Monetization research needs a completed audit (it measures your actual pages). "
            "Run one first in **🔍 Site audit**."
        )
        return
    st.info(f"Basis: latest audit of `{audit['target']}` ({fmt_ts(audit.get('completed_at'))}) — "
            f"{len((audit['data'].get('pages') or []))} pages.")

    with st.form("mon_form", border=True):
        st.subheader("Your assumptions (all editable)")
        c1, c2, c3 = st.columns(3)
        with c1:
            sessions = st.number_input("Monthly sessions", 0, 10_000_000, 10_000, step=1000)
        with c2:
            commission = st.number_input("Commission per sale ($)", 0.0, 1000.0, 20.0, step=1.0)
        with c3:
            share = st.number_input("Money-page share of traffic (%)", 0, 100, 60)
        st.markdown("**Display RPM ($ per 1,000 sessions)**")
        c4, c5, c6 = st.columns(3)
        rpm = (c4.number_input("low", 0.0, 200.0, 5.0, step=0.5),
               c5.number_input("mid", 0.0, 200.0, 12.0, step=0.5),
               c6.number_input("high", 0.0, 200.0, 25.0, step=0.5))
        st.markdown("**Affiliate conversion rate (%)**")
        c7, c8, c9 = st.columns(3)
        conv = (c7.number_input("low ", 0.0, 20.0, 0.5, step=0.1),
                c8.number_input("mid ", 0.0, 20.0, 2.0, step=0.1),
                c9.number_input("high", 0.0, 20.0, 4.0, step=0.1))
        if st.form_submit_button("Analyze monetization", type="primary"):
            inputs = {
                "monthly_sessions": sessions,
                "display_rpm": list(rpm),
                "affiliate_conversion_pct": list(conv),
                "commission_per_sale": commission,
                "money_page_share_pct": share,
            }
            report = analyze_monetization(audit["data"], inputs)
            rid = db.save_monetization_report(pid, audit["id"], inputs, report)
            st.session_state["mon_report"] = report
            st.session_state["mon_rid"] = rid
            st.toast(f"Monetization score: {report['monetization_score']}/100", icon="💰")

    report = st.session_state.get("mon_report") or _latest_stored(pid, audit)
    if report:
        _show(report, pid, audit)


def _latest_stored(pid, audit: dict) -> dict | None:
    rows = db.list_monetization_reports(pid, limit=10)
    for r in rows:
        if r.get("audit_id") == audit["id"]:
            return r["data"]
    return rows[0]["data"] if rows else None


def _show(report: dict, pid, audit: dict) -> None:
    import pandas as pd

    aff = report.get("affiliate") or {}
    st.divider()
    score_hero(
        float(report.get("monetization_score") or 0),
        "score",
        [
            ("Pages w/ affiliate links", aff.get("pages_with_affiliate_links", 0)),
            ("Affiliate links total", aff.get("total_affiliate_links", 0)),
            ("Money pages w/o disclosure", len(aff.get("pages_missing_disclosure") or [])),
            ("Ad networks live", len(report.get("ads", {}).get("networks_detected") or {})),
        ],
    )

    tab_rev, tab_aff, tab_ads, tab_score, tab_recs = st.tabs(
        ["📊 Revenue model", "🔗 Affiliate footprint", "📢 Ads & readiness", "💯 Score breakdown", "✅ Recommendations"]
    )

    with tab_rev:
        model = report.get("revenue_model") or {}
        scen = model.get("scenarios") or []
        st.markdown("**Planning scenarios — arithmetic on YOUR assumptions**")
        df = pd.DataFrame(
            [
                {
                    "scenario": s.get("label"),
                    "display $/mo": s.get("monthly_display"),
                    "affiliate $/mo": s.get("monthly_affiliate"),
                    "total $/mo": s.get("monthly_total"),
                    "total $/yr": s.get("annual_total"),
                }
                for s in scen
            ]
        )
        df_table(df)
        for s in scen:
            if s.get("formula"):
                st.caption(f"{s['label']}: {s['formula']}")
        st.warning(str((model.get("assumptions") or {}).get("disclaimer", "")))

    with tab_aff:
        st.markdown(
            f"**Coverage:** {aff.get('pages_with_affiliate_links', 0)}/{(report.get('basis') or {}).get('pages_analyzed', 0)} "
            f"pages ({aff.get('coverage_pct', 0)}%) carry affiliate links."
        )
        networks = pd.DataFrame(
            [{"network": k, "links": v} for k, v in (aff.get("networks") or {}).items()]
        )
        if len(networks):
            df_table(networks)
        else:
            st.write("No affiliate networks detected in the crawled HTML.")
        rel = aff.get("rel_hygiene") or {}
        c1, c2 = st.columns(2)
        c1.metric("rel=sponsored", rel.get("sponsored", 0))
        c2.metric("rel=nofollow", rel.get("nofollow", 0))
        st.markdown(
            f"**{rel.get('dofollow', 0)} plain dofollow** affiliate links — "
            "these should get `rel=\"sponsored nofollow\"`."
        )
        missing = aff.get("pages_missing_disclosure") or []
        if missing:
            with st.expander(f"{len(missing)} money pages without a disclosure"):
                st.markdown("\n".join(f"`{u}`" for u in missing))

    with tab_ads:
        ads = report.get("ads") or {}
        detected = pd.DataFrame(
            [{"ad network": k, "pages present": v} for k, v in (ads.get("networks_detected") or {}).items()]
        )
        if len(detected):
            df_table(detected)
        else:
            st.write("No ad-network signatures found in the HTML (or the site is intentionally ad-free).")
        trust = ads.get("adsense_readiness") or {}
        c1, c2, c3 = st.columns(3)
        c1.metric("About page", "present ✓" if trust.get("about") else "MISSING")
        c2.metric("Contact page", "present ✓" if trust.get("contact") else "MISSING")
        c3.metric("Privacy policy", "present ✓" if trust.get("privacy") else "MISSING")
        cap = report.get("capture") or {}
        st.caption(f"Email capture on {cap.get('email_capture_pages', 0)} pages · mailto CTAs on {cap.get('mailto_pages', 0)} pages · {cap.get('forms_total', 0)} forms total")

    with tab_score:
        df = pd.DataFrame(
            [
                {"check": b["check"], "points": b["points"], "max": b["max"], "evidence": b["note"]}
                for b in report.get("score_breakdown") or []
            ]
        )
        df_table(df)
        st.caption(" · ".join(str(n) for n in report.get("notes") or []))

    with tab_recs:
        recs = report.get("recommendations") or []
        st.markdown(severity_line(recs, "priority"), unsafe_allow_html=True)
        for r in recs:
            with st.expander(f"[{r['priority']}] {r['title']}"):
                st.markdown(f"**Why:** {r['why']}")
                st.markdown(f"**How:** {r['how']}")
                if r.get("evidence"):
                    st.caption(f"Evidence: {r['evidence']}")

    if st.button("Download monetization report (HTML)"):
        f = save_monetization_report(report, pid, audit["id"])
        with open(f["path"], "rb") as fh:
            st.download_button("Download report", data=fh.read(), file_name=f["name"], mime="text/html")
