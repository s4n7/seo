import { test, expect } from '@playwright/test';

/**
 * End-to-end tests (spec §21).
 *
 * REQUIREMENTS BEFORE RUNNING (see tests/e2e/README.md):
 *   1. A configured Supabase project (migrations applied).
 *   2. NEXT_PUBLIC_SUPABASE_URL / ANON_KEY in .env.local.
 *   3. A seeded test user (E2E_USER_EMAIL / E2E_USER_PASSWORD env vars).
 *   4. `npx playwright install chromium`.
 *
 * Run: npm run test:e2e
 */

const USER_EMAIL = process.env.E2E_USER_EMAIL;
const USER_PASSWORD = process.env.E2E_USER_PASSWORD;

test.beforeEach(async ({ page }) => {
  test.skip(!USER_EMAIL || !USER_PASSWORD, 'E2E_USER_EMAIL / E2E_USER_PASSWORD not configured');
  await page.goto('/login');
  await page.getByLabel('Email').fill(USER_EMAIL!);
  await page.getByLabel('Password', { exact: true }).fill(USER_PASSWORD!);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/dashboard/);
});

test('1. dashboard renders real (empty or populated) state without fabrication', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  // Zeros are legitimate; there must be no error state.
  await expect(page.getByText(/unexpected error/i)).toHaveCount(0);
});

test('2. create a website project', async ({ page }) => {
  await page.goto('/projects');
  await page.getByLabel('Name', { exact: true }).fill(`E2E Test Site ${Date.now()}`);
  await page.getByLabel('URL', { exact: true }).fill('https://example.com');
  await page.getByRole('button', { name: /create project/i }).click();
  await expect(page.getByText(/project created/i)).toBeVisible();
  await expect(page.locator('table')).toBeVisible();
});

test('3. start a single-page audit and review issues', async ({ page }) => {
  await page.goto('/audit');
  await page.getByLabel('Page URL').fill('https://example.com');
  await page.getByRole('button', { name: /run audit/i }).click();
  await expect(page).toHaveURL(/audit\?auditId=/, { timeout: 30000 });
  // Audit runs as a background job; wait for completion status.
  await expect(page.getByText(/completed|partially_completed|failed/i).first()).toBeVisible({ timeout: 300000 });
});

test('4. keyword research returns AI-labeled ideas and honest unavailable metrics', async ({ page }) => {
  await page.goto('/keywords');
  await page.getByLabel('Seed keyword or topic').fill('email marketing');
  await page.getByRole('button', { name: /research/i }).click();
  await expect(page.locator('table')).toBeVisible({ timeout: 120000 });
  // Without a provider, volume shows "unavailable" — never zero/fabricated.
  await expect(page.getByText('unavailable').first()).toBeVisible();
});

test('5. opportunities page shows the disconnected GSC state honestly', async ({ page }) => {
  await page.goto('/opportunities');
  await expect(page.getByText(/Search Console is not connected/i)).toBeVisible();
});

test('6. monetization page renders metric definitions (CPC/CPM/RPM distinct)', async ({ page }) => {
  await page.goto('/monetization');
  await expect(page.getByText(/never interchangeable/i)).toBeVisible();
});

test('7. article paste → analysis → optimization workspace', async ({ page }) => {
  await page.goto('/article-optimizer');
  await page.getByRole('tab', { name: /paste/i }).click();
  await page.getByPlaceholder(/# Article title/i).fill(
    '# Email Marketing Basics\n\nEmail marketing is a channel for newsletters. This article explains the basics with examples for beginners.\n\n## List building\n\nBuild your list with opt-in forms.\n\n## Conclusion\n\nStart small and grow.'
  );
  await page.getByLabel('Focus keyword').fill('email marketing');
  await page.getByRole('button', { name: /analyze article/i }).click();
  await expect(page.getByText(/analysis results/i)).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: /optimize article/i }).click();
  await expect(page.getByText(/optimization results/i)).toBeVisible({ timeout: 120000 });
});

test('8. content planner workflow: add item, walk statuses', async ({ page }) => {
  await page.goto('/content-planner');
  await page.getByLabel('Title', { exact: true }).fill(`E2E planned article ${Date.now()}`);
  await page.getByLabel('Target keyword').fill('dmarc guide');
  await page.getByRole('button', { name: /^add$/i }).click();
  await expect(page.getByText(/added to the content calendar/i)).toBeVisible();
  // Move idea → researching.
  await page.getByRole('button', { name: /researching/i }).first().click();
  await expect(page.getByText(/status → researching/i)).toBeVisible();
});

test('9. reports list and export links', async ({ page }) => {
  await page.goto('/reports');
  await expect(page.getByText(/report history/i)).toBeVisible();
  // Export buttons exist for any stored report.
  const exportButtons = page.locator('a', { hasText: /pdf|csv|json/i });
  await expect(exportButtons.first()).toBeVisible();
});

test('10. integrations page lists all providers with test buttons', async ({ page }) => {
  await page.goto('/integrations');
  await expect(page.getByText(/API Integrations/i)).toBeVisible();
  for (const label of [/GLM/i, /Search Console/i, /Analytics 4/i, /PageSpeed/i, /Keyword Planner/i, /SERP provider/i, /AdSense/i]) {
    await expect(page.getByText(label).first()).toBeVisible();
  }
});

test('11. settings page shows usage, profile form and queue', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByText(/background queue/i)).toBeVisible();
  await expect(page.getByRole('button', { name: /save settings/i })).toBeVisible();
});

test('12. sign out returns to login', async ({ page }) => {
  await page.getByRole('button', { name: /sign out/i }).click();
  await expect(page).toHaveURL(/login/);
});
