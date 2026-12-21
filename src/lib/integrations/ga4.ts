import { googleOAuthConfig, getAccessToken, OAuthError } from './google-oauth';

/**
 * Google Analytics 4 Data API adapter (spec §18).
 * OAuth env: GOOGLE_ANALYTICS_CLIENT_ID / GOOGLE_ANALYTICS_CLIENT_SECRET.
 */

export const GA4_SCOPES = ['https://www.googleapis.com/auth/analytics.readonly'];

export function isGa4Configured(): boolean {
  return googleOAuthConfig('GOOGLE_ANALYTICS') !== null;
}

export async function listGa4Properties(accessToken: string): Promise<{ name: string; displayName: string }[]> {
  const res = await fetch('https://analyticsadmin.googleapis.com/v1beta/properties?pageSize=100', {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new OAuthError(`Analytics Admin API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { properties?: { name: string; displayName: string }[] };
  return (data.properties ?? []).map((p) => ({ name: p.name, displayName: p.displayName }));
}

export interface Ga4Metrics {
  sessions: number | null;
  activeUsers: number | null;
  screenPageViews: number | null;
  // engagement metrics only when the API returns them
  engagedSessions?: number | null;
  bounceRate?: number | null;
  fetchedAt: string;
}

export async function fetchGa4Traffic(refreshToken: string, propertyId: string, startDate: string, endDate: string): Promise<Ga4Metrics> {
  const conf = googleOAuthConfig('GOOGLE_ANALYTICS');
  if (!conf) throw new OAuthError('GA4 OAuth client is not configured');
  const { accessToken } = await getAccessToken(conf, refreshToken);

  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      dateRanges: [{ startDate, endDate }],
      metrics: [
        { name: 'sessions' },
        { name: 'activeUsers' },
        { name: 'screenPageViews' },
        { name: 'engagedSessions' },
        { name: 'bounceRate' },
      ],
    }),
  });
  if (!res.ok) throw new OAuthError(`GA4 Data API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as {
    rows?: { metricValues?: { value?: string }[] }[];
  };
  const values = data.rows?.[0]?.metricValues ?? [];
  const num = (i: number): number | null => {
    const v = values[i]?.value;
    if (v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    sessions: num(0),
    activeUsers: num(1),
    screenPageViews: num(2),
    engagedSessions: num(3),
    bounceRate: num(4),
    fetchedAt: new Date().toISOString(),
  };
}

export async function testGa4Connection(refreshToken: string | null): Promise<{ ok: boolean; message: string; properties?: string[] }> {
  const conf = googleOAuthConfig('GOOGLE_ANALYTICS');
  if (!conf) return { ok: false, message: 'GOOGLE_ANALYTICS_CLIENT_ID / CLIENT_SECRET are not set.' };
  if (!refreshToken) return { ok: false, message: 'Not connected — authorize GA4 from the Integrations page.' };
  try {
    const { accessToken } = await getAccessToken(conf, refreshToken);
    const props = await listGa4Properties(accessToken);
    return { ok: true, message: `Connected — ${props.length} GA4 propert${props.length === 1 ? 'y' : 'ies'}.`, properties: props.map((p) => `${p.displayName} (${p.name})`) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Unknown error' };
  }
}
