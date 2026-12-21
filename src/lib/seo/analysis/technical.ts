import type { ExtractedPage } from './extract';
import type { SeoIssue } from '@/types/domain';
import type { FetchResult } from '../crawler/fetcher';

/**
 * Technical SEO checks (spec §6.1): status codes, redirects, canonical,
 * robots directives, indexability, HTTPS, mixed content, URL structure.
 */

const ISSUE = (
  url: string,
  code: string,
  title: string,
  severity: SeoIssue['severity'],
  description: string,
  evidence: string,
  recommendation: string,
  example: string | null = null
): SeoIssue => ({
  category: 'technical',
  code,
  title,
  severity,
  priority: severity === 'critical' || severity === 'high' ? 'P1' : severity === 'medium' ? 'P2' : 'P3',
  description,
  evidence,
  recommendation,
  example,
  url,
  dataSource: 'rules-engine',
});

export interface TechnicalAnalysisInput {
  page: ExtractedPage;
  fetch: FetchResult;
  robotsAllowed: boolean | null;
  url: string;
}

export function analyzeTechnical(input: TechnicalAnalysisInput): SeoIssue[] {
  const { page, fetch, url } = input;
  const issues: SeoIssue[] = [];

  /* HTTP status */
  if (fetch.status >= 400) {
    issues.push(ISSUE(url, 'http_error', `HTTP ${fetch.status} error`, 'critical',
      'Pages returning 4xx/5xx cannot rank and waste crawl budget.',
      `Status ${fetch.status} at ${fetch.url}`,
      'Fix the server response or remove/replace internal links pointing to this URL.'));
  } else if (fetch.status >= 300) {
    issues.push(ISSUE(url, 'http_redirect_status', `Page responds with redirect (${fetch.status})`, 'medium',
      'The audited URL redirects; links should point directly at the final URL to avoid diluting signals.',
      `${fetch.status} → ${fetch.url}`, 'Update internal links to the final destination URL.'));
  }

  /* Redirect chain */
  if (fetch.redirectChain.length > 1) {
    issues.push(ISSUE(url, 'redirect_chain', `Redirect chain of ${fetch.redirectChain.length} hops`, 'medium',
      'Each redirect hop adds latency and can dilute link signals.',
      fetch.redirectChain.join(' → ') + ` → ${fetch.url}`, 'Reduce to a single 301 redirect to the final URL.'));
  }

  /* HTTPS */
  if (!page.https) {
    issues.push(ISSUE(url, 'no_https', 'Page served over HTTP', 'high',
      'HTTPS is a ranking signal and required for a secure user experience.',
      `Protocol: ${new URL(url).protocol}`, 'Serve the page over HTTPS with a valid certificate and redirect HTTP permanently.'));
  }

  /* Mixed content */
  if (page.mixedContent.length > 0) {
    issues.push(ISSUE(url, 'mixed_content', `${page.mixedContent.length} insecure (http://) resources on HTTPS page`, 'high',
      'Mixed content triggers browser warnings and blocks resources, harming UX and Core Web Vitals.',
      page.mixedContent.slice(0, 3).join(', '), 'Load all subresources over HTTPS.'));
  }

  /* Meta robots / X-Robots-Tag */
  const metaRobots = (page.metaRobots ?? '').toLowerCase();
  const xRobots = (fetch.headers['x-robots-tag'] ?? '').toLowerCase();
  if (metaRobots.includes('noindex') || xRobots.includes('noindex')) {
    issues.push(ISSUE(url, 'noindex', 'Page is blocked from indexing (noindex)', 'critical',
      'A noindex directive removes the page from search results entirely.',
      `meta robots: "${page.metaRobots ?? ''}" / x-robots-tag: "${fetch.headers['x-robots-tag'] ?? ''}"`,
      'If this page should rank, remove the noindex directive.'));
  }
  if (metaRobots.includes('none') || xRobots.includes('none')) {
    issues.push(ISSUE(url, 'robots_none', 'Page uses robots "none"', 'critical',
      '"none" combines noindex and nofollow: the page is excluded from search.',
      `"${page.metaRobots ?? fetch.headers['x-robots-tag']}"`, 'Remove the directive if the page should be indexed.'));
  }

  /* robots.txt */
  if (input.robotsAllowed === false) {
    issues.push(ISSUE(url, 'robots_disallowed', 'URL is disallowed by robots.txt', 'critical',
      'robots.txt prevents crawling; the page cannot be indexed reliably.',
      'robots.txt Disallow matches this path', 'Allow the path if it should be indexed.'));
  }

  /* Canonical */
  if (page.canonical) {
    let canonicalUrl: URL | null = null;
    let pageUrl: URL | null = null;
    try {
      canonicalUrl = new URL(page.canonical);
      pageUrl = new URL(fetch.url);
    } catch {
      issues.push(ISSUE(url, 'canonical_invalid', 'Canonical URL is not a valid absolute URL', 'medium',
        'A malformed canonical reference is ignored by search engines.',
        `"${page.canonical}"`, 'Use a valid absolute canonical URL.'));
    }
    if (canonicalUrl && pageUrl) {
      if (canonicalUrl.href.replace(/\/$/, '') !== pageUrl.href.replace(/\/$/, '')) {
        issues.push(ISSUE(url, 'canonical_mismatch', 'Canonical points to a different URL', 'high',
          'This page tells search engines to index another URL; its own rankings consolidate there.',
          `Canonical: ${canonicalUrl.href} (page: ${pageUrl.href})`,
          'If this page should be indexed, point the canonical at itself; otherwise update internal links to the canonical target.'));
      }
    }
  } else if (page.wordCount > 300) {
    issues.push(ISSUE(url, 'canonical_missing', 'No canonical link on indexable content page', 'low',
      'Canonicals protect against duplicate-URL indexing (parameters, www/apex, trailing slashes).',
      'No <link rel="canonical"> found', 'Add a self-referencing canonical URL.', `<link rel="canonical" href="${fetch.url}" />`));
  }

  /* URL structure */
  const parsed = (() => {
    try {
      return new URL(url);
    } catch {
      return null;
    }
  })();
  if (parsed) {
    if (url.length > 115) {
      issues.push(ISSUE(url, 'url_too_long', `Very long URL (${url.length} chars)`, 'low',
        'Extremely long URLs are harder to share and may be truncated in results.',
        url.slice(0, 100) + '…', 'Shorten to a descriptive, keyword-bearing path.'));
    }
    if (/[A-Z]/.test(parsed.pathname)) {
      issues.push(ISSUE(url, 'url_uppercase', 'Uppercase letters in URL path', 'low',
        'URLs are case-sensitive on many servers; lowercase avoids duplicate-URL risk.',
        parsed.pathname, 'Use lowercase paths.', parsed.pathname.toLowerCase()));
    }
    if (parsed.pathname.includes('_')) {
      issues.push(ISSUE(url, 'url_underscores', 'Underscores in URL path', 'low',
        'Hyphens are the standard word separator; underscores are read as part of the word.',
        parsed.pathname, 'Replace underscores with hyphens.', parsed.pathname.replace(/_/g, '-')));
    }
    const params = Array.from(parsed.searchParams.keys());
    if (params.length > 3) {
      issues.push(ISSUE(url, 'url_many_params', `URL has ${params.length} query parameters`, 'low',
        'Parameter-heavy URLs create crawl duplication and can split signals.',
        parsed.search, 'Reduce parameters; use canonical or rewrite where appropriate.'));
    }
    const depth = parsed.pathname.split('/').filter(Boolean).length;
    if (depth > 6) {
      issues.push(ISSUE(url, 'url_deep', `URL is ${depth} levels deep`, 'low',
        'Very deep paths are harder for crawlers and users to navigate.',
        parsed.pathname, 'Flatten the structure where possible.'));
    }
  }

  /* Mobile usability basics */
  if (!page.viewport) {
    issues.push(ISSUE(url, 'viewport_missing', 'Missing viewport meta tag', 'high',
      'Without a viewport declaration, mobile browsers render desktop-width pages, failing mobile usability.',
      'No <meta name="viewport">', 'Add the responsive viewport tag.', '<meta name="viewport" content="width=device-width, initial-scale=1" />'));
  }

  /* Language */
  if (!page.lang) {
    issues.push(ISSUE(url, 'lang_missing', 'Missing html lang attribute', 'low',
      'The lang attribute declares the page language for browsers, screen readers and search engines.',
      'No lang attribute on <html>', 'Declare the content language.', '<html lang="en">'));
  }

  return issues;
}

/** Site-level technical issues computed from page collection (site audits). */
export function analyzeSiteTechnical(
  pages: { url: string; fetch: FetchResult; page: ExtractedPage }[]
): SeoIssue[] {
  const issues: SeoIssue[] = [];
  const siteUrl = pages[0]?.url;
  if (!siteUrl || pages.length === 0) return issues;

  /* Duplicate URLs (same normalized content URL audited twice) */
  const seen = new Map<string, number>();
  for (const p of pages) {
    const norm = p.fetch.url.replace(/\/$/, '').toLowerCase();
    seen.set(norm, (seen.get(norm) ?? 0) + 1);
  }
  const dupes = Array.from(seen.entries()).filter(([, c]) => c > 1);
  if (dupes.length > 0) {
    issues.push(ISSUE(siteUrl, 'duplicate_urls', `${dupes.length} duplicate URLs in audited set`, 'medium',
      'Multiple URL variants of the same content split indexing signals.',
      dupes.slice(0, 3).map(([u, c]) => `${u} ×${c}`).join('; '), 'Consolidate with 301 redirects or canonical tags to one URL.'));
  }

  /* Trailing-slash + www/apex + case variants */
  const byPath = new Map<string, string[]>();
  for (const p of pages) {
    try {
      const u = new URL(p.fetch.url);
      const key = `${u.host.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/$/, '').toLowerCase()}`;
      byPath.set(key, [...(byPath.get(key) ?? []), u.host + u.pathname]);
    } catch {
      /* ignore */
    }
  }
  const variants = Array.from(byPath.entries()).filter(([, v]) => new Set(v).size > 1);
  if (variants.length > 0) {
    issues.push(ISSUE(siteUrl, 'url_variants', `${variants.length} pages reachable via multiple URL forms`, 'medium',
      'www/apex or trailing-slash variants of the same path can create duplicates.',
      variants.slice(0, 3).map(([k, v]) => `${k}: ${Array.from(new Set(v)).join(' & ')}`).join('; '),
      'Pick one canonical form and 301-redirect the others.'));
  }

  return issues;
}
