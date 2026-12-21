import { googleOAuthConfig, getAccessToken, OAuthError } from './google-oauth';

/**
 * Google Ads Keyword Planner adapter (spec §9.3, §18).
 * Env: GOOGLE_ADS_DEVELOPER_TOKEN, GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET,
 *      GOOGLE_ADS_REFRESH_TOKEN, GOOGLE_ADS_CUSTOMER_ID, GOOGLE_ADS_LOGIN_CUSTOMER_ID (optional MCC).
 *
 * Uses the KeywordPlanIdeaService REST endpoint. Requires a developer token
 * with Basic Access (approved). Returns null metrics when unavailable —
 * never fabricates volume/CPC.
 */

const GOOGLE_ADS_API_VERSION = 'v16';

export interface AdsKeywordIdea {
  keyword: string;
  avgMonthlySearches: number | null;
  competition: 'LOW' | 'MEDIUM' | 'HIGH' | 'UNSPECIFIED' | 'UNKNOWN' | null;
  competitionIndex: number | null;
  lowTopOfPageBidMicros: number | null;
  highTopOfPageBidMicros: number | null;
  monthlySearchVolumes: { month: string; searches: number }[] | null;
  currency: string | null;
}

interface AdsKeywordIdeaResponse {
  results?: {
    keywordIdeaMetrics?: {
      avgMonthlySearches?: string;
      competition?: string;
      competitionIndex?: string;
      lowTopOfPageBidMicros?: string;
      highTopOfPageBidMicros?: string;
      monthlySearchVolumes?: { month?: string; monthlySearches?: string }[];
    };
    text?: string;
    keyword?: string;
  }[];
  currencyCode?: string;
}

export function isGoogleAdsConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_ADS_DEVELOPER_TOKEN &&
      process.env.GOOGLE_ADS_CLIENT_ID &&
      process.env.GOOGLE_ADS_CLIENT_SECRET &&
      process.env.GOOGLE_ADS_REFRESH_TOKEN &&
      process.env.GOOGLE_ADS_CUSTOMER_ID
  );
}

function customerId(): string {
  return (process.env.GOOGLE_ADS_CUSTOMER_ID ?? '').replace(/-/g, '');
}

function adsHeaders(accessToken: string): Record<string, string> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${accessToken}`,
    'developer-token': process.env.GOOGLE_ADS_DEVELOPER_TOKEN ?? '',
    'content-type': 'application/json',
  };
  if (process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID) {
    headers['login-customer-id'] = process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID.replace(/-/g, '');
  }
  return headers;
}

export async function fetchKeywordIdeas(
  seedKeyword: string,
  countryCodes: string[], // ISO-3166 alpha-2, e.g. ["US"]
  languageCode = 'en',
  maxIdeas = 50
): Promise<{ ideas: AdsKeywordIdea[]; currency: string | null }> {
  const conf = googleOAuthConfig('GOOGLE_ADS');
  if (!conf || !isGoogleAdsConfigured()) throw new OAuthError('Google Ads credentials are not fully configured');

  const { accessToken } = await getAccessToken(conf, process.env.GOOGLE_ADS_REFRESH_TOKEN!);

  const geoTargets = countryCodes.map((c) => ({ geoTargetConstants: `geoTargetConstants/${c}` }));

  const body = {
    customer_id: customerId(),
    language: `languageConstants/${languageCode}`,
    geoTargetConstants: geoTargets[0]?.geoTargetConstants ? [geoTargets[0].geoTargetConstants] : undefined,
    includeAdultKeywords: false,
    keywordPlanNetwork: 'GOOGLE_SEARCH_AND_PARTNERS',
    keywordSeed: { keywords: [seedKeyword] },
    page_size: maxIdeas,
  };

  const res = await fetch(
    `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers/${customerId()}/keywordPlanIdeas:generateKeywordIdeas`,
    {
      method: 'POST',
      headers: adsHeaders(accessToken),
      body: JSON.stringify(body),
    }
  );
  if (!res.ok) throw new OAuthError(`Google Ads API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as AdsKeywordIdeaResponse;

  const ideas: AdsKeywordIdea[] = (data.results ?? []).map((r) => {
    const m = r.keywordIdeaMetrics ?? {};
    const num = (s?: string): number | null => (s === undefined ? null : Number(s));
    const competition = (m.competition as AdsKeywordIdea['competition']) ?? null;
    return {
      keyword: r.text ?? r.keyword ?? '',
      avgMonthlySearches: num(m.avgMonthlySearches),
      competition,
      competitionIndex: num(m.competitionIndex),
      lowTopOfPageBidMicros: num(m.lowTopOfPageBidMicros),
      highTopOfPageBidMicros: num(m.highTopOfPageBidMicros),
      monthlySearchVolumes:
        m.monthlySearchVolumes?.map((v) => ({ month: v.month ?? '', searches: Number(v.monthlySearches ?? 0) })) ?? null,
      currency: null,
    };
  });

  return { ideas: ideas.filter((i) => i.keyword), currency: data.currencyCode ?? null };
}

/** Keyword Planner bids are in micros; CPC estimate = avg of low/high top-of-page bids. */
export function microsToCurrency(micros: number | null): number | null {
  return micros === null ? null : Math.round((micros / 1_000_000) * 100) / 100;
}

export async function testGoogleAdsConnection(): Promise<{ ok: boolean; message: string }> {
  if (!isGoogleAdsConfigured()) {
    return { ok: false, message: 'GOOGLE_ADS_* variables are not fully set (DEVELOPER_TOKEN, CLIENT_ID, CLIENT_SECRET, REFRESH_TOKEN, CUSTOMER_ID).' };
  }
  try {
    const conf = googleOAuthConfig('GOOGLE_ADS');
    if (!conf) return { ok: false, message: 'GOOGLE_ADS_CLIENT_ID / CLIENT_SECRET missing.' };
    const { accessToken } = await getAccessToken(conf, process.env.GOOGLE_ADS_REFRESH_TOKEN!);
    const res = await fetch(`https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers/${customerId()}/accessibleCustomers`, {
      headers: adsHeaders(accessToken),
    });
    if (res.ok) {
      const data = (await res.json()) as { resourceNames?: string[] };
      return { ok: true, message: `Connected — token can access ${data.resourceNames?.length ?? 0} customer account(s). Keyword Planner requires Basic Access approval.` };
    }
    const text = (await res.text()).slice(0, 200);
    return { ok: false, message: `Google Ads API ${res.status}: ${text}` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Unknown error' };
  }
}
