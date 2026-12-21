import { secureFetch, FetchError } from './fetcher';

/**
 * XML sitemap parsing: <urlset> and <sitemapindex> (recursive, depth-limited).
 * No external XML dependency — loc extraction is regex-safe for sitemap XML
 * because sitemap protocol forbids raw '<' in <loc> content (must be escaped).
 */

export interface SitemapResult {
  urls: string[];
  sitemapsFound: string[];
  errors: string[];
}

const MAX_URLS = 500;
const MAX_SITEMAP_DEPTH = 2;

function extractLocs(xml: string): string[] {
  const locs: string[] = [];
  const re = /<loc>\s*([\s\S]*?)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const raw = m[1]
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
      .trim();
    if (/^https?:\/\//i.test(raw)) locs.push(raw);
  }
  return locs;
}

function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex/i.test(xml);
}

async function fetchSitemap(url: string, errors: string[]): Promise<string | null> {
  try {
    const res = await secureFetch(url, { maxBytes: 512 * 1024 });
    if (!res.ok || !res.body) {
      errors.push(`Sitemap ${url} returned HTTP ${res.status}`);
      return null;
    }
    return res.body;
  } catch (e) {
    errors.push(`Sitemap ${url}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

export async function parseSitemap(url: string, depth = 0, seen = new Set<string>()): Promise<SitemapResult> {
  const result: SitemapResult = { urls: [], sitemapsFound: [], errors: [] };
  if (depth > MAX_SITEMAP_DEPTH) {
    result.errors.push(`Sitemap recursion limit reached at ${url}`);
    return result;
  }
  if (seen.has(url)) return result;
  seen.add(url);

  const xml = await fetchSitemap(url, result.errors);
  if (!xml) return result;

  const locs = extractLocs(xml);
  if (isSitemapIndex(xml)) {
    result.sitemapsFound.push(...locs);
    for (const child of locs) {
      if (seen.has(child)) continue;
      const childResult = await parseSitemap(child, depth + 1, seen);
      result.urls.push(...childResult.urls);
      result.errors.push(...childResult.errors);
      if (result.urls.length >= MAX_URLS) break;
    }
  } else {
    result.urls.push(...locs);
  }

  result.urls = Array.from(new Set(result.urls)).slice(0, MAX_URLS);
  return result;
}

/** Robots.txt fetch + parse (cached per origin by the caller). */
export async function fetchRobotsTxt(origin: string): Promise<{ txt: string | null; status: number | null }> {
  const robotsUrl = `${origin.replace(/\/+$/, '')}/robots.txt`;
  try {
    const res = await secureFetch(robotsUrl, { maxBytes: 128 * 1024 });
    if (!res.ok) return { txt: null, status: res.status };
    return { txt: res.body, status: res.status };
  } catch (e) {
    if (e instanceof FetchError) return { txt: null, status: null };
    return { txt: null, status: null };
  }
}
