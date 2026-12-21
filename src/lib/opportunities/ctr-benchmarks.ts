/**
 * CTR benchmarks by average position bucket (spec §7.2).
 * These are INTERNAL BENCHMARK ESTIMATES derived from widely published
 * aggregate studies — clearly labeled as estimates in the UI, distinct
 * from any measured data.
 */

export interface CtrBenchmark {
  positionBucket: string;
  minPosition: number;
  maxPosition: number;
  expectedCtr: number; // fraction, e.g. 0.25
  label: string;
}

export const CTR_BENCHMARKS: CtrBenchmark[] = [
  { positionBucket: '1', minPosition: 1, maxPosition: 1, expectedCtr: 0.28, label: 'Position 1 (est.)' },
  { positionBucket: '2', minPosition: 2, maxPosition: 2, expectedCtr: 0.15, label: 'Position 2 (est.)' },
  { positionBucket: '3', minPosition: 3, maxPosition: 3, expectedCtr: 0.09, label: 'Position 3 (est.)' },
  { positionBucket: '4-5', minPosition: 4, maxPosition: 5, expectedCtr: 0.06, label: 'Positions 4-5 (est.)' },
  { positionBucket: '6-10', minPosition: 6, maxPosition: 10, expectedCtr: 0.035, label: 'Positions 6-10 (est.)' },
  { positionBucket: '11-20', minPosition: 11, maxPosition: 20, expectedCtr: 0.02, label: 'Positions 11-20 (est.)' },
  { positionBucket: '21-50', minPosition: 21, maxPosition: 50, expectedCtr: 0.008, label: 'Positions 21-50 (est.)' },
];

export const CTR_BENCHMARK_SOURCE =
  'Internal benchmark estimates from aggregated industry CTR studies (e.g. Advanced Web Ranking / Backlinko style curves). Estimates — not your measured data.';

export function benchmarkForPosition(position: number): CtrBenchmark {
  for (const b of CTR_BENCHMARKS) {
    if (position >= b.minPosition && position <= b.maxPosition) return b;
  }
  return CTR_BENCHMARKS[CTR_BENCHMARKS.length - 1];
}

/**
 * A "low CTR" page must have meaningful impressions, a relevant position
 * (1-20) and CTR clearly below the benchmark (< 70% of expected).
 */
export function isLowCtr(actualCtr: number, avgPosition: number, impressions: number, minImpressions = 500): boolean {
  if (impressions < minImpressions) return false;
  if (avgPosition < 1 || avgPosition > 20) return false;
  const benchmark = benchmarkForPosition(avgPosition);
  return actualCtr < benchmark.expectedCtr * 0.7;
}

export function ctrDeficit(actualCtr: number, avgPosition: number): number {
  const benchmark = benchmarkForPosition(avgPosition);
  return Math.max(0, benchmark.expectedCtr - actualCtr);
}
