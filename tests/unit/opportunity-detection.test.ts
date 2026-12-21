import { describe, it, expect } from 'vitest';
import { detectOpportunities, type GscRow } from '@/lib/opportunities/detection';
import { benchmarkForPosition, isLowCtr, CTR_BENCHMARK_SOURCE } from '@/lib/opportunities/ctr-benchmarks';
import { scoreOpportunity, priorityForScore, OPPORTUNITY_SCORING_METHODOLOGY } from '@/lib/opportunities/scoring';

function row(overrides: Partial<GscRow> = {}): GscRow {
  return {
    query: 'email marketing',
    page: 'https://example.com/guide',
    date: '2026-01-01',
    clicks: 10,
    impressions: 1000,
    ctr: 0.01,
    position: 8,
    device: null,
    country: null,
    ...overrides,
  };
}

describe('CTR benchmarks (spec §7.2) — labeled estimates', () => {
  it('provides benchmarks per position bucket', () => {
    expect(benchmarkForPosition(1).expectedCtr).toBeGreaterThan(benchmarkForPosition(5).expectedCtr);
    expect(benchmarkForPosition(8).positionBucket).toBe('6-10');
  });

  it('requires meaningful impressions and relevant positions for low-CTR detection', () => {
    expect(isLowCtr(0.005, 5, 1000)).toBe(true); // 0.5% at pos 5 vs ~6% benchmark
    expect(isLowCtr(0.06, 5, 1000)).toBe(false);
    expect(isLowCtr(0.005, 5, 100)).toBe(false); // too few impressions
    expect(isLowCtr(0.005, 25, 1000)).toBe(false); // position beyond 20
  });

  it('declares benchmarks as internal estimates, not measured data', () => {
    expect(CTR_BENCHMARK_SOURCE).toMatch(/estimates/i);
  });
});

describe('opportunity detection from GSC data (spec §7.1)', () => {
  it('detects pages ranking 5-20 with meaningful impressions', () => {
    const result = detectOpportunities([row({ position: 11, impressions: 2000, clicks: 20 })]);
    expect(result.opportunities.some((o) => o.type === 'ranking_positions_5_20')).toBe(true);
  });

  it('detects pages ranking 3-10 with improvement potential', () => {
    const result = detectOpportunities([row({ position: 6, impressions: 3000, clicks: 60 })]);
    expect(result.opportunities.some((o) => o.type === 'ranking_positions_3_10')).toBe(true);
  });

  it('detects low CTR pages with benchmark evidence', () => {
    const result = detectOpportunities([row({ position: 3, impressions: 5000, clicks: 25 })]); // 0.5% vs ~9%
    const lowCtr = result.opportunities.find((o) => o.type === 'low_ctr');
    expect(lowCtr).toBeDefined();
    expect(lowCtr?.recommendedAction).toMatch(/title/i);
    expect(lowCtr?.difficulty).toBe('easy');
  });

  it('detects declining impressions between period halves', () => {
    const rows = [
      row({ date: '2026-01-01', impressions: 2000, clicks: 20 }),
      row({ date: '2026-01-02', impressions: 1800, clicks: 18 }),
      row({ date: '2026-02-01', impressions: 600, clicks: 6 }),
      row({ date: '2026-02-02', impressions: 400, clicks: 4 }),
    ];
    const result = detectOpportunities(rows);
    expect(result.opportunities.some((o) => o.type === 'declining_impressions')).toBe(true);
  });

  it('detects cannibalization when two pages split a query', () => {
    const rows = [
      row({ page: 'https://example.com/a', impressions: 800, clicks: 15, position: 6 }),
      row({ page: 'https://example.com/b', impressions: 700, clicks: 10, position: 9 }),
    ];
    const result = detectOpportunities(rows);
    const cann = result.opportunities.find((o) => o.type === 'cannibalization');
    expect(cann).toBeDefined();
    // Spec: never recommend merging solely because pages share keywords.
    expect(cann?.recommendedAction).toMatch(/Do NOT merge just because/i);
  });

  it('detects multi-keyword pages (5+ queries with 100+ impressions)', () => {
    const queries = ['email marketing', 'email marketing guide', 'email automation', 'email segmentation', 'email tips', 'email strategy'];
    const rows = queries.map((q, i) => row({ query: q, impressions: 200 + i * 10, clicks: 2 + i, position: 9 + i }));
    const result = detectOpportunities(rows);
    expect(result.opportunities.some((o) => o.type === 'multi_keyword_page')).toBe(true);
  });

  it('detects keyword gaps: real demand with weak presence', () => {
    const result = detectOpportunities([row({ query: 'what is dmarc', impressions: 2000, clicks: 5, position: 18 })]);
    expect(result.opportunities.some((o) => o.type === 'keyword_gap')).toBe(true);
  });

  it('returns empty results and a note with no data (never fabricates)', () => {
    const result = detectOpportunities([]);
    expect(result.opportunities.length).toBe(0);
    expect(result.notes.some((n) => /No Search Console data/i.test(n))).toBe(true);
  });

  it('evidence contains only measured GSC numbers', () => {
    const result = detectOpportunities([row({ position: 11, impressions: 2000, clicks: 20 })]);
    const opp = result.opportunities[0];
    expect(opp.evidence.impressions).toBe(2000);
    expect(opp.evidence.clicks).toBe(20);
    expect(opp.evidence.avgPosition).toBe(11);
  });

  it('opportunities are sorted by score and capped at 100', () => {
    const rows: GscRow[] = [];
    for (let i = 0; i < 200; i++) {
      rows.push(row({ page: `https://example.com/p${i}`, query: `query ${i}`, impressions: 1000, clicks: 10, position: 12 }));
    }
    const result = detectOpportunities(rows);
    expect(result.opportunities.length).toBeLessThanOrEqual(100);
    const scores = result.opportunities.map((o) => o.opportunityScore);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it('explanations never guarantee rankings or traffic', () => {
    const result = detectOpportunities([row({ position: 11, impressions: 2000, clicks: 20 })]);
    for (const o of result.opportunities) {
      // Only negated uses ("not a guarantee") are allowed.
      expect(o.explanation).not.toMatch(/will guarantee|guaranteed to|we guarantee/i);
      expect(o.recommendedAction).not.toMatch(/will guarantee|guaranteed to|we guarantee/i);
    }
  });
});

describe('opportunity scoring (spec §7.5)', () => {
  it('scores within 0-100 and maps to priorities', () => {
    const score = scoreOpportunity({ impressions: 5000, clicks: 50, avgPosition: 8, difficulty: 'easy', confidence: 85 });
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThanOrEqual(100);
    expect(priorityForScore(90)).toBe('P1');
    expect(priorityForScore(50)).toBe('P2');
    expect(priorityForScore(20)).toBe('P3');
  });

  it('easy implementation scores higher than hard at equal data', () => {
    const easy = scoreOpportunity({ impressions: 5000, clicks: 50, avgPosition: 8, difficulty: 'easy', confidence: 85 });
    const hard = scoreOpportunity({ impressions: 5000, clicks: 50, avgPosition: 8, difficulty: 'hard', confidence: 85 });
    expect(easy).toBeGreaterThan(hard);
  });

  it('low confidence damps the score', () => {
    const confident = scoreOpportunity({ impressions: 5000, clicks: 50, avgPosition: 8, difficulty: 'easy', confidence: 95 });
    const uncertain = scoreOpportunity({ impressions: 5000, clicks: 50, avgPosition: 8, difficulty: 'easy', confidence: 20 });
    expect(confident).toBeGreaterThan(uncertain);
  });

  it('documents methodology (no guarantees)', () => {
    expect(OPPORTUNITY_SCORING_METHODOLOGY).toMatch(/does not predict or guarantee/i);
  });
});
