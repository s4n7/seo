# End-to-End Tests

Playwright specs covering the full user workflow (spec §21): registration/login,
project creation, URL audit, issue review, keyword research, monetization,
article paste/upload/optimization, report generation and export, historical
report access, planner workflow and settings.

## Requirements

These tests run against a **real, configured environment**:

1. **Supabase project** with all migrations applied:
   ```bash
   supabase db push   # or run supabase/migrations/*.sql in the SQL editor
   ```
2. **Environment variables** in `.env.local`:
   ```
   NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
   SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
   CRON_SECRET=<any-random-string>
   APP_ENCRYPTION_KEY=<32+-random-chars>
   APP_URL=http://localhost:3000
   GLM_API_KEY=<optional — enables AI features>
   ```
3. **A test user** (create it through the Register page first), then export:
   ```
   E2E_USER_EMAIL=...
   E2E_USER_PASSWORD=...
   ```
4. Chromium for Playwright:
   ```bash
   npx playwright install chromium
   ```

## Run

```bash
npm run test:e2e
```

The dev server starts automatically (`reuseExistingServer: true` picks up an
already-running one). Set `E2E_BASE_URL` to test a deployed instance and
`E2E_NO_SERVER=1` to skip the local server.

## Notes

- Tests skip automatically when `E2E_USER_EMAIL`/`E2E_USER_PASSWORD` are not set.
- The audit test waits up to 5 minutes because audits execute through the
  background job queue (run the worker or use the Settings → "Run pending
  jobs now" button).
- With no GLM key configured, assertions verify the honest "deterministic mode"
  behavior instead of AI output.
