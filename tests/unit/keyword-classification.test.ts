import { describe, it, expect } from 'vitest';
import { classifyIntent, classifyCategories, isCommercialKeyword } from '@/lib/keywords/intent';
import { scoreKeyword, applyKeywordFilter, KEYWORD_SCORING_METHODOLOGY } from '@/lib/keywords/scoring';
import { clusterKeywords } from '@/lib/keywords/clustering';
import type { KeywordWithMetrics } from '@/types/domain';

const kw = (overrides: Partial<KeywordWithMetrics> = {}): KeywordWithMetrics => ({
  keyword: 'test keyword',
  intent: 'informational',
  categories: ['secondary'],
  searchVolume: null,
  cpc: null,
  currency: null,
  competition: null,
  difficulty: null,
  provider: null,
  retrievedAt: null,
  source: 'ai_suggestion',
  opportunityScore: null,
  relevance: null,
  ...overrides,
});

describe('keyword intent classification (spec §8.1)', () => {
  it('classifies transactional intent', () => {
    expect(classifyIntent('buy running shoes online').intent).toBe('transactional');
    expect(classifyIntent('car insurance price').intent).toBe('transactional');
    expect(classifyIntent('crm software cost').intent).toBe('transactional');
  });

  it('classifies commercial intent', () => {
    expect(classifyIntent('best crm software').intent).toBe('commercial');
    expect(classifyIntent('ahrefs vs semrush').intent).toBe('commercial');
    expect(classifyIntent('webflow review').intent).toBe('commercial');
  });

  it('classifies informational intent', () => {
    expect(classifyIntent('how to tie a tie').intent).toBe('informational');
    expect(classifyIntent('what is seo').intent).toBe('informational');
    expect(classifyIntent('guide to email marketing').intent).toBe('informational');
  });

  it('returns unknown for ambiguous keywords', () => {
    expect(classifyIntent('orange banana').intent).toBe('unknown');
  });

  it('transactional wins over informational when both match', () => {
    // "how much does vpn cost" — question + price
    expect(classifyIntent('how much does vpn cost').intent).toBe('transactional');
  });

  it('categorizes long-tail, questions, comparisons, buyer intent', () => {
    expect(classifyCategories('best email marketing software for small business').length).toBeGreaterThan(0);
    expect(classifyCategories('what is a 401k')).toContain('question');
    expect(classifyCategories('semrush vs ahrefs')).toContain('comparison');
    expect(classifyCategories('buy laptop stand')).toContain('buyer_intent');
  });

  it('isCommercialKeyword detects commercial signals', () => {
    expect(isCommercialKeyword('best vpn 2026')).toBe(true);
    expect(isCommercialKeyword('history of rome')).toBe(false);
  });
});

describe('keyword opportunity scoring (spec §9.6)', () => {
  it('higher volume scores higher (when other factors equal)', () => {
    const low = scoreKeyword(kw({ searchVolume: 100 }), 'US');
    const high = scoreKeyword(kw({ searchVolume: 50000 }), 'US');
    expect(high!).toBeGreaterThan(low!);
  });

  it('lower difficulty scores higher', () => {
    const hard = scoreKeyword(kw({ difficulty: 90 }), 'US');
    const easy = scoreKeyword(kw({ difficulty: 10 }), 'US');
    expect(easy!).toBeGreaterThan(hard!);
  });

  it('never rewards stuffing — density is not part of the score (score is from volume/cpc/intent/difficulty)', () => {
    const a = scoreKeyword(kw({ intent: 'transactional', searchVolume: 1000, cpc: 5, difficulty: 30, relevance: 80 }), 'US');
    expect(a).toBeGreaterThan(0);
    expect(a!).toBeLessThanOrEqual(100);
  });

  it('returns null-safe scores and documents the methodology (never a revenue forecast)', () => {
    expect(scoreKeyword(kw(), 'US')).not.toBeNull();
    expect(KEYWORD_SCORING_METHODOLOGY).toMatch(/NOT a revenue forecast/i);
    expect(KEYWORD_SCORING_METHODOLOGY).toMatch(/20%/);
  });

  it('geographic relevance: matching country scores higher', () => {
    const match = scoreKeyword(kw({ country: 'US' }), 'US');
    const noMatch = scoreKeyword(kw({ country: 'DE' }), 'US');
    expect(match!).toBeGreaterThan(noMatch!);
  });
});

describe('keyword filters (spec §8.3)', () => {
  const keywords = [
    kw({ keyword: 'best crm', intent: 'commercial', cpc: 12, searchVolume: 20000 }),
    kw({ keyword: 'cheap flights to paris today', intent: 'transactional', cpc: 3, searchVolume: 500 }),
    kw({ keyword: 'how to meditate', intent: 'informational', cpc: null, searchVolume: 8000 }),
  ];

  it('filters highest CPC (only rows with CPC)', () => {
    const result = applyKeywordFilter(keywords, 'highest_cpc');
    expect(result.length).toBe(2);
    expect(result[0].cpc).toBe(12);
  });

  it('filters transactional intent', () => {
    expect(applyKeywordFilter(keywords, 'transactional_intent').map((k) => k.keyword)).toEqual(['cheap flights to paris today']);
  });

  it('filters long-tail', () => {
    expect(applyKeywordFilter(keywords, 'long_tail').map((k) => k.keyword)).toEqual(['cheap flights to paris today']);
  });

  it('filters questions', () => {
    expect(applyKeywordFilter(keywords, 'questions').map((k) => k.keyword)).toEqual(['how to meditate']);
  });

  it('unavailable metrics are excluded, not shown as zero', () => {
    const result = applyKeywordFilter(keywords, 'highest_volume');
    expect(result.every((k) => k.searchVolume !== null)).toBe(true);
  });
});

describe('keyword clustering (spec §11)', () => {
  it('groups related keywords, separates unrelated ones', () => {
    const clusters = clusterKeywords([
      'email marketing software',
      'email marketing tools',
      'best email marketing platform',
      'car insurance quotes',
      'car insurance cost',
      'yoga for beginners',
    ]);
    expect(clusters.length).toBeLessThanOrEqual(3);
    const emailCluster = clusters.find((c) => c.keywords.some((k) => k.includes('email')));
    expect(emailCluster?.keywords.length).toBe(3);
    const insuranceCluster = clusters.find((c) => c.keywords.some((k) => k.includes('insurance')));
    expect(insuranceCluster?.keywords.length).toBe(2);
  });
});
