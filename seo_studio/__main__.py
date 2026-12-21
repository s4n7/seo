"""Command line entry point + interactive menu.

Usage:
  python3 -m seo_studio                    → interactive menu
  python3 -m seo_studio serve              → Streamlit dashboard (http://localhost:8501)
  python3 -m seo_studio audit <url>        → run an audit and write reports
  python3 -m seo_studio keywords "a, b"    → keyword research
  python3 -m seo_studio monetize           → monetization research (needs an audit)
  python3 -m seo_studio optimize file.md   → article optimizer
  python3 -m seo_studio plan "a, b"        → content plan (add --project)
  python3 -m seo_studio projects list|add

The Streamlit dashboard needs `pip install -r requirements.txt` once; every
analysis command works on the Python standard library alone.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys

from . import APP_NAME, __version__, db
from .audit import run_audit, issue_counts_by_severity
from . import reports as R
from .keywords import research as keyword_research
from .monetize import analyze_monetization
from .optimizer import analyze_article
from .opportunities import build_opportunities
from .planner import build_plan


def _print_header(title: str) -> None:
    print(f"\n=== {title} ===")


def cmd_serve(args: argparse.Namespace) -> None:
    """Launch the Streamlit dashboard (seo_studio.ui)."""
    try:
        import streamlit  # noqa: F401 — availability check
    except ImportError:
        print("The Streamlit dashboard needs the streamlit package (one-time install):")
        print("    pip install -r requirements.txt")
        print("The CLI below keeps working with the Python standard library alone.")
        sys.exit(2)

    app = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "streamlit_app.py")
    cmd = [sys.executable, "-m", "streamlit", "run", app,
           "--server.port", str(args.port),
           "--browser.gatherUsageStats", "false"]
    if args.no_browser:
        cmd += ["--server.headless", "true"]
    print(f"{APP_NAME} dashboard → http://localhost:{args.port}  (Ctrl+C to stop)")
    raise SystemExit(subprocess.call(cmd, cwd=os.path.dirname(app)))


def cmd_audit(args: argparse.Namespace) -> None:
    target = args.url if args.url.startswith("http") else "https://" + args.url
    project_id = _resolve_project(args.project)
    _print_header(f"SEO audit — {target}")
    print(f"Crawling up to {args.max_pages} pages (robots.txt respected, 0.25s politeness delay)…\n")

    def progress(done: int, total: int, msg: str) -> None:
        sys.stdout.write(f"\r  [{done}/{total}] {msg[:70]:<70}")
        sys.stdout.flush()

    report = run_audit(target, max_pages=args.max_pages, on_progress=progress)
    print()
    if report.get("error"):
        print(f"FAILED: {report['error']}")
        sys.exit(1)

    audit_id = db.create_audit(project_id, target, args.max_pages)
    db.complete_audit(audit_id, report, float(report["overall_score"]), str(report["grade"]))

    print(f"\nScore: {report['overall_score']}/100 (grade {report['grade']})")
    for cat, sc in (report.get("category_scores") or {}).items():
        print(f"  {cat:12} {sc:5.1f}/100")
    counts = issue_counts_by_severity(report)
    print(f"Issues: {counts['high']} critical / {counts['medium']} warnings / {counts['low']} minor")
    print(f"Pages crawled: {report['stats']['pages_crawled']}  skipped: {report['stats']['pages_skipped']}")

    opps = build_opportunities(report)
    if opps:
        print(f"\nTop opportunities:")
        for o in opps[:5]:
            print(f"  [{o['priority']:6}] {o['title']}")

    files = R.save_audit_report(report, project_id, audit_id)
    print("\nReports written:")
    for f in files:
        print(f"  {f['path']}")


def cmd_keywords(args: argparse.Namespace) -> None:
    project_id = _resolve_project(args.project)
    seeds = [s.strip() for s in (args.seeds or "").split(",") if s.strip()]
    pages = []
    if args.mine:
        for a in db.list_audits(project_id, limit=20):
            if a["status"] == "completed":
                pages = db.get_audit(a["id"])["data"].get("pages") or []
                break
        if not pages:
            print("No completed audit found — mining needs crawled pages. Run an audit first (or pass seeds).")
    result = keyword_research(seeds=seeds or None, pages=pages or None)
    db.save_keyword_set(project_id, ", ".join(seeds) or "corpus mining", "cli", result)
    _print_header(f"Keyword research — {result['count']} phrases")
    print(f"{result['methodology']}\n")
    print(f"{'phrase':44} {'intent':14} {'diff':4} {'opp':4}  in-pages")
    for kw in result["keywords"]:
        cf = kw["corpus_frequency"]
        print(f"{kw['phrase'][:43]:44} {kw['intent']:14} {kw['difficulty_est']:<4} {kw['opportunity']:<4.0f}  {cf if cf else '—'}")
    files = R.save_keyword_report(result, project_id)
    print(f"\nReport: {files['path']}")


def cmd_monetize(args: argparse.Namespace) -> None:
    project_id = _resolve_project(args.project)
    audit = None
    for a in db.list_audits(project_id, limit=20):
        if a["status"] == "completed":
            audit = db.get_audit(a["id"])
            break
    if not audit:
        print("No completed audit found. Run an audit first: python3 -m seo_studio audit <url> [--project NAME]")
        sys.exit(1)

    inputs: dict = {}
    if args.sessions:
        inputs["monthly_sessions"] = args.sessions
    report = analyze_monetization(audit["data"], inputs)
    db.save_monetization_report(project_id, audit["id"], inputs, report)

    _print_header(f"Monetization research — score {report['monetization_score']}/100")
    aff = report["affiliate"]
    print(f"Affiliate: {aff['total_affiliate_links']} links on {aff['pages_with_affiliate_links']} pages "
          f"({aff['coverage_pct']}%), networks: {', '.join(aff['networks']) or 'none'}")
    print(f"Disclosures on {aff['pages_with_disclosure']}/{aff['pages_with_affiliate_links']} money pages")
    print(f"Ad networks: {', '.join(report['ads']['networks_detected']) or 'none'}")
    print(f"Trust pages: {report['ads']['adsense_readiness']}")
    if args.sessions:
        for s in report["revenue_model"]["scenarios"]:
            if s.get("monthly_total") is not None:
                print(f"  {s['label']:12}: ${s['monthly_total']:,}/mo  (${s['annual_total']:,}/yr)")
    else:
        print("Revenue model: re-run with --sessions N to compute scenarios.")
    for rec in report["recommendations"][:5]:
        print(f"  [{rec['priority']:6}] {rec['title']}")
    f = R.save_monetization_report(report, project_id, audit["id"])
    print(f"\nReport: {f['path']}")


def cmd_optimize(args: argparse.Namespace) -> None:
    if not os.path.isfile(args.file):
        print(f"File not found: {args.file}")
        sys.exit(1)
    with open(args.file, encoding="utf-8") as fh:
        content = fh.read()
    title = args.title or os.path.splitext(os.path.basename(args.file))[0].replace("-", " ").title()
    analysis = analyze_article(title, content, args.keyword or "")
    _print_header(f"Article optimizer — {analysis['word_count']} words, score {analysis['score']}/100 ({analysis['grade']})")
    for c in analysis["checks"]:
        mark = "✔" if c["passed"] else "✘"
        print(f"  {mark} {c['check']:38} {c['detail']}")
    if analysis["suggestions"]:
        print("\nSuggestions:")
        for s in analysis["suggestions"]:
            print(f"  [{s['severity']:6}] {s['title']} — {s['how']}")
    print(f"\nSuggested meta description:\n  {analysis['generated_meta_desc']}")
    if analysis["title_variants"]:
        print("Title variants:")
        for t in analysis["title_variants"]:
            print(f"  {t}")
    if args.save:
        from .optimizer import optimize_and_save

        project_id = _resolve_project(args.project)
        aid, _ = optimize_and_save(project_id, title, content, args.keyword or "",
                                   str(analysis["generated_meta_desc"]))
        print(f"\nSaved as article #{aid}.")


def cmd_plan(args: argparse.Namespace) -> None:
    project_id = _resolve_project(args.project)
    if not project_id:
        print("A project is required: --project NAME (create one with `projects add`)")
        sys.exit(1)
    seeds = [s.strip() for s in (args.seeds or "").split(",") if s.strip()]
    if not seeds:
        print("Pass seed topics: plan \"topic one, topic two\"")
        sys.exit(1)
    items = build_plan(project_id, seed_keywords=seeds)
    _print_header(f"Content plan — {len(items)} items in {len({i['cluster'] for i in items})} clusters")
    current = None
    for it in items:
        if it["cluster"] != current:
            current = it["cluster"]
            print(f"\n■ {current}")
        kind = "PILLAR " if it["item_type"] == "pillar" else "support"
        print(f"  {it['due_date']}  {kind}  {it['title']}")
    f = R.save_plan_csv(project_id)
    print(f"\nCSV: {f['path']}")


def cmd_projects(args: argparse.Namespace) -> None:
    if args.action == "add":
        if not (args.name and args.url):
            print("Usage: projects add --name NAME --url URL")
            sys.exit(1)
        p = db.create_project(args.name, args.url, args.notes or "")
        print(f"Created project #{p['id']}: {p['name']} → {p['url']}")
        return
    _print_header("Projects")
    for p in db.list_projects():
        print(f"  #{p['id']:3} {p['name']:28} {p['url']}")


def _resolve_project(name_or_id: str | None):
    if not name_or_id:
        return None
    if name_or_id.isdigit():
        return int(name_or_id)
    for p in db.list_projects():
        if p["name"].lower() == name_or_id.lower():
            return p["id"]
    return None


# ── interactive menu ─────────────────────────────────────────────────────────

def menu() -> None:
    db.init_db()
    print(f"{APP_NAME} v{__version__} — private, API-free SEO research (stdlib core + Streamlit UI)")
    print(f"Data directory: {db.data_home()}\n")
    while True:
        print("1) Open the Streamlit dashboard (recommended)")
        print("2) Run a website SEO audit")
        print("3) Keyword research")
        print("4) Monetization research")
        print("5) Optimize an article file")
        print("6) Build a content plan")
        print("7) List projects")
        print("0) Exit")
        choice = input("> ").strip()
        try:
            if choice == "0":
                return
            elif choice == "1":
                run_cli(["serve"])
            elif choice == "2":
                run_cli(["audit", input("Target URL: ").strip()])
            elif choice == "3":
                run_cli(["keywords", input("Seed keywords (comma separated): ").strip()])
            elif choice == "4":
                run_cli(["monetize"])
            elif choice == "5":
                run_cli(["optimize", input("Article file (.md/.txt): ").strip()])
            elif choice == "6":
                run_cli(["plan", input("Seed topics (comma separated): ").strip(), "--project", input("Project name or id: ").strip()])
            elif choice == "7":
                run_cli(["projects", "list"])
        except KeyboardInterrupt:
            print()
        except SystemExit:
            pass


def run_cli(argv: list) -> None:
    parser = argparse.ArgumentParser(prog="seo_studio", description=f"{APP_NAME} — local, API-free SEO toolkit")
    parser.add_argument("--version", action="version", version=f"{APP_NAME} {__version__}")
    sub = parser.add_subparsers(dest="command")

    p = sub.add_parser("serve", help="open the local dashboard")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--no-browser", action="store_true")
    p.set_defaults(func=cmd_serve)

    p = sub.add_parser("audit", help="crawl + audit a site, write reports")
    p.add_argument("url")
    p.add_argument("--max-pages", type=int, default=25)
    p.add_argument("--project", default=None, help="project name or id")
    p.set_defaults(func=cmd_audit)

    p = sub.add_parser("keywords", help="deterministic keyword research")
    p.add_argument("seeds", nargs="?", default="")
    p.add_argument("--mine", action="store_true", help="mine phrases from the latest audit crawl")
    p.add_argument("--project", default=None)
    p.set_defaults(func=cmd_keywords)

    p = sub.add_parser("monetize", help="monetization research on the latest audit")
    p.add_argument("--project", default=None)
    p.add_argument("--sessions", type=float, default=None, help="monthly sessions for the revenue model")
    p.set_defaults(func=cmd_monetize)

    p = sub.add_parser("optimize", help="analyze an article file")
    p.add_argument("file")
    p.add_argument("--title", default=None)
    p.add_argument("--keyword", default=None)
    p.add_argument("--save", action="store_true")
    p.add_argument("--project", default=None)
    p.set_defaults(func=cmd_optimize)

    p = sub.add_parser("plan", help="build a topic-cluster content plan")
    p.add_argument("seeds", nargs="?", default="")
    p.add_argument("--project", default=None)
    p.set_defaults(func=cmd_plan)

    p = sub.add_parser("projects", help="manage projects")
    p.add_argument("action", nargs="?", default="list", choices=["list", "add"])
    p.add_argument("--name", default=None)
    p.add_argument("--url", default=None)
    p.add_argument("--notes", default=None)
    p.set_defaults(func=cmd_projects)

    db.init_db()
    args = parser.parse_args(argv)
    if not argv:
        menu()
        return
    if getattr(args, "func", None) is None:
        parser.print_help()
        return
    args.func(args)


def main() -> None:
    run_cli(sys.argv[1:])


if __name__ == "__main__":
    main()
