import type { SearchIntent, KeywordCategory } from '@/types/domain';

/**
 * Deterministic search-intent classification (spec §8.1).
 * Pattern-based first pass; GLM can refine later (clearly labeled).
 */

interface IntentRule {
  intent: SearchIntent;
  patterns: RegExp[];
}

const RULES: IntentRule[] = [
  {
    intent: 'transactional',
    patterns: [
      /\b(buy|purchase|order|shop)\b/i,
      /\b(price|pricing|cost|fee|charge)\b/i,
      /\b(cheap|discount|coupon|deal|promo|sale)\b/i,
      /\b(download|install|get|subscribe|sign\s?up|book|hire)\b/i,
      /\bfor\s(sale|rent|hire)\b/i,
      /\b(best\s)?price\b/i,
    ],
  },
  {
    intent: 'commercial',
    patterns: [
      /\b(best|top|leading|recommended)\b/i,
      /\b(vs\.?|versus|compared?\s?to|comparison|alternative[s]?)\b/i,
      /\b(review|reviews|rated|rating)\b/i,
      /\b(cheap(e st)?|affordable|budget)\b/i,
      /\b(which|what\s+is\s+the\s+best)\b/i,
      /\b(software|tool|app|platform|service|agency|company|provider|firm)\b/i,
    ],
  },
  {
    intent: 'informational',
    patterns: [
      /^(how|what|why|when|where|who|which|guide|tutorial|learn|example|examples|tips|ideas|checklist|template|meaning|definition)\b/i,
      /\b(step\s?by\s?step|diy|instructions|guide|tutorial|basics|explained|examples?)\b/i,
      /\b(calculate|formula|method|process)\b/i,
    ],
  },
  {
    intent: 'navigational',
    patterns: [
      /\b(login|log\s?in|sign\s?in|dashboard|account)\b/i,
      /\b(official\s+(site|website|page))\b/i,
    ],
  },
];

const QUESTION_PATTERN = /^(what|why|how|when|where|who|which|can|do|does|is|are|should|will)\b|\?$/i;
const COMPARISON_PATTERN = /\b(vs\.?|versus|compared?\s?to|or\s+vs|alternative|instead\sof)\b/i;
const BUYER_PATTERN = /\b(buy|price|cost|cheap|discount|deal|for\ssale|hire|book|subscribe|trial|demo)\b/i;

export function classifyIntent(keyword: string): { intent: SearchIntent; signals: string[] } {
  const signals: string[] = [];
  for (const rule of RULES) {
    for (const pattern of rule.patterns) {
      if (pattern.test(keyword)) {
        signals.push(`${rule.intent}:${pattern.source.slice(0, 20)}`);
      }
    }
  }
  if (signals.length === 0) return { intent: 'unknown', signals };
  // Priority when multiple match: transactional > commercial > informational > navigational
  const order: SearchIntent[] = ['transactional', 'commercial', 'informational', 'navigational'];
  for (const intent of order) {
    if (signals.some((s) => s.startsWith(intent))) {
      // question keywords with commercial signals stay commercial
      return { intent, signals };
    }
  }
  return { intent: 'unknown', signals };
}

export function classifyCategories(keyword: string, isPrimary = false): KeywordCategory[] {
  const categories: KeywordCategory[] = [];
  const words = keyword.trim().split(/\s+/).length;
  if (isPrimary) categories.push('primary');
  else if (words <= 2) categories.push('primary');
  else if (words <= 3) categories.push('secondary');
  if (words >= 4) categories.push('long_tail');
  if (QUESTION_PATTERN.test(keyword)) categories.push('question');
  if (COMPARISON_PATTERN.test(keyword)) categories.push('comparison');
  if (BUYER_PATTERN.test(keyword) || classifyIntent(keyword).intent === 'transactional') categories.push('buyer_intent');
  return categories.length > 0 ? categories : ['secondary'];
}

/** True when the keyword has commercial value signals for monetization. */
export function isCommercialKeyword(keyword: string): boolean {
  const { intent } = classifyIntent(keyword);
  return intent === 'transactional' || intent === 'commercial' || BUYER_PATTERN.test(keyword);
}
