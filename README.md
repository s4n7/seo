# SEO Studio — private, API-free SEO research (Streamlit app)

A self-contained SEO research toolkit you can host for free on
**Streamlit Community Cloud** (or run locally): **no cloud database, no
accounts/login, no third-party APIs, no AI services.**

The analysis core (crawler, audit, keywords, monetization, optimizer,
planner, reports) is pure Python standard library. The UI is a Streamlit
app. Everything is deterministic and computed from pages you crawl; every
estimate is labeled as a heuristic, never presented as measured data.

## Quick start (local)

```bash
pip install -r requirements.txt      # streamlit + pandas, one time
streamlit run streamlit_app.py       # dashboard → http://localhost:8501
```

Prefer the terminal? The CLI works on the standard library alone:

```bash
python3 -m seo_studio serve                                      # same dashboard
python3 -m seo_studio projects add --name "My site" --url https://example.com
python3 -m seo_studio audit https://example.com --max-pages 30 --project "My site"
python3 -m seo_studio monetize --project "My site" --sessions 20000
python3 -m seo_studio keywords "electric bikes, bike maintenance" --project "My site"
python3 -m seo_studio optimize draft.md --keyword "fix a flat tire" --save
python3 -m seo_studio plan "electric bikes, commuting" --project "My site"
```

## Deploy on Streamlit Community Cloud (free)

1. **Push this repo to GitHub** (upload the ZIP contents as a repository —
   see “Packaging” below, or `git init && git add . && git commit -m "SEO Studio" && git remote add origin … && git push`).
   A public or private repo both work.
2. Go to **[share.streamlit.io](https://share.streamlit.io)** and sign in
   with GitHub.
3. **New app** → pick the repo → branch `main` → main file path
   **`streamlit_app.py`** → **Deploy**.
4. Streamlit installs `requirements.txt` automatically; the app appears at
   `https://<your-app>.streamlit.app` in about a minute.

Notes for cloud hosting:

- **Data is ephemeral on the free tier.** The SQLite database lives in the
  container and is wiped when Streamlit redeploys/restarts. Use
  **💾 Reports & data → Create backup file** to download the database and
  **Restore** to upload it back after a restart (or run the app locally,
  where `data/` is permanent).
- Keep crawls polite: the default 25-page cap, 0.25s delay and robots.txt
  obedience are built in; don't raise `max_pages` to thousands on shared
  hosting.
- `SEO_STUDIO_HOME` (optional) relocates the data directory.

> Prefer Vercel/Netlify instead? This app is Python + Streamlit, so those
> Node-only hosts don't fit — Streamlit Cloud (above) is the supported
> hosting, or run it on any box with `streamlit run streamlit_app.py`.

## What it does

| Feature | How it works without any API |
| --- | --- |
| **Website SEO audit** | Own robots.txt-respecting crawler (0.25s politeness delay, same-site only). Technical + on-page + content + structure checks, transparent weighted score (30/25/25/20), full methodology shown with every result. |
| **Opportunities** | Deterministic rules over the measured crawl data: quick wins, thin pages, under-linked pages, snippet rewrites, structured-data gaps — every item cites its evidence. |
| **Keyword research** | Seed expansion (modifiers/questions/comparisons), mining of phrases that actually occur in your crawled pages, rule-based intent classification, a clearly labeled difficulty heuristic. |
| **Monetization research** | Affiliate links & networks detected in your HTML, rel=sponsored hygiene, FTC-style disclosure compliance, ad-network signatures, trust-page readiness, email capture, commerce schema — plus a revenue planning model on assumptions *you* edit. |
| **Article optimizer** | Deterministic on-page analysis of markdown drafts (title, headings, keyword placement/density, readability, links, images, meta description). Generates a meta description + title variants from your own text. Saves articles to the database. |
| **Content planner** | Topic clusters (pillar + supporting) from seeds or keyword research, dated calendar starting next Monday, stage tracking, CSV export. |
| **Projects** | Local grouping for audits, keywords, plans, articles — stored in one SQLite file. |
| **Reports** | Self-contained HTML (inline CSS, printable to PDF), CSV and JSON — downloadable in-app and kept in `data/reports/`. |

## Why some numbers are intentionally missing

Search volume, CPC, and live rankings **cannot be known without a search
API** — so this tool never shows them instead of fabricating them. Difficulty
is labeled "heuristic", readability is labeled "Flesch estimate", response
time is labeled "measured from this machine". Measured vs estimated is
always stated.

## Where your data lives

Everything is local:

- `data/seostudio.db` — one SQLite file (projects, audits, keywords, articles, plans, reports)
- `data/reports/` — generated HTML/CSV/JSON report files

Move or back up the `data/` folder and you have your whole workspace.
Set `SEO_STUDIO_HOME` to relocate it. On Streamlit Cloud, download/upload
backups from the **💾 Reports & data** page (the container filesystem is
ephemeral).

## Privacy model

- No login, no cookies, no telemetry, no outbound requests except crawling
  the site you explicitly audit.
- The crawler identifies itself (`SEOStudio/1.1`), obeys robots.txt
  including Crawl-delay, never executes JavaScript and never submits forms.
- Only links on the same host are followed.

## Tests

```bash
python3 -m unittest discover -s tests -t .
```

Covers text analysis, keyword engine, monetization detection, optimizer,
scoring, database round-trips, a full end-to-end crawl+audit+report run
against a local fixture website, and Streamlit UI tests (AppTest) that walk
every page — the UI tests are skipped automatically when streamlit is not
installed.

## Project structure

```
streamlit_app.py          # Streamlit entry point (deploy this file)
requirements.txt          # streamlit + pandas
.streamlit/config.toml    # theme & server settings
seo_studio/               # analysis core (stdlib only) + ui/ (Streamlit)
  audit.py crawler.py keywords.py monetize.py optimizer.py
  planner.py reports.py text.py db.py __main__.py     # CLI
  ui/                    # Streamlit pages (overview, audit, keywords, …)
tests/                    # unittest suite + offline fixture website
data/                     # created at runtime, gitignored
```
