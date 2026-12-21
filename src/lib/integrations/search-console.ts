import { googleOAuthConfig, getAccessToken, OAuthError } from './google-oauth';

/**
 * Google Search Console adapter (spec §7, §18).
 * OAuth (env: GOOGLE_SEARCH_CONSOLE_CLIENT_ID/SECRET), refresh token stored
 * encrypted in the integrations table. Data comes only from the authorized
 * Search Analytics API — nothing is ever simulated.
 */

export const GSC_SCOPES = ['https://www.googleapis.com/auth/webmasters.readonly'];

export interface GscRow {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscQueryResult {
  rows: GscRow[];
  responseAggregationType?: string;
  syncedAt: string;
}

export function isGscConfigured(): boolean {
  return googleOAuthConfig('GOOGLE_SEARCH_CONSOLE') !== null;
}

async function gscFetch(path: string, accessToken: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(`https://searchconsole.googleapis.com${path}`, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new OAuthError(`Search Console API ${res.status}: ${text.slice(0, 200)}`);
  }
  return text ? JSON.parse(text) : {};
}

export async function listGscSites(accessToken: string): Promise<{ siteUrl: string; permissionLevel: string }[]> {
  const data = (await gscFetch('/webmasters/v3/sites', accessToken)) as {
    siteEntry?: { siteUrl: string; permissionLevel: string }[];
  };
  return data.siteEntry ?? [];
}

export async function querySearchAnalytics(
  refreshToken: string,
  siteUrl: string,
  startDate: string,
  endDate: string,
  dimensions: string[] = ['query', 'page'],
  rowLimit = 5000
): Promise<GscQueryResult> {
  const conf = googleOAuthConfig('GOOGLE_SEARCH_CONSOLE');
  if (!conf) throw new OAuthError('Search Console OAuth client is not configured');
  const { accessToken } = await getAccessToken(conf, refreshToken);

  const body = {
    startDate,
    endDate,
    dimensions,
    rowLimit: Math.min(rowLimit, 25000),
    startRow: 0,
  };
  const data = (await gscFetch(
    `/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
    accessToken,
    { method: 'POST', body: JSON.stringify(body) }
  )) as { rows?: GscRow[]; responseAggregationType?: string };

  return {
    rows: data.rows ?? [],
    responseAggregationType: data.responseAggregationType,
    syncedAt: new Date().toISOString(),
  };
}

export async function testGscConnection(refreshToken: string | null): Promise<{ ok: boolean; message: string; sites?: string[] }> {
  const conf = googleOAuthConfig('GOOGLE_SEARCH_CONSOLE');
  if (!conf) return { ok: false, message: 'GOOGLE_SEARCH_CONSOLE_CLIENT_ID / CLIENT_SECRET are not set.' };
  if (!refreshToken) return { ok: false, message: 'Not connected — authorize Search Console from the Integrations page.' };
  try {
    const { accessToken } = await getAccessToken(conf, refreshToken);
    const sites = await listGscSites(accessToken);
    return { ok: true, message: `Connected — ${sites.length} authorized propert${sites.length === 1 ? 'y' : 'ies'}.`, sites: sites.map((s) => s.siteUrl) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Unknown error' };
  }
}
