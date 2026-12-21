import { describe, it, expect } from 'vitest';
import { extractPage } from '@/lib/seo/analysis/extract';

const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <title>Email Marketing Guide 2026 | Example</title>
  <meta name="description" content="A complete guide to email marketing: strategy, segmentation, automation and metrics for small businesses." />
  <meta name="robots" content="index, follow" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="canonical" href="https://example.com/email-marketing-guide" />
  <meta property="og:title" content="Email Marketing Guide" />
  <script type="application/ld+json">
  {"@context":"https://schema.org","@type":"Article","headline":"Email Marketing Guide","datePublished":"2026-01-05","author":{"@type":"Person","name":"Alex"}}
  </script>
</head>
<body>
  <nav><a href="/other">nav link</a></nav>
  <main>
    <article>
      <h1>Email Marketing Guide</h1>
      <p>This guide covers email marketing strategy for businesses that want to grow their audience with permission-based campaigns.</p>
      <h2>Building your list</h2>
      <p>Collect addresses with double opt-in forms and offer a genuine lead magnet that matches your audience intent.</p>
      <img src="/images/list-building.png" alt="List building workflow diagram" />
      <img src="IMG_1234.jpg" />
      <h3>Segmentation</h3>
      <p>Segment by engagement and interest so every message feels personal and relevant to the subscriber.</p>
      <h5>Deep heading (skipped level)</h5>
      <p>More content here about automation workflows and metrics.</p>
      <a href="/related/post">A related post about subject lines</a>
      <a href="https://external-authority.org/report">External research report</a>
    </article>
  </main>
</body>
</html>`;

describe('HTML metadata extraction (spec §6.3)', () => {
  const page = extractPage(HTML, 'https://example.com/email-marketing-guide');

  it('extracts title, meta description, robots, canonical, viewport, lang', () => {
    expect(page.title).toBe('Email Marketing Guide 2026 | Example');
    expect(page.titleLength).toBe(36);
    expect(page.metaDescription).toMatch(/^A complete guide/);
    expect(page.metaRobots).toBe('index, follow');
    expect(page.canonical).toBe('https://example.com/email-marketing-guide');
    expect(page.viewport).toContain('width=device-width');
    expect(page.lang).toBe('en');
  });

  it('extracts H1 exactly once and the heading structure', () => {
    expect(page.h1).toEqual(['Email Marketing Guide']);
    expect(page.headings.map((h) => h.level)).toEqual([1, 2, 3, 5]);
  });

  it('extracts main content excluding nav', () => {
    expect(page.wordCount).toBeGreaterThan(60);
    expect(page.text).not.toContain('nav link');
    expect(page.text).toContain('double opt-in');
    expect(page.firstParagraph).toContain('permission-based');
  });

  it('extracts images with alt text and filenames', () => {
    expect(page.images.length).toBe(2);
    expect(page.images[0].alt).toContain('workflow');
    expect(page.images[1].alt).toBeNull();
    expect(page.images[1].filename).toBe('IMG_1234.jpg');
  });

  it('classifies internal vs external links', () => {
    expect(page.internalLinks.length).toBe(2); // /other (nav) + /related/post
    expect(page.externalLinks.length).toBe(1);
    expect(page.externalLinks[0].href).toContain('external-authority.org');
  });

  it('parses JSON-LD and og tags', () => {
    expect(page.jsonLd.length).toBe(1);
    expect((page.jsonLd[0] as { '@type'?: string })['@type']).toBe('Article');
    expect(page.ogTags['og:title']).toBe('Email Marketing Guide');
  });

  it('marks https and no mixed content', () => {
    expect(page.https).toBe(true);
    expect(page.mixedContent.length).toBe(0);
  });

  it('handles malformed HTML gracefully', () => {
    const minimal = extractPage('<html><body><h1>Only heading</h1></body></html>', 'https://example.com/x');
    expect(minimal.title).toBeNull();
    expect(minimal.h1).toEqual(['Only heading']);
    expect(minimal.wordCount).toBe(2);
  });
});
