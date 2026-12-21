"""Report generation: self-contained HTML (printable to PDF), CSV and JSON.

Files are written to <data>/reports/ and registered in the database.
The HTML uses inline CSS only — one file, no dependencies, no build step.
"""

from __future__ import annotations

import csv
import html as html_mod
import io
import json
import os
import time
from datetime import datetime
from typing import Dict, List, Optional

from . import db, APP_NAME, __version__
from .opportunities import build_opportunities

CSS = """
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { font: 15px/1.55 -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
       margin: 0; background: #f6f7f9; color: #1a2233; }
.wrap { max-width: 980px; margin: 0 auto; padding: 24px 16px 64px; }
header.top { border-bottom: 4px solid #2456e6; padding: 20px 0 16px; margin-bottom: 24px; }
h1 { font-size: clamp(22px, 4vw, 32px); margin: 0 0 4px; }
.sub { color: #5a6478; font-size: 13px; }
h2 { font-size: 21px; margin: 34px 0 10px; border-bottom: 1px solid #dde2ea; padding-bottom: 6px; }
h3 { font-size: 16px; margin: 22px 0 8px; }
.score-hero { display: flex; flex-wrap: wrap; gap: 12px; margin: 18px 0; }
.score-card { flex: 1 1 150px; background: #fff; border: 1px solid #e2e6ee; border-radius: 10px;
              padding: 14px 16px; box-shadow: 0 1px 2px rgba(20,30,60,.05); }
.score-num { font-size: 30px; font-weight: 700; }
.score-lbl { font-size: 12px; color: #5a6478; text-transform: uppercase; letter-spacing: .4px; }
table { width: 100%; border-collapse: collapse; background: #fff; font-size: 13.5px; }
th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e8ecf2; vertical-align: top; }
th { background: #f0f3f8; font-size: 12px; text-transform: uppercase; letter-spacing: .4px; color: #46506a; }
.tbl-scroll { overflow-x: auto; margin: 10px 0 4px; border: 1px solid #e2e6ee; border-radius: 8px; }
.pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; }
.p-high { background: #fdecec; color: #b02a2a; } .p-medium { background: #fff4e0; color: #9a6100; }
.p-low { background: #e8f1ff; color: #2456e6; } .p-pass { background: #e7f7ed; color: #177245; }
.ok { color: #177245; font-weight: 600; } .bad { color: #b02a2a; font-weight: 600; }
.note { background: #fffbe8; border: 1px solid #f0e2a8; padding: 10px 12px; border-radius: 8px; font-size: 13px; }
code { background: #eef1f6; padding: 1px 5px; border-radius: 4px; font-size: 12.5px; word-break: break-all; }
.grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; }
.box { background: #fff; border: 1px solid #e2e6ee; border-radius: 10px; padding: 14px 16px; }
li { margin: 4px 0; }
footer { margin-top: 40px; color: #7a8298; font-size: 12px; border-top: 1px solid #e2e6ee; padding-top: 12px; }
@media print { body { background: #fff; } .score-card, .box, table { box-shadow: none; } }
"""

GRADE_COLOR = {"A": "#177245", "B": "#3d8f4f", "C": "#b8860b", "D": "#c05e00", "F": "#b02a2a"}


def _esc(v: object) -> str:
    return html_mod.escape(str(v if v is not None else ""))


def _pill(sev: str) -> str:
    return f'<span class="pill p-{_esc(sev)}">{_esc(sev)}</span>'


def _ts(t: object) -> str:
    try:
        return datetime.fromtimestamp(float(t)).strftime("%Y-%m-%d %H:%M")
    except (TypeError, ValueError):
        return "—"


def _score_pills(category_scores: Dict[str, float]) -> str:
    from .audit import CATEGORIES

    rows = "".join(
        f"<tr><td><b>{_esc(CATEGORIES[c]['label'])}</b></td><td>{float(v):.1f} / 100 "
        f"<span style='color:#8a92a6'>(weight {int(float(CATEGORIES[c]['weight']) * 100)}%)</span></td></tr>"
        for c, v in category_scores.items()
    )
    return f"<div class='tbl-scroll'><table>{rows}</table></div>"


def _audit_html(audit: Dict[str, object]) -> str:
    pages: List[Dict[str, object]] = audit.get("pages") or []  # type: ignore[assignment]
    stats: Dict[str, object] = audit.get("stats") or {}  # type: ignore[assignment]
    grade = str(audit.get("grade") or "—")
    score = float(audit.get("overall_score") or 0.0)

    opps = build_opportunities(audit)

    sev = {"high": 0, "medium": 0, "low": 0}
    for iss in (audit.get("page_issues") or {}).values():  # type: ignore[union-attr]
        for i in iss:
            sev[str(i["severity"])] += 1
    for i in audit.get("site_issues") or []:  # type: ignore[union-attr]
        sev[str(i["severity"])] += 1

    page_rows = ""
    for p in pages:
        issues = p.get("issues") or []
        s = p.get("score") or {}
        st = p.get("stats") or {}
        wc = int((st.get("word_count") if isinstance(st, dict) else 0) or 0)  # type: ignore[union-attr]
        top_issue = next((f"{i['severity']}: {i['title']}" for i in sorted(issues, key=lambda x: {"high": 0, "medium": 1, "low": 2}[str(x["severity"])])), "none")
        page_rows += (
            f"<tr><td><code>{_esc(p['url'])}</code></td>"
            f"<td>{float(s.get('overall', 0)):.0f}</td>"
            f"<td>{_esc(_ts_title(p))}</td>"
            f"<td>{wc}</td>"
            f"<td>{_esc(top_issue)}</td></tr>"
        )

    site_issue_rows = ""
    for i in sorted(audit.get("site_issues") or [], key=lambda x: {"high": 0, "medium": 1, "low": 2}[str(x["severity"])]):  # type: ignore[union-attr]
        site_issue_rows += (
            f"<tr><td>{_pill(str(i['severity']))}</td><td><b>{_esc(i['title'])}</b><br>"
            f"<span class='sub'>{_esc(i['detail'])}</span>"
            + (f"<br><code>{_esc(i['evidence'])}</code>" if i.get("evidence") else "")
            + f"</td><td>{_esc(i['recommendation'])}</td></tr>"
        )

    opp_rows = ""
    for o in opps:
        opp_rows += (
            f"<tr><td>{_pill(str(o['priority']))}</td><td><b>{_esc(o['title'])}</b><br>"
            f"<span class='sub'>{_esc(o['description'])}</span></td>"
            f"<td>{_esc(o['recommendation'])}</td>"
            f"<td>impact {_esc(o['impact'])} / effort {_esc(o['effort'])}</td></tr>"
        )

    methodology_rows = ""
    from .audit import CATEGORIES

    for c, meta in CATEGORIES.items():
        checks = "".join(f"<li>{_esc(chk)}</li>" for chk in meta["checks"])  # type: ignore[union-attr]
        methodology_rows += (
            f"<div class='box'><h3>{_esc(meta['label'])} — {int(float(meta['weight']) * 100)}%</h3>"  # type: ignore[arg-type]
            f"<ul>{checks}</ul></div>"
        )

    notes = (
        "<div class='note'><b>How this was measured:</b> every check is deterministic and computed from the crawled HTML. "
        "Readability is a Flesch estimate (syllable heuristic). Response time is the real fetch duration measured from this machine. "
        "No search-engine metrics (volume, rank) are included — they cannot be measured without an API, and this tool does not fabricate them.</div>"
    )

    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SEO audit — {_esc(audit.get('target'))}</title><style>{CSS}</style></head>
<body><div class="wrap">
<header class="top">
  <h1>SEO Audit — {_esc(audit.get('target'))}</h1>
  <div class="sub">{_esc(APP_NAME)} v{_esc(__version__)} · {_esc(_ts(audit.get('completed_at')))} ·
  {int(stats.get('pages_crawled', 0))} pages crawled in {stats.get('crawl_duration_ms', 0)} ms (max {int(audit.get('max_pages', 0))})</div>
</header>

<div class="score-hero">
  <div class="score-card"><div class="score-num" style="color:{GRADE_COLOR.get(grade, '#333')}">{score:.1f} <span style="font-size:20px">{grade}</span></div><div class="score-lbl">Overall score</div></div>
  <div class="score-card"><div class="score-num">{sev['high']}</div><div class="score-lbl">Critical issues</div></div>
  <div class="score-card"><div class="score-num">{sev['medium']}</div><div class="score-lbl">Warnings</div></div>
  <div class="score-card"><div class="score-num">{stats.get('avg_word_count', 0)}</div><div class="score-lbl">Avg words/page</div></div>
  <div class="score-card"><div class="score-num">{int(stats.get('pages_skipped', 0))}</div><div class="score-lbl">Pages skipped</div></div>
</div>

<h2>Category scores</h2>
{_score_pills(audit.get("category_scores") or {})}
{notes}

<h2>Opportunities ({len(opps)})</h2>
<div class="tbl-scroll"><table><tr><th>Priority</th><th>Opportunity</th><th>Recommendation</th><th>Cost/benefit</th></tr>{opp_rows}</table></div>

<h2>Site-level issues ({len(audit.get('site_issues') or [])})</h2>
<div class="tbl-scroll"><table><tr><th>Severity</th><th>Issue</th><th>Fix</th></tr>{site_issue_rows}</table></div>

<h2>Pages ({len(pages)})</h2>
<div class="tbl-scroll"><table>
<tr><th>URL</th><th>Score</th><th>Title</th><th>Words</th><th>Top issue</th></tr>
{page_rows}
</table></div>

<h2>Scoring methodology</h2>
<div class="grid2">{methodology_rows}</div>
<p class="sub">Deductions per issue: high 25, medium 10, low 4. Category score = 100 − average per-page deductions − site-level deductions (clamped 0–100).
Overall = 30% technical + 25% on-page + 25% content + 20% structure.</p>

<footer>{_esc(APP_NAME)} — local, API-free SEO research. Report generated {_esc(datetime.now().strftime('%Y-%m-%d %H:%M'))}.</footer>
</div></body></html>"""


def _ts_title(p: Dict[str, object]) -> str:
    t = str(p.get("title") or "")
    return (t[:55] + "…") if len(t) > 55 else (t or "(no title)")


# ── monetization HTML ────────────────────────────────────────────────────────

def _monetization_html(report: Dict[str, object]) -> str:
    aff = report.get("affiliate") or {}
    ads = report.get("ads") or {}
    cap = report.get("capture") or {}
    model = report.get("revenue_model") or {}
    scen = model.get("scenarios") or []
    breakdown = report.get("score_breakdown") or []
    recs = report.get("recommendations") or []
    basis = report.get("basis") or {}

    nets = aff.get("networks") or {}
    net_html = "".join(f"<li>{_esc(k)} — {int(v)} link(s)</li>" for k, v in nets.items()) or "<li>none detected</li>"
    adnets = ads.get("networks_detected") or {}
    ad_html = "".join(f"<li>{_esc(k)} — on {int(v)} page(s)</li>" for k, v in adnets.items()) or "<li>none detected</li>"

    scen_rows = "".join(
        f"<tr><td><b>{_esc(s['label'])}</b></td>"
        + (f"<td>${int(s['monthly_display']):,}</td><td>${int(s['monthly_affiliate']):,}</td><td><b>${int(s['monthly_total']):,}</b>/mo · ${int(s['annual_total']):,}/yr</td>"
           if s.get("monthly_total") is not None else f"<td colspan='3'>{_esc(s.get('note') or '—')}</td>")
        + f"</tr><tr><td colspan='4' class='sub' style='padding-top:0'>{_esc(s.get('formula') or '')}</td></tr>"
        for s in scen
    )

    brk_rows = "".join(
        f"<tr><td>{_esc(b['check'])}</td><td>{float(b['points']):.0f} / {float(b['max']):.0f}</td><td>{_esc(b['note'])}</td></tr>"
        for b in breakdown
    )

    rec_rows = "".join(
        f"<tr><td>{_pill(str(r['priority']))}</td><td><b>{_esc(r['title'])}</b><br><span class='sub'>{_esc(r['why'])}</span></td><td>{_esc(r['how'])}</td></tr>"
        for r in recs
    )

    trust = ads.get("adsense_readiness") or {}
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Monetization research</title><style>{CSS}</style></head>
<body><div class="wrap">
<header class="top"><h1>Monetization Research</h1>
<div class="sub">{_esc(APP_NAME)} v{_esc(__version__)} · basis: {_esc(basis.get('source'))} ({int(basis.get('pages_analyzed') or 0)} pages) · {_esc(datetime.now().strftime('%Y-%m-%d %H:%M'))}</div></header>

<div class="score-hero">
  <div class="score-card"><div class="score-num">{float(report.get('monetization_score') or 0):.0f}</div><div class="score-lbl">Monetization score /100</div></div>
  <div class="score-card"><div class="score-num">{int(aff.get('pages_with_affiliate_links') or 0)}</div><div class="score-lbl">Pages with affiliate links</div></div>
  <div class="score-card"><div class="score-num">{int(aff.get('total_affiliate_links') or 0)}</div><div class="score-lbl">Affiliate links total</div></div>
  <div class="score-card"><div class="score-num">{int(aff.get('pages_missing_disclosure') and len(aff['pages_missing_disclosure']) or 0)}</div><div class="score-lbl">Money pages w/o disclosure</div></div>
</div>

<div class="note"><b>What is measured vs modeled:</b> all affiliate/ad/coverage numbers above are counted from your crawled HTML.
The revenue scenarios below are arithmetic on the planning assumptions you provided — they are not ad-network payouts.</div>

<h2>Revenue planning model</h2>
<div class="tbl-scroll"><table><tr><th>Scenario</th><th>Display</th><th>Affiliate</th><th>Total</th></tr>{scen_rows}</table></div>
<p class="sub">Assumptions: {json.dumps(model.get("assumptions") or {}, default=str)}</p>

<h2>Affiliate footprint (measured)</h2>
<div class="grid2">
<div class="box"><h3>Networks detected</h3><ul>{net_html}</ul>
<p class="sub">rel hygiene: {int((aff.get('rel_hygiene') or {}).get('sponsored') or 0)} sponsored, {int((aff.get('rel_hygiene') or {}).get('nofollow') or 0)} nofollow, {int((aff.get('rel_hygiene') or {}).get('dofollow') or 0)} plain dofollow</p></div>
<div class="box"><h3>Disclosures</h3><p>{int(aff.get('pages_with_disclosure') or 0)} of {int(aff.get('pages_with_affiliate_links') or 0)} money pages carry an affiliate disclosure.</p></div>
</div>

<h2>Display ads & readiness</h2>
<div class="grid2">
<div class="box"><h3>Ad networks in HTML</h3><ul>{ad_html}</ul></div>
<div class="box"><h3>Trust pages</h3><ul>
<li>about: <span class="{'ok' if trust.get('about') else 'bad'}">{_esc('present' if trust.get('about') else 'MISSING')}</span></li>
<li>contact: <span class="{'ok' if trust.get('contact') else 'bad'}">{_esc('present' if trust.get('contact') else 'MISSING')}</span></li>
<li>privacy: <span class="{'ok' if trust.get('privacy') else 'bad'}">{_esc('present' if trust.get('privacy') else 'MISSING')}</span></li>
</ul></div>
</div>

<h2>Score breakdown</h2>
<div class="tbl-scroll"><table><tr><th>Check</th><th>Points</th><th>Evidence</th></tr>{brk_rows}</table></div>

<h2>Recommendations ({len(recs)})</h2>
<div class="tbl-scroll"><table><tr><th>Priority</th><th>Recommendation</th><th>How</th></tr>{rec_rows}</table></div>

<footer>{_esc(APP_NAME)} — local, API-free monetization research. Generated {_esc(datetime.now().strftime('%Y-%m-%d %H:%M'))}.</footer>
</div></body></html>"""


# ── keyword HTML ─────────────────────────────────────────────────────────────

def _keywords_html(result: Dict[str, object]) -> str:
    kws = result.get("keywords") or []
    rows = ""
    for kw in kws:
        vol = str(kw.get("volume") or "n/a")
        cf = kw.get("corpus_frequency")
        rows += (
            f"<tr><td><b>{_esc(kw['phrase'])}</b></td><td>{_esc(kw['intent'])}</td>"
            f"<td>{_kw_source(kw)}</td>"
            f"<td>{int(kw['difficulty_est'])} <span class='sub'>(heuristic)</span></td>"
            f"<td>{float(kw['opportunity']):.0f}</td>"
            f"<td>{_esc(cf if cf is not None else '—')}</td><td>{_esc(vol)}</td></tr>"
        )
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Keyword research</title><style>{CSS}</style></head>
<body><div class="wrap">
<header class="top"><h1>Keyword Research</h1>
<div class="sub">{_esc(APP_NAME)} v{_esc(__version__)} · {int(result.get('count') or 0)} phrases · sources: {_esc(', '.join(result.get('sources') or []))}</div></header>
<div class="note"><b>Methodology:</b> {_esc(result.get('methodology'))}</div>
<h2>Keywords</h2>
<div class="tbl-scroll"><table>
<tr><th>Phrase</th><th>Intent</th><th>Source</th><th>Difficulty</th><th>Opportunity</th><th>In your pages</th><th>Volume</th></tr>
{rows}
</table></div>
<footer>{_esc(APP_NAME)} — local, API-free keyword research. Generated {_esc(datetime.now().strftime('%Y-%m-%d %H:%M'))}.</footer>
</div></body></html>"""


def _kw_source(kw: Dict[str, object]) -> str:
    s = str(kw.get("source") or "")
    return "seed expansion" if s == "seed expansion" else "mined from your pages"


# ── public API ───────────────────────────────────────────────────────────────

def _unique_path(kind: str, fmt: str) -> str:
    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    return os.path.join(db.reports_dir(), f"{kind}-{ts}.{fmt}")


def save_audit_report(audit: Dict[str, object], project_id: Optional[int], audit_id: Optional[int],
                      formats=("html", "csv", "json")) -> List[Dict[str, object]]:
    out: List[Dict[str, object]] = []
    if "html" in formats:
        path = _unique_path("audit", "html")
        with open(path, "w", encoding="utf-8") as f:
            f.write(_audit_html(audit))
        out.append(_register(project_id, audit_id, "audit", "html", path))
    if "csv" in formats:
        path = _unique_path("audit-pages", "csv")
        with open(path, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["url", "status", "score", "title", "meta_desc", "h1", "word_count",
                        "flesch", "internal_inlinks", "images_no_alt", "issues_high", "issues_medium", "issues_low"])
            for p in audit.get("pages") or []:  # type: ignore[union-attr]
                issues = p.get("issues") or []
                st = p.get("stats") or {}
                w.writerow([
                    p.get("url"), p.get("status"), (p.get("score") or {}).get("overall"),  # type: ignore[union-attr]
                    p.get("title"), p.get("meta_desc"), "; ".join(p.get("h1s") or []),  # type: ignore[union-attr]
                    (st.get("word_count") if isinstance(st, dict) else ""),  # type: ignore[union-attr]
                    ((st.get("readability") or {}).get("flesch_reading_ease") if isinstance(st, dict) else ""),  # type: ignore[union-attr,index]
                    len(p.get("inlinks") or []),
                    sum(1 for im in p.get("images") or [] if not (im.get("alt") or "").strip()),  # type: ignore[union-attr]
                    sum(1 for i in issues if i["severity"] == "high"),
                    sum(1 for i in issues if i["severity"] == "medium"),
                    sum(1 for i in issues if i["severity"] == "low"),
                ])
        out.append(_register(project_id, audit_id, "audit", "csv", path))
    if "json" in formats:
        path = _unique_path("audit", "json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(audit, f, indent=1, default=str)
        out.append(_register(project_id, audit_id, "audit", "json", path))
    return out


def save_monetization_report(report: Dict[str, object], project_id: Optional[int], audit_id: Optional[int]) -> Dict[str, object]:
    path = _unique_path("monetization", "html")
    with open(path, "w", encoding="utf-8") as f:
        f.write(_monetization_html(report))
    return _register(project_id, audit_id, "monetization", "html", path)


def save_keyword_report(result: Dict[str, object], project_id: Optional[int]) -> Dict[str, object]:
    path = _unique_path("keywords", "html")
    with open(path, "w", encoding="utf-8") as f:
        f.write(_keywords_html(result))
    out = [_register(project_id, None, "keywords", "html", path)]
    csv_path = _unique_path("keywords", "csv")
    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["phrase", "source", "intent", "difficulty_heuristic", "opportunity", "corpus_frequency", "volume"])
        for kw in result.get("keywords") or []:
            w.writerow([kw.get("phrase"), kw.get("source"), kw.get("intent"), kw.get("difficulty_est"),
                        kw.get("opportunity"), kw.get("corpus_frequency") or "", "n/a (no API)"])
    out.append(_register(project_id, None, "keywords", "csv", csv_path))
    ret = out[0]
    ret["csv_path"] = csv_path  # extra key for callers that also want the CSV
    return ret


def save_plan_csv(project_id: int) -> Dict[str, object]:
    items = db.list_plan_items(project_id)
    path = _unique_path("content-plan", "csv")
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["cluster", "title", "type", "stage", "due_date", "keywords", "notes"])
        for it in items:
            w.writerow([it["cluster"], it["title"], it["item_type"], it["stage"], it["due_date"],
                        "; ".join(it["keywords"]), it["notes"]])
    return _register(project_id, None, "plan", "csv", path)


def _register(project_id: Optional[int], audit_id: Optional[int], kind: str, fmt: str, path: str) -> Dict[str, object]:
    rid = db.register_report(project_id, audit_id, kind, fmt, path)
    return {"id": rid, "kind": kind, "format": fmt, "path": path, "name": os.path.basename(path)}
