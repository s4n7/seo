import * as cheerio from 'cheerio';
import type { RobotsInfo } from './robots';
import { isAllowed } from './robots';
import { parseSitemap, fetchRobotsTxt } from './sitemap';
import { secureFetch, withDomainSlot, FetchError, CRAWLER_USER_AGENT } from './fetcher';
import { parseAndValidateUrl } from '@/lib/security/ssrf';

/**
 * Page discovery (spec §6): sitemap, internal links, user-supplied lists.
 * Everything respects robots.txt and per-domain politeness.
 */

export interface DiscoveryOptions {
  /** Max pages to discover. */
  maxPages: number;
  /** Crawl internal links from the entry page (BFS, same host only). */
  followInternalLinks: boolean;
}

export interface DiscoveryResult {
  urls: string[];
  robots: RobotsInfo | null;
  robotsTxtStatus: number | null;
  sitemapsFound: string[];
  discoveryNotes: string[];
  errors: string[];
}

function sameHost(a: string, b: string): boolean {
  try {
    return new URL(a).host === new URL(b).host;
  } catch {
    return false;
  }
}

function normalizeInternal(href: string, baseUrl: string): string | null {
  try {
    const u = new URL(href, baseUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    // skip common non-content resources
    if (/\.(css|js|json|xml|png|jpe?g|gif|svg|webp|ico|pdf|zip|mp[34]|webm|woff2?|ttf|eot)(\?|$)/i.test(u.pathname)) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Crawl the entry page and BFS through same-host internal links. */
async function discoverViaInternalLinks(entryUrl: string, maxPages: number, notes: string[]): Promise<string[]> {
  const visited = new Set<string>();
  const queue: string[] = [entryUrl];
  const found: string[] = [];

  while (queue.length > 0 && found.length < maxPages) {
    const url = queue.shift()!;
    if (visited.has(url)) continue;
    visited.add(url);
    try {
      const parsed = parseAndValidateUrl(url);
      const html = await withDomainSlot(parsed.hostname, () => secureFetch(url, { maxBytes: 512 * 1024 }));
      if (!html.ok || !html.body) continue;
      found.push(html.url);
      const $ = cheerio.load(html.body);
      $('a[href]').each((_i, el) => {
        const href = $(el).attr('href');
        if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
        if ($(el).attr('rel')?.toLowerCase().includes('nofollow')) return;
        const normalized = normalizeInternal(href, html.url);
        if (!normalized || !sameHost(normalized, entryUrl)) return;
        if (!visited.has(normalized) && !queue.includes(normalized) && queue.length < maxPages * 2) queue.push(normalized);
      });
    } catch (e) {
      notes.push(`Link crawl skipped ${url}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return found;
}

export async function discoverPages(target: string, opts: DiscoveryOptions): Promise<DiscoveryResult> {
  const result: DiscoveryResult = {
    urls: [],
    robots: null,
    robotsTxtStatus: null,
    sitemapsFound: [],
    discoveryNotes: [],
    errors: [],
  };

  const parsed = parseAndValidateUrl(target);

  // 1. robots.txt (also reveals sitemaps)
  const { txt, status } = await fetchRobotsTxt(parsed.origin);
  if (txt) {
    const { parseRobots } = await import('./robots');
    result.robots = { ...parseRobots(txt), fetchedAt: new Date().toISOString(), available: true };
    result.robotsTxtStatus = status;
    result.sitemapsFound.push(...result.robots.sitemaps);
  } else {
    result.robotsTxtStatus = status;
    result.discoveryNotes.push('No robots.txt found (HTTP ' + (status ?? 'unreachable') + ').');
  }

  // 2. Sitemap-based discovery: explicit sitemap URL, robots-declared, or default /sitemap.xml
  const sitemapCandidates: string[] = [];
  if (/\.xml(\?|$)/i.test(parsed.href)) sitemapCandidates.push(parsed.href);
  result.sitemapsFound.push(...sitemapCandidates);
  if (result.robots?.sitemaps.length) sitemapCandidates.push(...result.robots.sitemaps);
  sitemapCandidates.push(`${parsed.origin}/sitemap.xml`, `${parsed.origin}/sitemap_index.xml`, `${parsed.origin}/sitemap-index.xml`);

  const seen = new Set<string>();
  for (const sitemapUrl of sitemapCandidates) {
    if (seen.has(sitemapUrl) || result.urls.length >= opts.maxPages) continue;
    seen.add(sitemapUrl);
    try {
      // Check robots allowance for the sitemap path itself
      if (result.robots && !isAllowed(result.robots, sitemapUrl)) {
        result.discoveryNotes.push(`Sitemap ${sitemapUrl} disallowed by robots.txt; skipped.`);
        continue;
      }
      const res = await withDomainSlot(new URL(sitemapUrl).host, () => parseSitemap(sitemapUrl));
      result.errors.push(...res.errors);
      if (res.urls.length > 0) {
        for (const u of res.urls) {
          if (result.urls.length >= opts.maxPages) break;
          if (sameHost(u, parsed.origin)) result.urls.push(u);
        }
        result.discoveryNotes.push(`Discovered ${res.urls.length} URLs from ${sitemapUrl}.`);
        break; // first working sitemap source is enough
      }
    } catch (e) {
      result.errors.push(`Sitemap ${sitemapUrl}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 3. Internal link crawl fallback / supplement
  if (result.urls.length === 0 && opts.followInternalLinks) {
    result.discoveryNotes.push('No sitemap URLs found; falling back to internal-link crawling.');
    const entry = !/\.xml(\?|$)/i.test(parsed.href) ? parsed.href : parsed.origin;
    if (result.robots && !isAllowed(result.robots, entry, CRAWLER_USER_AGENT)) {
      result.discoveryNotes.push('Entry URL is disallowed by robots.txt; audit aborted for compliance.');
      return result;
    }
    const links = await discoverViaInternalLinks(entry, opts.maxPages, result.discoveryNotes);
    result.urls.push(...links);
  }

  // Deduplicate, apply robots filtering, cap
  const allowedUrls: string[] = [];
  const rejected: string[] = [];
  for (const url of Array.from(new Set(result.urls))) {
    if (allowedUrls.length >= opts.maxPages) break;
    if (result.robots && !isAllowed(result.robots, url, CRAWLER_USER_AGENT)) {
      rejected.push(url);
      continue;
    }
    allowedUrls.push(url);
  }
  if (rejected.length > 0) {
    result.discoveryNotes.push(`${rejected.length} URLs skipped (disallowed by robots.txt).`);
  }
  result.urls = allowedUrls;
  return result;
}
