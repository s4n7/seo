import { describe, it, expect } from 'vitest';
import { flattenJsonLd, validateSchemaNode, analyzeStructuredData, generateStructuredDataRecommendations } from '@/lib/seo/analysis/structured-data';
import { extractPage } from '@/lib/seo/analysis/extract';

describe('structured data validation (spec §6.5)', () => {
  it('flattens @graph arrays and nested @type lists', () => {
    const nodes = flattenJsonLd([
      { '@graph': [{ '@type': 'Article', headline: 'A' }, { '@type': 'Organization', name: 'B' }] },
      { '@type': ['WebSite', 'Thing'] },
      { noType: true },
    ]);
    const types = nodes.map((n) => n.type).filter(Boolean);
    expect(types).toContain('Article');
    expect(types).toContain('Organization');
    expect(types).toContain('WebSite');
    expect(types).toContain('Thing');
  });

  it('validates required properties per type', () => {
    expect(validateSchemaNode('Article', { headline: 'x', datePublished: 'y', author: 'z' }).valid).toBe(true);
    const missingAuthor = validateSchemaNode('Article', { headline: 'x', datePublished: 'y' });
    expect(missingAuthor.valid).toBe(false);
    expect(missingAuthor.issues[0]).toMatch(/author/i);
    expect(validateSchemaNode('FAQPage', {}).issues[0]).toMatch(/mainEntity/i);
    expect(validateSchemaNode('BreadcrumbList', { itemListElement: [1] }).valid).toBe(true);
  });

  it('detects present vs absent types on a page (spec list)', () => {
    const html = `<html><head><script type="application/ld+json">{"@type":"BlogPosting","headline":"H","datePublished":"2026-01-01","author":{"@type":"Person","name":"A"}}</script></head><body></body></html>`;
    const page = extractPage(html, 'https://example.com/post');
    const findings = analyzeStructuredData(page);
    const blog = findings.find((f) => f.type === 'BlogPosting');
    expect(blog?.present).toBe(true);
    expect(blog?.valid).toBe(true);
    const product = findings.find((f) => f.type === 'Product');
    expect(product?.present).toBe(false);
  });

  it('flags invalid schema with a recommendation', () => {
    const html = `<html><head><script type="application/ld+json">{"@type":"Article","headline":"Missing dates"}</script></head><body></body></html>`;
    const page = extractPage(html, 'https://example.com/post');
    const article = analyzeStructuredData(page).find((f) => f.type === 'Article');
    expect(article?.present).toBe(true);
    expect(article?.valid).toBe(false);
    expect(article?.recommendation).toMatch(/datePublished|author/i);
  });

  it('recommends Article + Breadcrumb + FAQ only when genuinely supported (never misleading)', () => {
    const articlePage = extractPage(
      `<html><head><title>T</title></head><body><main><article><h1>How to do X</h1><p>${'Long content. '.repeat(200)}</p><h2>What is X?</h2><p>answer</p><h2>Why does X matter?</h2><p>answer</p></article></main></body></html>`,
      'https://example.com/how-to-x'
    );
    const recs = generateStructuredDataRecommendations(articlePage, 'https://example.com/how-to-x', 'Example');
    expect(recs.map((r) => r.type)).toContain('Article');
    expect(recs.map((r) => r.type)).toContain('FAQPage'); // question-shaped headings exist
    expect(recs.map((r) => r.type)).toContain('BreadcrumbList');

    const thinPage = extractPage('<html><body><p>short</p></body></html>', 'https://example.com/short');
    const thinRecs = generateStructuredDataRecommendations(thinPage, 'https://example.com/short', null);
    expect(thinRecs.map((r) => r.type)).not.toContain('Article'); // not an article — no misleading markup
  });
});
