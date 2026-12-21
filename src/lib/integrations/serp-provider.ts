/**
 * SERP research provider adapter (spec §18).
 * Env: SERP_PROVIDER ("serpapi" | "none"), SERP_PROVIDER_API_KEY.
 * Returns real SERP results for search-intent evidence — nothing simulated.
 */

export interface SerpResult {
  title: string;
  url: string;
  domain: string;
  position: number;
  snippet: string | null;
}

export interface SerpFeatures {
  keyword: string;
  features: string[]; // e.g. featured_snippet, people_also_ask, ...
  results: SerpResult[];
  provider: string;
  retrievedAt: string;
}

export function serpProviderName(): string | null {
  const name = (process.env.SERP_PROVIDER || '').toLowerCase();
  if (!name || name === 'none') return null;
  return name;
}

export function isSerpProviderConfigured(): boolean {
  return serpProviderName() !== null && Boolean(process.env.SERP_PROVIDER_API_KEY);
}

export async function fetchSerp(keyword: string, country = 'US', device: 'desktop' | 'mobile' = 'desktop'): Promise<SerpFeatures | null> {
  const provider = serpProviderName();
  if (!provider || !process.env.SERP_PROVIDER_API_KEY) return null;
  if (provider !== 'serpapi') return null;

  try {
    const params = new URLSearchParams({
      q: keyword,
      location: country,
      device,
      engine: 'google',
      num: '10',
    });
    const res = await fetch(`https://serpapi.com/search.json?${params.toString()}&api_key=${process.env.SERP_PROVIDER_API_KEY}`, {
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      console.error(`SERP provider error ${res.status} for "${keyword}"`);
      return null;
    }
    const data = (await res.json()) as {
      organic_results?: { position?: number; title?: string; link?: string; snippet?: string }[];
      featured_snippet?: unknown;
      people_also_ask?: unknown[];
      knowledge_graph?: unknown;
      local_pack?: unknown;
      shopping_results?: unknown[];
      top_ads?: unknown[];
    };

    const features: string[] = [];
    if (data.featured_snippet) features.push('featured_snippet');
    if (data.people_also_ask) features.push('people_also_ask');
    if (data.knowledge_graph) features.push('knowledge_graph');
    if (data.local_pack) features.push('local_pack');
    if (data.shopping_results) features.push('shopping_results');
    if (data.top_ads) features.push('paid_ads');

    const results: SerpResult[] = (data.organic_results ?? []).map((r, i) => ({
      title: r.title ?? '',
      url: r.link ?? '',
      domain: (() => {
        try {
          return new URL(r.link ?? '').hostname;
        } catch {
          return '';
        }
      })(),
      position: r.position ?? i + 1,
      snippet: r.snippet ?? null,
    }));

    return { keyword, features, results, provider: 'serpapi', retrievedAt: new Date().toISOString() };
  } catch (e) {
    console.error(`SERP lookup failed for "${keyword}":`, e instanceof Error ? e.message : e);
    return null;
  }
}

export async function testSerpConnection(): Promise<{ ok: boolean; message: string }> {
  const provider = serpProviderName();
  if (!provider) return { ok: false, message: 'SERP_PROVIDER is not set. SERP/intent evidence features will be unavailable.' };
  if (!process.env.SERP_PROVIDER_API_KEY) return { ok: false, message: 'SERP_PROVIDER_API_KEY is not set.' };
  try {
    const serp = await fetchSerp('coffee', 'US');
    if (serp && serp.results.length > 0) return { ok: true, message: `SerpApi connected — ${serp.results.length} organic results for test query.` };
    return { ok: false, message: 'Provider reachable but returned no results — check the API key and plan.' };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Unknown error' };
  }
}
