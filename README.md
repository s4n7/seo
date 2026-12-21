# SEO Intelligence Platform

AI-powered **White-Hat SEO Intelligence & Monetization Platform** — GLM for analysis and recommendations, authorized data providers for measurable metrics, and a strict "never fabricate data" policy throughout.

## Features (6 integrated engines)

| Engine | What it does |
| --- | --- |
| **Website SEO Audit** | SSRF-protected crawler (robots.txt respected), 60+ technical/on-page checks, Core Web Vitals via PageSpeed Insights (field vs lab data distinguished), structured-data validation, near-duplicate & orphan detection, transparent weighted 0–100 diagnostic score with renormalization for unmeasured categories |
| **SEO Opportunity Finder** | Google Search Console OAuth + sync; ranking positions 5–20 and 3–10, low-CTR pages (labeled benchmark estimates), declining impressions/clicks, keyword gaps, multi-keyword pages, cannibalization (never merges without intent check), 0–100 opportunity score |
| **Keyword Research** | GLM keyword ideas (labeled) + real volume/CPC/difficulty from DataForSEO or Google Ads Keyword Planner; intent classification, filters (highest CPC, long-tail, questions…), deterministic + AI clustering |
| **Monetization Intelligence** | CPC/CPM/RPM kept strictly distinct (advertiser vs publisher side), commercial keyword discovery across 10 industries, multi-country comparisons (US/GB/CA/AU/IN/NP…), actual AdSense revenue/RPM via authorized reporting — indicators, never fabricated income |
| **AI Article Optimizer** | Paste/DOCX/PDF/TXT/MD/URL input, 7-category weighted scoring (stuffing penalized), 9 improvement modes, accept/reject per suggestion, side-by-side diffs, final SEO package (metadata, slug, FAQs, alt text, links, OG tags) |
| **Content Planner & Reporting** | Topic clusters, content ideas, editorial workflow (8 statuses with validated transitions), cannibalization guard before keyword assignment; PDF/CSV/JSON reports with full provenance and historical audit comparison |

## Technology stack

- **Frontend**: Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS, shadcn-style components, Lucide icons, Recharts
- **Backend**: Next.js API routes, modular service architecture, persistent Postgres-backed job queue with Vercel-Cron worker
- **Database**: Supabase PostgreSQL, Auth, RLS on every table (user isolation verified by tests), 20 tables
- **AI**: GLM (configurable model/endpoint), 9 specialized agents, Zod-validated structured JSON, per-user caching, prompt-injection hardening
- **Security**: SSRF guard (DNS-validated, redirect re-validated, size/timeout/concurrency limits), AES-256-GCM token encryption, DB-backed rate limiting, audit logging, CSRF origin checks, file magic-byte validation

## Project structure

```
src/
  app/                  # pages (dashboard, audit, opportunities, keywords, monetization,
                        #   article-optimizer, content-planner, reports, projects,
                        #   integrations, settings) + ~28 API routes + auth
  components/           # ui/, layout/, shared/, charts/
  lib/
    ai/                 # GLM client, agents, prompts (versioned), Zod schemas, orchestration
    seo/                # crawler (SSRF-safe), technical/on-page/content analysis, scoring
    opportunities/      # GSC detection, CTR benchmarks, scoring
    keywords/           # engine, intent, clustering, scoring, persistence
    monetization/       # CPC/CPM/RPM definitions, publisher summaries
    articles/           # extraction (docx/pdf/txt/md), analysis, optimization
    integrations/       # GSC, GA4, PageSpeed, Google Ads, keyword/SERP providers, AdSense
    reporting/          # report builders + PDF/CSV/JSON exporters
    queue/              # job enqueue, worker (claim/retry/recover), handlers
    security/           # SSRF, rate limit, file validation, crypto, CSRF
  types/                # domain + database typings
supabase/migrations/    # 9 migration files (RLS, indexes, queue RPCs, storage)
tests/                  # unit (11), integration (4), security, e2e (Playwright)
scripts/                # validate-migrations.mjs (PGlite-based DB verification)
```

## Quick start

```bash
unzip seo-intelligence-platform.zip && cd seo-intelligence-platform
npm install
cp .env.example .env.local       # fill in Supabase + optional integrations
npm run dev                      # http://localhost:3000
```

Apply the database migrations (see DEPLOYMENT.md §Local Setup), then register an account.

## Verification (what was actually run)

- ✅ `npm run typecheck` — clean
- ✅ `npm run lint` — zero warnings/errors
- ✅ `npm test` — **153 tests passing** (unit + integration + security)
- ✅ `npm run build` — production build succeeds (17 pages, all API routes)
- ✅ `npm run db:validate` — all migrations + RLS user isolation + job-queue RPCs verified against embedded real PostgreSQL (PGlite)
- ℹ️ Playwright e2e specs are included (`tests/e2e/`) but require a configured Supabase project + test user (see `tests/e2e/README.md`); they skip automatically when not configured.

## Required & optional integrations

Required: **Supabase** (URL + anon key + service role key — apply `supabase/migrations/` first; the app detects unapplied migrations and shows a setup banner). Optional (features degrade honestly, showing "unavailable" instead of fake data): **GLM** (AI analysis), **Google Search Console** (opportunities), **PageSpeed Insights** (CWV), **Google Ads** (Keyword Planner volume/CPC), **keyword provider** (DataForSEO), **SERP provider** (SerpAPI), **AdSense** (publisher revenue), **GA4**. All env vars are documented in `.env.example`.

### AI: optional, and your key never enters the build

- **Without any AI config** the whole platform still works — audits, scoring, keyword research (deterministic ideas), planner and reports run in deterministic mode; AI-only features are labeled "unavailable", never stubbed.
- `GLM_API_KEY` is a **server-only** env var (runtime API routes), never compiled into the bundle or sent to the browser.
- **Fully standalone, zero-key option:** set `GLM_BASE_URL` to any local OpenAI-compatible server (Ollama: `http://localhost:11434/v1`, LM Studio, vLLM) and `GLM_MODEL` to a local model — the app runs keyless and offline. There is deliberately no "auto-discovered free API endpoint" feature: any key embedded in a downloadable app leaks to every user, so the honest options are your own key, your own local model, or no AI.

## White-hat policy

No keyword stuffing (penalized by the article scorer), no cloaking, no PBNs, no doorway pages, no misleading structured data, no scraped content. Recommendations follow Google Search Essentials; AI output is fact-check required and always labeled.
