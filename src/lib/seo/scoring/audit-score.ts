import { AUDIT_CATEGORY_WEIGHTS, type AuditScoreCategory, type CategoryScore, type SeoIssue } from '@/types/domain';
import { readabilityScoreForScoring } from '../analysis/readability';
import type { ContentQualityResult } from '../analysis/content';
import type { StructuredDataFinding } from '@/types/domain';
import type { PagePerformance } from '@/types/domain';
import { clamp } from '@/lib/utils';

/**
 * SEO scoring (spec §6.6): internal diagnostic 0-100.
 * Weights: Technical 25 / On-page 25 / Content 25 / Linking 10 / Perf 10 / SD 5.
 * Unmeasurable categories are excluded and the score is renormalized.
 * This is NOT a Google ranking score — the methodology is always reported.
 */

export const SCORING_METHODOLOGY = `Internal diagnostic score 0–100, weighted: Technical SEO 25%, On-page SEO 25%, Content Quality 25%, Internal Linking 10%, Performance 10%, Structured Data 5%. Category scores start at 100 and are reduced by issue severity (critical −25, high −12, medium −5, low −2), floored at 0. When a category cannot be measured (e.g. PageSpeed data unavailable), it is excluded and the total is renormalized across measured categories. This is an internal diagnostic aid, not a Google ranking score.`;

const SEVERITY_PENALTY: Record<string, number> = { critical: 25, high: 12, medium: 5, low: 2 };

function scoreFromIssues(issues: SeoIssue[]): number {
  let penalty = 0;
  for (const issue of issues) penalty += SEVERITY_PENALTY[issue.severity] ?? 5;
  return clamp(100 - penalty);
}

export interface ScoreInput {
  technicalIssues: SeoIssue[];
  onPageIssues: SeoIssue[];
  contentIssues: SeoIssue[];
  structuredDataIssues: SeoIssue[];
  linking: {
    internalLinkCount: number;
    brokenInternalLinks: number;
    orphanCandidate: boolean;
    anchorVariety: number;
  };
  content: ContentQualityResult;
  /** Deterministic Flesch score from the rules engine (fallback when AI is unavailable). */
  readability?: { fleschScore: number | null };
  structuredData: StructuredDataFinding[];
  performance: PagePerformance;
  measured: { content: boolean };
}

export interface ScoreOutput {
  overall: number;
  categories: CategoryScore[];
  methodology: string;
  measuredCategories: string[];
}

export function computePageScore(input: ScoreInput): ScoreOutput {
  const categories: CategoryScore[] = [];

  const technical = scoreFromIssues(input.technicalIssues);
  categories.push({
    category: 'technical',
    score: technical,
    measured: true,
    explanation: `${input.technicalIssues.length} technical issue(s) detected by the rules engine.`,
  });

  const onPage = scoreFromIssues(input.onPageIssues);
  categories.push({
    category: 'on_page',
    score: onPage,
    measured: true,
    explanation: `${input.onPageIssues.length} on-page issue(s) detected by the rules engine.`,
  });

  // Content quality: deterministic base + AI blend. When AI is unavailable,
  // the rules-engine Flesch score (when present) supplies the readability signal.
  let contentScore: number | null = null;
  if (input.measured.content) {
    const readability = readabilityScoreForScoring(input.content.aiAnalysis?.readabilityEstimate ?? input.readability?.fleschScore ?? null);
    const aiScores = input.content.aiAnalysis
      ? [input.content.aiAnalysis.intentSatisfaction, input.content.aiAnalysis.contentDepth, input.content.aiAnalysis.topicalCompleteness, input.content.aiAnalysis.userfulness]
      : [];
    const issueScore = scoreFromIssues(input.contentIssues);
    const aiAvg = aiScores.length ? aiScores.reduce((a, b) => a + b, 0) / aiScores.length : null;
    contentScore = aiAvg !== null ? Math.round(0.4 * issueScore + 0.4 * aiAvg + 0.2 * readability) : Math.round(0.7 * issueScore + 0.3 * readability);
  }
  categories.push({
    category: 'content_quality',
    score: contentScore ?? 0,
    measured: contentScore !== null,
    explanation: contentScore === null
      ? 'No content extracted; category unavailable.'
      : `Depth: ${input.content.depthLabel}; freshness: ${input.content.freshness ?? 'unknown'}; ${input.content.aiAnalysisUsed ? 'GLM content analysis included (intent, gaps).' : 'AI analysis unavailable (GLM not configured); score from deterministic signals only.'}`,
  });

  // Internal linking heuristic
  const { internalLinkCount, brokenInternalLinks, orphanCandidate, anchorVariety } = input.linking;
  let linking = 100;
  if (internalLinkCount === 0) linking = 20;
  else {
    linking = clamp(90 - brokenInternalLinks * 10 - (internalLinkCount < 3 ? 15 : 0) - (anchorVariety < 0.3 ? 10 : 0));
    if (internalLinkCount >= 5) linking = Math.min(100, linking + 10);
  }
  if (orphanCandidate) linking = Math.min(linking, 40);
  categories.push({
    category: 'internal_linking',
    score: linking,
    measured: true,
    explanation: `${internalLinkCount} internal links, ${brokenInternalLinks} broken, ${orphanCandidate ? 'orphan-page candidate (no internal links from other audited pages)' : 'linked from other audited pages'}, anchor variety ${(anchorVariety * 100).toFixed(0)}%.`,
  });

  // Performance from PageSpeed
  if (input.performance.psiAvailable && input.performance.performanceScore !== null) {
    categories.push({
      category: 'performance',
      score: input.performance.performanceScore,
      measured: true,
      explanation: `PageSpeed Insights Lighthouse performance score (lab data)${input.performance.fieldDataAvailable ? '; CrUX field data present' : '; no field data'}.`,
    });
  } else {
    categories.push({
      category: 'performance',
      score: 0,
      measured: false,
      explanation: 'PageSpeed Insights data unavailable (no API key or lookup failed); category excluded from the total.',
    });
  }

  // Structured data
  const present = input.structuredData.filter((s) => s.present);
  const valid = present.filter((s) => s.valid);
  const sd = present.length === 0 ? 40 : Math.round((valid.length / present.length) * 70 + Math.min(30, present.length * 10));
  categories.push({
    category: 'structured_data',
    score: sd,
    measured: true,
    explanation: `${present.length} schema type(s) detected, ${valid.length} valid. ${sd < 70 ? 'Recommendations generated.' : ''}`,
  });

  // Weighted normalization over measured categories.
  const measured = categories.filter((c) => c.measured);
  const totalWeight = measured.reduce((acc, c) => acc + (AUDIT_CATEGORY_WEIGHTS[c.category as AuditScoreCategory] ?? 0), 0);
  const overall = totalWeight > 0 ? Math.round(measured.reduce((acc, c) => acc + c.score * (AUDIT_CATEGORY_WEIGHTS[c.category as AuditScoreCategory] ?? 0), 0) / totalWeight) : 0;

  return {
    overall,
    categories,
    methodology: SCORING_METHODOLOGY,
    measuredCategories: measured.map((c) => c.category),
  };
}

/** Aggregate site score: average of page scores (simple, transparent). */
export function aggregateSiteScore(pageScores: number[]): number {
  if (pageScores.length === 0) return 0;
  return Math.round(pageScores.reduce((a, b) => a + b, 0) / pageScores.length);
}
