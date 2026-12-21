import crypto from 'crypto';

/**
 * Authorized keyword research provider adapter (spec §8.2, §18).
 *
 * Two supported providers, selected via KEYWORD_PROVIDER:
 *  - "dataforseo": DataForSEO Keywords Data API (login/password as API key,
 *    format "LOGIN:PASSWORD"). Real search volume / CPC / competition per location.
 *  - "none" / unset: no provider — metrics display as "unavailable".
 *
 * Never fabricates metrics: when the provider is not configured or fails,
 * every metric is null and the UI shows "unavailable".
 */

export interface KeywordProviderMetrics {
  keyword: string;
  searchVolume: number | null;
  cpc: number | null;
  currency: string | null;
  competition: number | null; // 0-100 index
  difficulty: number | null; // provider-specific when available
  provider: string;
  retrievedAt: string;
}

export interface CountryMetrics {
  country: string;
  volume: number | null;
  cpc: number | null;
  currency: string | null;
  competition: number | null;
}

export function keywordProviderName(): string | null {
  const name = (process.env.KEYWORD_PROVIDER || '').toLowerCase();
  if (!name || name === 'none') return null;
  return name;
}

export function isKeywordProviderConfigured(): boolean {
  return keywordProviderName() !== null && Boolean(process.env.KEYWORD_PROVIDER_API_KEY);
}

/* ----------------------- DataForSEO adapter ------------------------ */

const DFS_KEYWORDS_ENDPOINT = 'https://api.dataforseo.com/v3/dataforseo_labs/google/keyword_info/live';

function dfsAuthHeader(): string {
  const key = process.env.KEYWORD_PROVIDER_API_KEY!;
  return `Basic ${Buffer.from(key.replace(':', ':')).toString('base64')}`;
}

/** DataForSEO location codes (subset; full list in their docs). */
const DFS_LOCATION_CODES: Record<string, { location_code: number; language_code: string; currency: string }> = {
  US: { location_code: 2840, language_code: 'en', currency: 'USD' },
  GB: { location_code: 2826, language_code: 'en', currency: 'GBP' },
  CA: { location_code: 2124, language_code: 'en', currency: 'CAD' },
  AU: { location_code: 2036, language_code: 'en', currency: 'AUD' },
  IN: { location_code: 2995, language_code: 'en', currency: 'INR' },
  NP: { location_code: 2996, language_code: 'ne', currency: 'NPR' },
  DE: { location_code: 2276, language_code: 'de', currency: 'EUR' },
  FR: { location_code: 2260, language_code: 'fr', currency: 'EUR' },
  ES: { location_code: 2724, language_code: 'es', currency: 'EUR' },
  BR: { location_code: 2076, language_code: 'pt', currency: 'BRL' },
};

export function supportsCountry(country: string): boolean {
  return country.toUpperCase() in DFS_LOCATION_CODES;
}

interface DfsKeywordInfo {
  keyword?: string;
  search_volume?: number;
  cpc?: number | { usd?: number; local?: number };
  competition?: number;
  keyword_difficulty?: number;
}

export async function fetchKeywordMetrics(
  keywords: string[],
  country = 'US',
  language?: string
): Promise<{ metrics: KeywordProviderMetrics[]; provider: string | null; error: string | null }> {
  const provider = keywordProviderName();
  const result: KeywordProviderMetrics[] = keywords.map((k) => ({
    keyword: k,
    searchVolume: null,
    cpc: null,
    currency: null,
    competition: null,
    difficulty: null,
    provider: provider ?? 'none',
    retrievedAt: new Date().toISOString(),
  }));

  if (!provider || !process.env.KEYWORD_PROVIDER_API_KEY || keywords.length === 0) {
    return { metrics: result, provider: null, error: null };
  }

  if (provider === 'dataforseo') {
    try {
      const loc = DFS_LOCATION_CODES[country.toUpperCase()] ?? DFS_LOCATION_CODES.US;
      const body = [
        {
          keywords: keywords.slice(0, 700),
          location_code: loc.location_code,
          language_code: language?.slice(0, 2) ?? loc.language_code,
        },
      ];
      const res = await fetch(DFS_KEYWORDS_ENDPOINT, {
        method: 'POST',
        headers: {
          authorization: dfsAuthHeader(),
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        return { metrics: result, provider, error: `DataForSEO API error ${res.status}` };
      }
      const data = (await res.json()) as {
        tasks?: { result?: { items?: DfsKeywordInfo[] }[] }[];
      };
      const items = data.tasks?.[0]?.result?.[0]?.items ?? [];
      const byKeyword = new Map<string, DfsKeywordInfo>();
      for (const item of items) {
        if (item.keyword) byKeyword.set(item.keyword.toLowerCase(), item);
      }
      for (const m of result) {
        const item = byKeyword.get(m.keyword.toLowerCase());
        if (!item) continue;
        m.searchVolume = typeof item.search_volume === 'number' ? item.search_volume : null;
        const cpc = item.cpc;
        if (typeof cpc === 'number') {
          m.cpc = Math.round(cpc * 100) / 100;
          m.currency = loc.currency;
        } else if (cpc && typeof cpc === 'object') {
          if (typeof cpc.usd === 'number') {
            m.cpc = Math.round(cpc.usd * 100) / 100;
            m.currency = 'USD';
          } else if (typeof cpc.local === 'number') {
            m.cpc = Math.round(cpc.local * 100) / 100;
            m.currency = loc.currency;
          }
        }
        m.competition = typeof item.competition === 'number' ? Math.round(item.competition * 100) : null;
        m.difficulty = typeof item.keyword_difficulty === 'number' ? item.keyword_difficulty : null;
      }
      return { metrics: result, provider, error: null };
    } catch (e) {
      return { metrics: result, provider, error: e instanceof Error ? e.message : 'DataForSEO request failed' };
    }
  }

  return { metrics: result, provider, error: `Unknown KEYWORD_PROVIDER "${provider}" (supported: dataforseo)` };
}

/** Multi-country comparison for one keyword. */
export async function compareCountries(keyword: string, countries: string[]): Promise<CountryMetrics[]> {
  const out: CountryMetrics[] = [];
  // Sequential to stay light on provider quotas.
  for (const country of countries) {
    const { metrics } = await fetchKeywordMetrics([keyword], country);
    const m = metrics[0];
    out.push({ country: country.toUpperCase(), volume: m.searchVolume, cpc: m.cpc, currency: m.currency, competition: m.competition });
  }
  return out;
}

export async function testKeywordProviderConnection(): Promise<{ ok: boolean; message: string }> {
  const provider = keywordProviderName();
  if (!provider) {
    return { ok: false, message: 'KEYWORD_PROVIDER is not set. Search volume / CPC / difficulty will display as "unavailable".' };
  }
  if (!process.env.KEYWORD_PROVIDER_API_KEY) {
    return { ok: false, message: `KEYWORD_PROVIDER=${provider} but KEYWORD_PROVIDER_API_KEY is not set.` };
  }
  try {
    const { metrics, error } = await fetchKeywordMetrics(['insurance'], 'US');
    if (error) return { ok: false, message: error };
    const got = metrics.some((m) => m.searchVolume !== null || m.cpc !== null);
    return got
      ? { ok: true, message: 'Keyword provider connected — metrics are being returned.' }
      : { ok: true, message: 'Provider reachable; no metrics returned for test keyword (account may need funding).' };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Unknown error' };
  }
}

export function hashForDedup(s: string): string {
  return crypto.createHash('md5').update(s.toLowerCase()).digest('hex');
}
