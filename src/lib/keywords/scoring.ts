import type { KeywordWithMetrics } from '@/types/domain';
import { KEYWORD_OPPORTUNITY_WEIGHTS } from '@/types/domain';
import { clamp } from '@/lib/utils';
import { isCommercialKeyword } from './intent';

/**
 * Keyword opportunity score (spec §9.6) — transparent, normalized.
 * Factors/weights: Search Demand 20%, Commercial Value 20%, Search Intent 20%,
 * Organic Difficulty 20% (inverse), Content Relevance 10%, Geographic
 * Relevance 10%. When a factor is unavailable, weights renormalize across
 * available factors. The score is a prioritization signal — never a revenue
 * forecast.
 */

export const KEYWORD_SCORING_METHODOLOGY = `Opportunity score 0–100 = Search Demand 20% + Commercial Value 20% + Search Intent 20% + Organic Difficulty 20% (lower difficulty scores higher) + Content Relevance 10% + Geographic Relevance 10%, renormalized when metrics are unavailable. Demand/CPC/difficulty values come only from the connected data provider (never AI). The score prioritizes keywords; it is NOT a revenue forecast.`;

/** Log-scaled search demand: 100/mo ≈ 40, 1k ≈ 60, 10k ≈ 80, 100k ≈ 100. */
function demandScore(volume: number | null): number | null {
  if (volume === null) return null;
  if (volume <= 0) return 0;
  return clamp(Math.round(30 + (Math.log10(volume + 1) / 5) * 70));
}

/** Log-scaled CPC (USD-scale): $0.5 ≈ 55, $5 ≈ 80, $50+ ≈ 100. */
function commercialScore(cpc: number | null, currency: string | null): number | null {
  if (cpc === null) return null;
  // Normalize to a USD-equivalent scale only for comparability across currencies.
  const scale: Record<string, number> = { USD: 1, EUR: 1.05, GBP: 1.25, CAD: 0.73, AUD: 0.66, INR: 0.012, NPR: 0.0075 };
  const usd = cpc * (scale[currency ?? 'USD'] ?? 1);
  if (usd <= 0) return 0;
  return clamp(Math.round(30 + (Math.log10(usd + 1) / 2) * 70));
}

function intentScore(kw: KeywordWithMetrics): number {
  switch (kw.intent) {
    case 'transactional':
      return 100;
    case 'commercial':
      return 80;
    case 'unknown':
      return 40;
    case 'navigational':
      return 20;
    default:
      return 50;
  }
}

function difficultyScore(difficulty: number | null): number | null {
  if (difficulty === null) return null;
  return clamp(100 - difficulty); // lower difficulty = higher score
}

function relevanceScore(kw: KeywordWithMetrics): number | null {
  return kw.relevance !== null && kw.relevance !== undefined ? clamp(kw.relevance) : null;
}

function geoScore(kw: KeywordWithMetrics, targetCountry: string): number {
  if (!kw.country) return 70; // provider default country match
  return kw.country.toUpperCase() === targetCountry.toUpperCase() ? 100 : 60;
}

export function scoreKeyword(kw: KeywordWithMetrics, targetCountry: string): number | null {
  const parts: { weight: number; score: number }[] = [];

  const demand = demandScore(kw.searchVolume);
  if (demand !== null) parts.push({ weight: KEYWORD_OPPORTUNITY_WEIGHTS.search_demand, score: demand });

  const commercial = commercialScore(kw.cpc, kw.currency);
  if (commercial !== null) parts.push({ weight: KEYWORD_OPPORTUNITY_WEIGHTS.commercial_value, score: commercial });

  parts.push({ weight: KEYWORD_OPPORTUNITY_WEIGHTS.search_intent, score: intentScore(kw) });

  const difficulty = difficultyScore(kw.difficulty);
  if (difficulty !== null) parts.push({ weight: KEYWORD_OPPORTUNITY_WEIGHTS.organic_difficulty, score: difficulty });

  const relevance = relevanceScore(kw);
  if (relevance !== null) parts.push({ weight: KEYWORD_OPPORTUNITY_WEIGHTS.content_relevance, score: relevance });

  parts.push({ weight: KEYWORD_OPPORTUNITY_WEIGHTS.geographic_relevance, score: geoScore(kw, targetCountry) });

  const totalWeight = parts.reduce((a, p) => a + p.weight, 0);
  if (totalWeight === 0) return null;
  return clamp(Math.round(parts.reduce((a, p) => a + p.score * p.weight, 0) / totalWeight));
}

/* ------------------------------------------------------------------ */
/* Filters (spec §8.3)                                                 */
/* ------------------------------------------------------------------ */

export type KeywordFilter =
  | 'highest_cpc'
  | 'highest_volume'
  | 'lowest_difficulty'
  | 'commercial_intent'
  | 'transactional_intent'
  | 'long_tail'
  | 'questions'
  | 'high_opportunity';

export const KEYWORD_FILTERS: { id: KeywordFilter; label: string; description: string }[] = [
  { id: 'highest_cpc', label: 'Highest CPC', description: 'Sort by advertiser cost per click (provider data only).' },
  { id: 'highest_volume', label: 'Highest volume', description: 'Sort by monthly search volume (provider data only).' },
  { id: 'lowest_difficulty', label: 'Lowest difficulty', description: 'Sort by organic difficulty ascending (provider data only).' },
  { id: 'commercial_intent', label: 'Commercial intent', description: 'Commercial/comparison-stage keywords.' },
  { id: 'transactional_intent', label: 'Transactional intent', description: 'Buy-stage keywords.' },
  { id: 'long_tail', label: 'Long-tail', description: 'Keywords with 4+ words.' },
  { id: 'questions', label: 'Question keywords', description: 'Question-shaped queries (FAQ/featured-snippet targets).' },
  { id: 'high_opportunity', label: 'Opportunity score', description: 'Sort by the composite opportunity score.' },
];

export function applyKeywordFilter(keywords: KeywordWithMetrics[], filter: KeywordFilter | null): KeywordWithMetrics[] {
  const list = [...keywords];
  switch (filter) {
    case 'highest_cpc':
      return list.filter((k) => k.cpc !== null).sort((a, b) => (b.cpc ?? 0) - (a.cpc ?? 0));
    case 'highest_volume':
      return list.filter((k) => k.searchVolume !== null).sort((a, b) => (b.searchVolume ?? 0) - (a.searchVolume ?? 0));
    case 'lowest_difficulty':
      return list.filter((k) => k.difficulty !== null).sort((a, b) => (a.difficulty ?? 100) - (b.difficulty ?? 100));
    case 'commercial_intent':
      return list.filter((k) => isCommercialKeyword(k.keyword) || k.intent === 'commercial');
    case 'transactional_intent':
      return list.filter((k) => k.intent === 'transactional');
    case 'long_tail':
      return list.filter((k) => k.keyword.trim().split(/\s+/).length >= 4);
    case 'questions':
      return list.filter((k) => /^(what|why|how|when|where|who|which|can|do|does|is|are|should)\b/i.test(k.keyword) || k.categories.includes('question'));
    case 'high_opportunity':
      return list.filter((k) => k.opportunityScore !== null).sort((a, b) => (b.opportunityScore ?? 0) - (a.opportunityScore ?? 0));
    default:
      return list;
  }
}
