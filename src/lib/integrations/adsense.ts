import { googleOAuthConfig, getAccessToken, OAuthError } from './google-oauth';

/**
 * Google AdSense Management API adapter — authorized publisher reporting
 * (spec §9.3, §9.4, §18). Env: GOOGLE_ADSENSE_CLIENT_ID / CLIENT_SECRET.
 * Returns ACTUAL revenue metrics only; when disconnected the platform shows
 * monetization opportunity indicators instead of fabricated income.
 */

export const ADSENSE_SCOPES = ['https://www.googleapis.com/auth/adsense.readonly'];

export interface PublisherReportRow {
  date: string;
  earnings: number | null;
  pageViews: number | null;
  pageViewRpm: number | null; // RPM = revenue per 1000 page views (AdSense definition)
  adImpressions: number | null;
  adImpressionsRpm: number | null; // CPM-side: advertiser cost per 1000 ad impressions (as reported)
  adClicks: number | null;
  ctr: number | null;
  country: string | null;
  platform: string | null;
  adUnitName: string | null;
}

export function isAdSenseConfigured(): boolean {
  return googleOAuthConfig('GOOGLE_ADSENSE') !== null;
}

interface AdSenseReportResponse {
  rows?: { cells: { value?: string }[] }[];
  header?: { type: string; currency?: string }[];
}

export async function fetchPublisherReport(
  refreshToken: string,
  startDate: string,
  endDate: string,
  dimensions: string[] = ['DATE']
): Promise<{ rows: PublisherReportRow[]; currency: string | null; retrievedAt: string }> {
  const conf = googleOAuthConfig('GOOGLE_ADSENSE');
  if (!conf) throw new OAuthError('AdSense OAuth client is not configured');
  const { accessToken } = await getAccessToken(conf, refreshToken);

  const metrics = ['EARNINGS', 'PAGE_VIEWS', 'PAGE_VIEWS_RPM', 'AD_IMPRESSIONS', 'AD_IMPRESSIONS_RPM', 'AD_CLICKS', 'AD_REQUESTS_CTR'];
  const params = new URLSearchParams({
    startDate,
    endDate,
    metrics: metrics.join(','),
    dimensions: dimensions.join(','),
    reportingTimeZone: 'UTC',
  });

  // List accounts first (required by the v2 API).
  const listRes = await fetch('https://adsense.googleapis.com/v2/accounts?pageSize=10', {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!listRes.ok) throw new OAuthError(`AdSense accounts list ${listRes.status}: ${(await listRes.text()).slice(0, 200)}`);
  const accounts = (await listRes.json()) as { accounts?: { name: string }[] };
  const account = accounts.accounts?.[0];
  if (!account) throw new OAuthError('No AdSense accounts available for this Google account');

  const res = await fetch(`https://adsense.googleapis.com/v2/${account.name}/reports:generate?${params.toString()}`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new OAuthError(`AdSense report ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as AdSenseReportResponse;
  const currency = data.header?.find((h) => h.type === 'CURRENCY_CODE')?.currency ?? null;

  const rowIndex = (dim: string): number => dimensions.indexOf(dim);
  const metricOffset = dimensions.length;

  const rows: PublisherReportRow[] = (data.rows ?? []).map((r) => {
    const cell = (i: number): string | null => r.cells[i]?.value ?? null;
    const num = (i: number): number | null => {
      const v = cell(i);
      if (v === null) return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    const dateDim = rowIndex('DATE');
    return {
      date: dateDim >= 0 ? cell(dateDim) ?? '' : startDate,
      earnings: num(metricOffset + 0),
      pageViews: num(metricOffset + 1),
      pageViewRpm: num(metricOffset + 2),
      adImpressions: num(metricOffset + 3),
      adImpressionsRpm: num(metricOffset + 4),
      adClicks: num(metricOffset + 5),
      ctr: num(metricOffset + 6),
      country: rowIndex('COUNTRY_CODE') >= 0 ? cell(rowIndex('COUNTRY_CODE')) : null,
      platform: rowIndex('PLATFORM_TYPE_CODE') >= 0 ? cell(rowIndex('PLATFORM_TYPE_CODE')) : null,
      adUnitName: rowIndex('AD_UNIT_NAME') >= 0 ? cell(rowIndex('AD_UNIT_NAME')) : null,
    };
  });

  return { rows, currency, retrievedAt: new Date().toISOString() };
}

export async function testAdSenseConnection(refreshToken: string | null): Promise<{ ok: boolean; message: string }> {
  const conf = googleOAuthConfig('GOOGLE_ADSENSE');
  if (!conf) return { ok: false, message: 'GOOGLE_ADSENSE_CLIENT_ID / CLIENT_SECRET are not set.' };
  if (!refreshToken) return { ok: false, message: 'Not connected — authorize AdSense from the Integrations page.' };
  try {
    const { rows } = await fetchPublisherReport(refreshToken, '2026-01-01', '2026-01-07');
    return { ok: true, message: `Connected — sample report returned ${rows.length} rows.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Unknown error' };
  }
}
