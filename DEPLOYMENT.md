# DEPLOYMENT.md

Complete guide: local setup, GitHub upload, Vercel deployment and background processing.

---

## Local Setup

### 1. Install Node.js

Node.js **18.17+** (20 LTS recommended): https://nodejs.org. Verify:

```bash
node -v   # v18.17.0 or newer
```

### 2. Extract the ZIP

```bash
unzip seo-intelligence-platform.zip
cd seo-intelligence-platform
```

### 3. Install dependencies

```bash
npm install
```

### 4. Configure environment variables

```bash
cp .env.example .env.local
```

Fill in at minimum: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `APP_URL=http://localhost:3000`, `CRON_SECRET`
and `APP_ENCRYPTION_KEY` (two different random strings, e.g. `openssl rand -hex 32`).
Optional integration keys (GLM, Search Console, PageSpeed…) are documented inline
in `.env.example` — each one unlocks a feature; without them the platform runs
in honest "deterministic mode" and shows unavailable metrics instead of fake data.

### 5. Configure Supabase

1. Create a project at https://supabase.com/dashboard (free tier works).
2. Copy **Project URL**, **anon key** and **service_role key** from
   Project Settings → API into `.env.local`.
3. Authentication: Settings → Authentication → Email provider enabled
   (default). For production, set Site URL = your domain and add redirect URLs.

### 6. Run database migrations

Apply every file in `supabase/migrations/` **in filename order**:

**Option A — Supabase CLI (recommended):**
```bash
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

**Option B — SQL editor:** open the Supabase dashboard → SQL Editor and paste
the contents of each migration file (00001 → 00009) in order, running each once.

The migrations create 20 tables, Row Level Security policies on every table,
the signup trigger, and the job-queue RPC functions (`claim_background_jobs`,
`recover_stale_background_jobs`). You can verify them locally without any
database server:

```bash
npm run db:validate   # runs everything against embedded PostgreSQL (PGlite)
```

### 7. Start the application

```bash
npm run dev            # development, http://localhost:3000
# or
npm run build && npm run start
```

Register an account at `/register`, then set up Projects, run audits, and
connect integrations from the **Integrations** page.

**Processing background jobs locally:** the queue lives in Postgres. Either
press **"Run pending jobs now"** on the Settings page, or call the worker:

```bash
curl -X POST http://localhost:3000/api/cron/worker \
  -H "Authorization: Bearer $CRON_SECRET"
```

### Verification commands

```bash
npm run typecheck   # TypeScript, clean
npm run lint        # ESLint, zero warnings
npm test            # 153 unit/integration/security tests
npm run db:validate # migrations + RLS isolation verified on embedded Postgres
npm run build       # production build
npm run test:e2e    # Playwright (needs configured Supabase + test user; see tests/e2e/README.md)
```

---

## Manual GitHub Upload

1. Create a **private** repository on GitHub (the code contains no secrets,
   but the app's architecture and prompts are yours to keep private).
2. Upload the extracted project:
   ```bash
   cd seo-intelligence-platform
   git init
   git add .
   git commit -m "SEO Intelligence Platform"
   git branch -M main
   git remote add origin https://github.com/YOUR_NAME/seo-intelligence-platform.git
   git push -u origin main
   ```
   Or upload the extracted folder through GitHub's web UI ("uploading an existing file").
3. **Verify secrets are excluded.** The included `.gitignore` already excludes
   `.env*`, `.next/`, `node_modules/`, logs and test outputs. Double-check:
   ```bash
   git ls-files | grep -E "\.env"        # should print nothing
   ```

---

## Manual Vercel Deployment

### 1. Import the private GitHub repository

Vercel → Add New → Project → Import your private repo. Vercel auto-detects
Next.js (framework preset, no build overrides needed).

### 2. Configure build settings

- Build command: `next build` (default)
- Output: `.next` (default)
- Node.js version: 20.x (Project Settings → General → Node.js Version)

### 3. Add environment variables

Project Settings → Environment Variables. Add every variable you use from
`.env.example` (Production + Preview). Mandatory ones:

| Variable | Notes |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | public, browser-visible (safe under RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` | **secret** — server-only, used by the cron worker |
| `APP_URL` | `https://your-app.vercel.app` (or your custom domain) |
| `CRON_SECRET` | random string — protects `/api/cron/worker` |
| `APP_ENCRYPTION_KEY` | random string — encrypts stored OAuth tokens |

Optional: `GLM_API_KEY`, `GLM_MODEL`, `GLM_BASE_URL`, Google OAuth credentials,
`GOOGLE_PAGESPEED_API_KEY`, `GOOGLE_ADS_*`, `KEYWORD_PROVIDER*`, `SERP_PROVIDER*`.

For the Google OAuth integrations, add the production redirect URI
`https://your-app.vercel.app/api/integrations/gsc/callback` to the OAuth client
in Google Cloud Console.

### 4. Configure background services

`vercel.json` schedules the worker every 10 minutes:
`/api/cron/worker` authenticated with `Authorization: Bearer $CRON_SECRET`.

- **Vercel Pro**: the included schedule works out of the box (verify in
  Project → Cron Jobs after the first deploy).
- **Vercel Hobby**: only one daily cron is allowed — change the schedule in
  `vercel.json` to e.g. `"0 3 * * *"` and rely on the **Settings → "Run
  pending jobs now"** button (or any external scheduler that POSTs the worker
  URL with the secret: GitHub Actions, cron-job.org, Upstash QStash…).

Each worker run: recovers stale jobs (crashed/timed-out), claims pending jobs
with `FOR UPDATE SKIP LOCKED`, executes them within a ~45s budget and applies
retry backoff (1m/5m/15m, max 3 attempts). Long audits persist progress in
`background_jobs`, so nothing is lost between runs.

### 5. Deploy

Click **Deploy**. First build takes ~2–3 minutes.

### 6. Verify production

- Open `https://your-app.vercel.app` — the landing page renders.
- `/register` → create your account (profile row is auto-created by the
  signup trigger).
- Run a single-page audit (Settings → "Run pending jobs now" if on Hobby).
- Integrations page → **Test connection** on each configured provider.
- Check Vercel → Functions/logs for `/api/cron/worker` invocations.
- Open a report and export it as PDF.

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Could not find the table 'public.audits' in the schema cache` (or the app shows "Database setup required") | The **migrations were not applied** to the Supabase project your env vars point at (or they point at a different project than the one you migrated). Apply `supabase/migrations/00001–00009` in order: `npx supabase link --project-ref YOUR_REF && npx supabase db push`, or paste each file into the Supabase SQL editor. Verify locally anytime with `npm run db:validate`. The app detects this and shows a setup banner with these steps. |
| Login loops / 500s | `NEXT_PUBLIC_SUPABASE_*` missing or mismatched; check Site URL in Supabase Auth settings |
| Audits stay "pending" | Worker not running — press "Run pending jobs now" (Settings) or call `/api/cron/worker` with the secret |
| "encryption key missing" when connecting GSC | set `APP_ENCRYPTION_KEY`, then re-authorize |
| CWV shows "unavailable" | expected without `GOOGLE_PAGESPEED_API_KEY` — not an error |
| Keyword metrics "unavailable" | expected without `KEYWORD_PROVIDER` / Google Ads — never fabricated |
| AI features say "GLM not configured" | optional — set `GLM_API_KEY`, or run fully standalone: `GLM_BASE_URL=http://localhost:11434/v1` + `GLM_MODEL=qwen2.5:7b` with a local Ollama/LM Studio/vLLM server (keyless). Everything else works in deterministic mode |
| Google OAuth `redirect_uri_mismatch` | add `{APP_URL}/api/integrations/gsc/callback` to the OAuth client |

### Is my AI API key exposed in the build?

No. `GLM_API_KEY` (like all non-`NEXT_PUBLIC_*` env vars) is **server-only**: it is
read at runtime inside API routes and never inlined into the JavaScript bundle,
never shipped to the browser, and never written to the repository. On Vercel it
lives only in Project Settings → Environment Variables (mark it **Sensitive**).
For a zero-key setup, run a local OpenAI-compatible model (see the AI row above
or `.env.example`) — the app then needs no cloud AI credentials at all.
