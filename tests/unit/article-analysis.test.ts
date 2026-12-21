import { describe, it, expect } from 'vitest';
import { analyzeArticle, ARTICLE_SCORING_METHODOLOGY } from '@/lib/articles/analyze';

const ARTICLE = `# Complete Guide to Email Marketing

Email marketing remains the highest-ROI channel for small businesses. This guide covers list building, segmentation and automation with practical examples. When you understand your audience, every campaign improves.

## Building an email list

Collect addresses with double opt-in forms. Offer a genuine lead magnet that matches search intent. Never buy lists — they damage deliverability and violate GDPR.

### Double opt-in benefits

Double opt-in confirms real interest and protects sender reputation. [See our deliverability guide](/email-deliverability) for details.

## Segmentation strategies

Segment by engagement level. A 2026 industry study by the [Email Research Council](https://example-research.org/report) found segmented campaigns earn 2x revenue.

## Metrics to track

Track open rate, click rate and list growth. Review [external benchmarks](https://benchmarks.example.org) quarterly.

## Conclusion

Email marketing compounds: better lists, better segments, better results. Start with double opt-in today.

## FAQ

**What is double opt-in?**

Double opt-in sends a confirmation email before subscribing a new address.

**How often should I send emails?**

Most audiences tolerate one to four sends per month.`;

describe('article analysis (spec §10.2/§10.3)', () => {
  const result = analyzeArticle({ content: ARTICLE, proposedTitle: 'Complete Guide to Email Marketing (2026)', focusKeyword: 'email marketing' });

  it('computes a score within 0-100 with the 7 weighted categories', () => {
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.categories.length).toBe(7);
    const totalWeight = result.categories.reduce((a, c) => a + c.weight, 0);
    expect(Math.round(totalWeight * 100)).toBe(100);
  });

  it('detects keyword placement across title/H1/intro', () => {
    expect(result.facts.keyword?.inTitle).toBe(true);
    expect(result.facts.keyword?.inH1).toBe(true);
    expect(result.facts.keyword?.inIntroduction).toBe(true);
    expect(result.facts.keyword?.density).toBeGreaterThan(0);
  });

  it('detects FAQ, conclusion, internal and external links, images', () => {
    expect(result.facts.faqSection).toBe(true);
    expect(result.facts.conclusionSection).toBe(true);
    expect(result.facts.internalLinkCount).toBe(1);
    expect(result.facts.externalLinkCount).toBeGreaterThanOrEqual(2);
    expect(result.facts.imageCount).toBe(0);
  });

  it('PENALIZES keyword stuffing rather than rewarding it', () => {
    const stuffed = `${'Email marketing is great because email marketing helps. '.repeat(40)}\n\n## Section\n\nMore email marketing email marketing email marketing.`;
    const stuffedResult = analyzeArticle({ content: stuffed, proposedTitle: 'Email Marketing Email Marketing', focusKeyword: 'email marketing' });
    expect(stuffedResult.facts.keyword?.stuffing).toBe(true);
    expect(stuffedResult.issues.some((i) => i.code === 'keyword_stuffing')).toBe(true);
    const cleanScore = result.categories.find((c) => c.category === 'keyword_optimization')?.score ?? 0;
    const stuffedScore = stuffedResult.categories.find((c) => c.category === 'keyword_optimization')?.score ?? 0;
    expect(stuffedScore).toBeLessThan(cleanScore);
  });

  it('flags structural problems on a minimal article', () => {
    const minimal = analyzeArticle({ content: 'Just a short paragraph.', focusKeyword: null });
    expect(minimal.issues.map((i) => i.code)).toContain('article_short');
    expect(minimal.issues.map((i) => i.code)).toContain('h1_missing');
    expect(minimal.issues.map((i) => i.code)).toContain('title_missing');
    expect(minimal.issues.map((i) => i.code)).toContain('internal_links_none');
  });

  it('reports a score without a focus keyword (keyword category degrades gracefully)', () => {
    const noKeyword = analyzeArticle({ content: ARTICLE, proposedTitle: 'Guide' });
    expect(noKeyword.categories.find((c) => c.category === 'keyword_optimization')?.score ?? 100).toBeLessThan(60);
  });

  it('documents the methodology (repetition penalized, not rewarded)', () => {
    expect(ARTICLE_SCORING_METHODOLOGY).toMatch(/REDUCES the score/i);
    expect(result.methodology).toContain(ARTICLE_SCORING_METHODOLOGY);
  });

  it('classifies dominant intent deterministically', () => {
    expect(result.facts.intent).toBe('informational');
    const commercial = analyzeArticle({ content: '# Best CRM Software\n\nCompare the top CRM tools.', topic: 'best crm software' });
    expect(commercial.facts.intent).toBe('commercial');
  });
});
