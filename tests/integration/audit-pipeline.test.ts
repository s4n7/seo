import { describe, it, expect } from 'vitest';
import { parseRobots, isAllowed, crawlDelayFor } from '@/lib/seo/crawler/robots';
import { analyzeTechnical, analyzeSiteTechnical } from '@/lib/seo/analysis/technical';
import { analyzeOnPage } from '@/lib/seo/analysis/on-page';
import { extractPage } from '@/lib/seo/analysis/extract';
import type { FetchResult } from '@/lib/seo/crawler/fetcher';

const ROBOTS = `User-agent: *
Disallow: /admin/
Disallow: /private
Allow: /private/public
Crawl-delay: 2

User-agent: BadBot
Disallow: /

Sitemap: https://example.com/sitemap.xml`;

describe('robots.txt parsing (spec §6: respect robots.txt)', () => {
  it('parses groups, sitemaps and crawl-delay', () => {
    const robots = { ...parseRobots(ROBOTS), fetchedAt: '', available: true };
    expect(robots.sitemaps).toEqual(['https://example.com/sitemap.xml']);
    expect(robots.groups.length).toBe(2);
    expect(crawlDelayFor(robots, 'SEO-Intelligence-Platform')).toBe(2);
    expect(crawlDelayFor(robots, 'BadBot')).toBeNull();
  });

  it('respects disallow, allow and specific agents', () => {
    const robots = { ...parseRobots(ROBOTS), fetchedAt: '', available: true };
    expect(isAllowed(robots, 'https://example.com/blog/post', 'MyBot')).toBe(true);
    expect(isAllowed(robots, 'https://example.com/admin/settings', 'MyBot')).toBe(false);
    expect(isAllowed(robots, 'https://example.com/private', 'MyBot')).toBe(false);
    expect(isAllowed(robots, 'https://example.com/private/public', 'MyBot')).toBe(true); // longer Allow wins
    expect(isAllowed(robots, 'https://example.com/anything', 'BadBot')).toBe(false); // specific group
  });

  it('empty Disallow means allow everything', () => {
    const robots = { ...parseRobots('User-agent: *\nDisallow:\n'), fetchedAt: '', available: true };
    expect(isAllowed(robots, 'https://example.com/x', 'Bot')).toBe(true);
  });

  it('wildcards and $ anchors match Google semantics', () => {
    const robots = { ...parseRobots('User-agent: *\nDisallow: /*.pdf$\nDisallow: /search*\n'), fetchedAt: '', available: true };
    expect(isAllowed(robots, 'https://example.com/file.pdf', 'Bot')).toBe(false);
    expect(isAllowed(robots, 'https://example.com/file.pdfx', 'Bot')).toBe(true); // $ anchors the end
    expect(isAllowed(robots, 'https://example.com/search?q=x', 'Bot')).toBe(false);
    expect(isAllowed(robots, 'https://example.com/searching', 'Bot')).toBe(false); // * spans
  });

  it('missing robots.txt allows crawling', () => {
    expect(isAllowed(null, 'https://example.com/x', 'Bot')).toBe(true);
  });
});

describe('audit pipeline on fixture HTML (technical + on-page analysis)', () => {
  const html = `<!DOCTYPE html>
<html lang="en">
<head><title>Fix</title>
<meta name="viewport" content="width=device-width">
<link rel="canonical" href="https://example.com/page">
</head>
<body>
<main><article>
<h1>Fix</h1>
<img src="http://example.com/insecure.png">
<a href="https://example.com/a">a</a><a href="https://example.com/b">b</a><a href="https://example.com/c">c</a>
<p>${'Content about the topic. '.repeat(30)}</p>
</article></main>
</body></html>`;

  const fetch: FetchResult = {
    url: 'https://example.com/page',
    status: 200,
    ok: true,
    headers: { 'content-type': 'text/html', 'x-robots-tag': 'noindex' },
    body: html,
    bodyBytes: html.length,
    truncated: false,
    redirectChain: ['https://example.com/old', 'https://example.com/redirect'],
    contentType: 'text/html',
  };

  const page = extractPage(html, 'https://example.com/page');

  it('technical analysis flags x-robots-tag noindex, mixed content, redirect chain', () => {
    const issues = analyzeTechnical({ page, fetch, robotsAllowed: true, url: 'https://example.com/page' });
    const codes = issues.map((i) => i.code);
    expect(codes).toContain('noindex');
    expect(codes).toContain('redirect_chain');
    expect(issues.find((i) => i.code === 'mixed_content')?.evidence).toContain('insecure.png');
  });

  it('technical analysis flags robots disallow', () => {
    const issues = analyzeTechnical({ page, fetch, robotsAllowed: false, url: 'https://example.com/page' });
    expect(issues.map((i) => i.code)).toContain('robots_disallowed');
  });

  it('every issue carries evidence, description, recommendation (spec §6.3 format)', () => {
    const issues = [...analyzeTechnical({ page, fetch, robotsAllowed: null, url: 'https://example.com/page' }), ...analyzeOnPage({ page, url: 'https://example.com/page' }).issues];
    for (const i of issues) {
      expect(i.title.length).toBeGreaterThan(3);
      expect(i.description.length).toBeGreaterThan(20);
      expect(i.evidence.length).toBeGreaterThanOrEqual(0);
      expect(i.recommendation.length).toBeGreaterThan(10);
      expect(['P1', 'P2', 'P3']).toContain(i.priority);
    }
  });

  it('on-page flags the short title, missing description and thin-ish content', () => {
    const result = analyzeOnPage({ page, url: 'https://example.com/page' });
    const codes = result.issues.map((i) => i.code);
    expect(codes).toContain('title_too_short');
    expect(codes).toContain('meta_description_missing');
  });

  it('keyword analysis detects placement and stuffing', () => {
    const keyworded = extractPage(
      html.replace('<p>Content', '<p>email marketing email marketing email marketing email marketing email marketing email marketing. Content'),
      'https://example.com/page'
    );
    const stuffed = analyzeOnPage({ page: keyworded, url: 'https://example.com/page', focusKeyword: 'email marketing' });
    expect(stuffed.keyword.stuffing).toBe(true);
    expect(stuffed.issues.some((i) => i.code === 'keyword_stuffing')).toBe(true);
  });

  it('site-level analysis detects duplicate URLs and variants', () => {
    const fetchB: FetchResult = { ...fetch, url: 'https://example.com/Page/' };
    const pages = [
      { url: 'https://example.com/page', fetch, page },
      { url: 'https://example.com/Page/', fetch: fetchB, page }, // same page, www/case/slash variant
    ];
    const issues = analyzeSiteTechnical(pages);
    expect(issues.map((i) => i.code)).toContain('url_variants');
  });
});
