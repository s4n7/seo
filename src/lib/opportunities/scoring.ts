import type { SeoOpportunity, OpportunityType, IssuePriority } from '@/types/domain';
import { clamp } from '@/lib/utils';
import { benchmarkForPosition } from './ctr-benchmarks';

/**
 * Opportunity scoring (spec §7.5): transparent 0–100 score.
 * Factors: traffic opportunity, search demand (impressions), current ranking,
 * intent/commercial relevance, implementation difficulty (inverse), confidence.
 * Every input is a real GSC measurement or an explicitly labeled factor.
 * Scores express potential attention priority — NEVER a traffic guarantee.
 */

export const OPPORTUNITY_SCORING_METHODOLOGY = `Score 0–100 = traffic opportunity 30% + search demand (impressions) 25% + current ranking momentum 20% + commercial relevance 15% + implementation ease 10%. All inputs are Search Console measurements or labeled benchmark estimates. The score prioritizes attention; it does not predict or guarantee traffic.`;

export interface ScoringInputs {
  impressions: number;
  clicks: number;
  avgPosition: number | null;
  /** Impression trend fraction: >0 growing, <0 declining. */
  impressionTrend?: number | null;
  queryCount?: number;
  difficulty: 'easy' | 'medium' | 'hard';
  commercialRelevance?: number; // 0-100
  confidence: number; // 0-100
}

/** Log-scale impression score: 100 impressions ≈ 20, 10k ≈ 85, 100k+ ≈ 100. */
function demandScore(impressions: number): number {
  if (impressions <= 0) return 0;
  return clamp(Math.round((Math.log10(impressions + 1) / 5) * 100));
}

function trafficOpportunityScore(inputs: ScoringInputs): number {
  // Potential click uplift if CTR/ranking moved to a realistic better state.
  const impressions = inputs.impressions;
  const clicks = inputs.clicks;
  if (impressions <= 0) return 0;
  const ctr = clicks / impressions;
  let targetCtr = ctr;
  if (inputs.avgPosition !== null) {
    const pos = inputs.avgPosition;
    const targetPos = Math.max(1, Math.min(3, Math.floor(pos / 2)));
    targetCtr = Math.max(ctr, benchmarkForPosition(targetPos).expectedCtr * 0.9);
  } else {
    targetCtr = Math.max(ctr, 0.05);
  }
  const uplift = (targetCtr - ctr) * impressions;
  // Log scale: 50 extra clicks ≈ 60, 500 ≈ 90, 5000 ≈ 100
  if (uplift <= 0) return 15;
  return clamp(Math.round((Math.log10(uplift + 1) / 3.7) * 100 + 20));
}

function rankingMomentumScore(avgPosition: number | null, impressions: number): number {
  if (avgPosition === null) return 20;
  // Positions 4-15 = sweet spot (visible but improvable).
  if (avgPosition >= 4 && avgPosition <= 15) return 90;
  if (avgPosition >= 16 && avgPosition <= 30) return 65;
  if (avgPosition >= 1 && avgPosition <= 3) return impressions > 1000 ? 60 : 40;
  return 25;
}

function implementationEaseScore(difficulty: 'easy' | 'medium' | 'hard'): number {
  return difficulty === 'easy' ? 100 : difficulty === 'medium' ? 60 : 30;
}

export function scoreOpportunity(inputs: ScoringInputs): number {
  const traffic = trafficOpportunityScore(inputs);
  const demand = demandScore(inputs.impressions);
  const momentum = rankingMomentumScore(inputs.avgPosition, inputs.impressions);
  const commercial = clamp(inputs.commercialRelevance ?? 30);
  const ease = implementationEaseScore(inputs.difficulty);

  const raw = traffic * 0.3 + demand * 0.25 + momentum * 0.2 + commercial * 0.15 + ease * 0.1;
  // Confidence-scaled: low-confidence opportunities are damped.
  const confidenceScale = 0.6 + 0.4 * (clamp(inputs.confidence) / 100);
  return clamp(Math.round(raw * confidenceScale));
}

export function priorityForScore(score: number): IssuePriority {
  if (score >= 70) return 'P1';
  if (score >= 45) return 'P2';
  return 'P3';
}

export const OPPORTUNITY_TYPE_LABELS: Record<OpportunityType, string> = {
  ranking_positions_5_20: 'Ranking positions 5–20',
  ranking_positions_3_10: 'Ranking positions 3–10',
  low_ctr: 'Low CTR for position',
  declining_impressions: 'Declining impressions',
  declining_clicks: 'Declining clicks',
  high_ctr_low_impressions: 'Strong CTR, limited impressions',
  multi_keyword_page: 'Multi-keyword page',
  keyword_gap: 'Keyword coverage gap',
  cannibalization: 'Keyword cannibalization',
  content_expansion: 'Content expansion',
};

export function makeOpportunity(
  base: Omit<SeoOpportunity, 'opportunityScore' | 'priority'> & { scoringInputs: ScoringInputs }
): SeoOpportunity & { scoringInputs: ScoringInputs } {
  const score = scoreOpportunity(base.scoringInputs);
  const { scoringInputs, ...rest } = base;
  return {
    ...rest,
    opportunityScore: score,
    priority: priorityForScore(score),
    scoringInputs,
  };
}
