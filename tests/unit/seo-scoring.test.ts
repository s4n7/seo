import { describe, it, expect } from 'vitest';
import { computePageScore, aggregateSiteScore, SCORING_METHODOLOGY } from '@/lib/seo/scoring/audit-score';
import { analyzeContentQuality, findNearDuplicates, depthLabel, type ContentQualityResult } from '@/lib/seo/analysis/content';
import { analyzeReadability } from '@/lib/seo/analysis/readability';
import type { SeoIssue, StructuredDataFinding, PagePerformance } from '@/types/domain';

const issue = (severity: SeoIssue['severity'], category: SeoIssue['category'] = 'technical'): SeoIssue => ({
  category,
  code: 'test',
  title: 'test issue',
  description: 'd',
  severity,
  priority: 'P1',
  evidence: '',
  recommendation: '',
  example: null,
  url: 'https://example.com',
  dataSource: 'rules-engine',
});

const emptyPerf: PagePerformance = {
  psiAvailable: false,
  fieldDataAvailable: false,
  lcp: { name: 'LCP', value: null, unit: 's', score: 'unavailable', dataKind: 'unavailable' },
  inp: { name: 'INP', value: null, unit: 'ms', score: 'unavailable', dataKind: 'unavailable' },
  cls: { name: 'CLS', value: null, unit: '', score: 'unavailable', dataKind: 'unavailable' },
  fcp: { name: 'FCP', value: null, unit: 's', score: 'unavailable', dataKind: 'unavailable' },
  speedIndex: { name: 'SI', value: null, unit: 's', score: 'unavailable', dataKind: 'unavailable' },
  totalBlockingTime: { name: 'TBT', value: null, unit: 'ms', score: 'unavailable', dataKind: 'unavailable' },
  performanceScore: null,
  source: null,
};

const content: ContentQualityResult = {
  issues: [],
  measured: true,
  depthLabel: 'standard',
  freshness: null,
  aiAnalysisUsed: false,
  aiAnalysis: null,
  notes: [],
};

const sd = (present: boolean, valid: boolean): StructuredDataFinding => ({ type: 'Article', present, valid, issues: [], recommendation: null });

const baseInput = {
  technicalIssues: [] as SeoIssue[],
  onPageIssues: [] as SeoIssue[],
  contentIssues: [] as SeoIssue[],
  structuredDataIssues: [] as SeoIssue[],
  linking: { internalLinkCount: 6, brokenInternalLinks: 0, orphanCandidate: false, anchorVariety: 0.6 },
  content,
  readability: { fleschScore: 85 },
  structuredData: [sd(true, true), { type: 'BreadcrumbList', present: true, valid: true, issues: [], recommendation: null }, { type: 'WebSite', present: true, valid: true, issues: [], recommendation: null }] as StructuredDataFinding[],
  performance: emptyPerf,
  measured: { content: true },
};

describe('SEO audit scoring (spec §6.6)', () => {
  it('scores 100 for a clean page (good readability, 3 valid schema types, healthy linking)', () => {
    const result = computePageScore(baseInput);
    expect(result.overall).toBe(100);
    // Performance is legitimately unmeasured (no PageSpeed data) and excluded
    // from the total via renormalization.
    expect(result.categories.find((c) => c.category === 'performance')?.measured).toBe(false);
    expect(result.measuredCategories).not.toContain('performance');
    expect(result.categories.filter((c) => c.category !== 'performance').every((c) => c.measured)).toBe(true);
  });

  it('penalizes by severity: critical > high > medium > low (amplified with 5 issues)', () => {
    const many = (severity: SeoIssue['severity']) => Array.from({ length: 5 }, () => issue(severity));
    const critical = computePageScore({ ...baseInput, technicalIssues: many('critical') });
    const high = computePageScore({ ...baseInput, technicalIssues: many('high') });
    const medium = computePageScore({ ...baseInput, technicalIssues: many('medium') });
    const low = computePageScore({ ...baseInput, technicalIssues: many('low') });
    expect(critical.overall).toBeLessThan(high.overall);
    expect(high.overall).toBeLessThan(medium.overall);
    expect(medium.overall).toBeLessThanOrEqual(low.overall);
    expect(low.overall).toBeLessThan(100);
  });

  it('floors at 0 with many critical issues', () => {
    const result = computePageScore({ ...baseInput, technicalIssues: Array.from({ length: 8 }, () => issue('critical')) });
    expect(result.overall).toBeGreaterThanOrEqual(0);
  });

  it('excludes unmeasured categories and renormalizes (spec: "mark unavailable and normalize")', () => {
    const measured = computePageScore(baseInput);
    const psiInput = { ...baseInput, performance: { ...emptyPerf, psiAvailable: true, performanceScore: 100 } as PagePerformance };
    const withPsi = computePageScore(psiInput);
    // With PSI available at a perfect score, the overall cannot decrease — it is
    // normalized across 6 categories at 100 => also 100.
    expect(withPsi.overall).toBe(100);
    expect(measured.categories.find((c) => c.category === 'performance')?.measured).toBe(false);
    expect(withPsi.categories.find((c) => c.category === 'performance')?.measured).toBe(true);
  });

  it('content unmeasured excludes the content category', () => {
    const result = computePageScore({ ...baseInput, measured: { content: false }, content: { ...content, measured: false } });
    expect(result.categories.find((c) => c.category === 'content_quality')?.measured).toBe(false);
    expect(result.measuredCategories).not.toContain('content_quality');
  });

  it('reports methodology text (never presented as a Google ranking score)', () => {
    expect(SCORING_METHODOLOGY).toMatch(/internal diagnostic/i);
    expect(SCORING_METHODOLOGY).toMatch(/not a Google ranking score/i);
    expect(computePageScore(baseInput).methodology).toBe(SCORING_METHODOLOGY);
  });

  it('aggregateSiteScore averages page scores', () => {
    expect(aggregateSiteScore([80, 90])).toBe(85);
    expect(aggregateSiteScore([])).toBe(0);
  });
});

describe('readability', () => {
  it('scores simple text high and complex text low', () => {
    const simple = analyzeReadability(
      'The cat sat on the mat. It was warm. The cat liked the sun. Dogs run fast too. Birds sing all day long. We walk in the park every morning and enjoy it.'
    );
    const complex = analyzeReadability(
      'Notwithstanding the inherent methodological complexities, the institutional implementation demonstrably necessitates comprehensive multidimensional collaboration infrastructure. Furthermore, aforementioned administrative frameworks necessarily facilitate interdisciplinary paradigmatic utilization. Consequently, organizations increasingly prioritize methodologically sophisticated implementation strategies.'
    );
    expect(simple.fleschScore).not.toBeNull();
    expect(complex.fleschScore).not.toBeNull();
    expect(simple.fleschScore!).toBeGreaterThan(complex.fleschScore!);
  });

  it('returns null when there is not enough text', () => {
    expect(analyzeReadability('Too short.').fleschScore).toBeNull();
  });
});

describe('content quality', () => {
  it('labels depth correctly', () => {
    expect(depthLabel(100)).toBe('thin');
    expect(depthLabel(500)).toBe('standard');
    expect(depthLabel(1000)).toBe('in-depth');
    expect(depthLabel(3000)).toBe('comprehensive');
  });

  it('flags stale content without updates', () => {
    const old = new Date(Date.now() - 3 * 365 * 86400000).toISOString();
    const page = {
      title: 'T',
      titleLength: 1,
      metaDescription: null,
      metaDescriptionLength: 0,
      metaRobots: null,
      canonical: null,
      lang: 'en',
      viewport: 'width=device-width',
      charset: null,
      h1: ['T'],
      headings: [{ level: 2, text: 's' }],
      jsonLd: [],
      microdataItemCount: 0,
      text: 'word '.repeat(600),
      wordCount: 600,
      firstParagraph: null,
      images: [],
      internalLinks: [],
      externalLinks: [],
      mixedContent: [],
      https: true,
      publishedTime: old,
      modifiedTime: null,
      ogTags: {},
    };
    const result = analyzeContentQuality(page, 'https://example.com', null);
    expect(result.issues.some((i) => i.code === 'content_stale')).toBe(true);
    expect(result.freshness).toContain('months ago');
  });

  it('detects near-duplicate pages via shingles', () => {
    const textA = Array.from({ length: 50 }, (_, i) => `This article discusses topic number ${i} in careful detail.`).join(' ');
    const textB = textA; // exact duplicate content on another URL
    const different = Array.from({ length: 50 }, (_, i) => `Gardening requires patience and the right tools for season ${i}.`).join(' ');
    const dup = findNearDuplicates([
      { url: 'https://example.com/a', text: textA },
      { url: 'https://example.com/a-copy', text: textB },
      { url: 'https://example.com/b', text: different },
    ]);
    expect(dup.length).toBe(1);
    expect(dup[0].similarity).toBeGreaterThan(0.9);
  });
});
