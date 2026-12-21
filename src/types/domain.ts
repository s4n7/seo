/**
 * Shared domain types for the SEO Intelligence Platform.
 *
 * Key principle (spec §2): the platform must distinguish
 *  - MEASURED metrics   (from authorized data providers / crawls)
 *  - ESTIMATES          (third-party estimates, clearly labeled)
 *  - AI SUGGESTIONS     (GLM-generated, never presented as metrics)
 */

export type ProviderId =
  | 'glm'
  | 'search_console'
  | 'ga4'
  | 'pagespeed'
  | 'google_ads'
  | 'keyword_provider'
  | 'serp_provider'
  | 'publisher_reporting';

export type MetricSource = 'measured' | 'estimate' | 'ai_suggestion' | 'internal_benchmark' | 'unavailable';

/** A measured external metric always carries its provenance (spec §15). */
export interface SourcedMetric<T> {
  value: T | null;
  source: string | null;
  retrievedAt: string | null;
  metricType: 'cpc' | 'cpm' | 'rpm' | 'search_volume' | 'competition' | 'difficulty' | 'revenue' | 'traffic' | 'other';
  currency?: string | null;
  country?: string | null;
  /** true when the value comes from authorized reporting (not an estimate). */
  isActual?: boolean;
}

/* ------------------------------------------------------------------ */
/* SEO scoring                                                         */
/* ------------------------------------------------------------------ */

export type AuditScoreCategory =
  | 'technical'
  | 'on_page'
  | 'content_quality'
  | 'internal_linking'
  | 'performance'
  | 'structured_data';

export const AUDIT_CATEGORY_WEIGHTS: Record<AuditScoreCategory, number> = {
  technical: 0.25,
  on_page: 0.25,
  content_quality: 0.25,
  internal_linking: 0.1,
  performance: 0.1,
  structured_data: 0.05,
};

export const ARTICLE_CATEGORY_WEIGHTS = {
  search_intent: 0.2,
  keyword_optimization: 0.2,
  content_quality: 0.2,
  heading_structure: 0.15,
  readability: 0.1,
  metadata: 0.1,
  internal_linking: 0.05,
} as const;

export const KEYWORD_OPPORTUNITY_WEIGHTS = {
  search_demand: 0.2,
  commercial_value: 0.2,
  search_intent: 0.2,
  organic_difficulty: 0.2,
  content_relevance: 0.1,
  geographic_relevance: 0.1,
} as const;

export interface CategoryScore {
  category: AuditScoreCategory | string;
  score: number; // 0-100
  measured: boolean; // false => unavailable, excluded from normalization
  explanation: string;
}

/* ------------------------------------------------------------------ */
/* Audit engine                                                        */
/* ------------------------------------------------------------------ */

export type IssueSeverity = 'critical' | 'high' | 'medium' | 'low';
export type IssuePriority = 'P1' | 'P2' | 'P3';

export interface SeoIssue {
  category: AuditScoreCategory;
  code: string;
  title: string;
  description: string;
  severity: IssueSeverity;
  priority: IssuePriority;
  /** The current (existing) value found on the page. */
  evidence: string;
  recommendation: string;
  example: string | null;
  url: string;
  dataSource: 'rules-engine' | 'pagespeed' | 'ai' | 'gsc';
}

export interface CoreWebVital {
  name: string;
  value: number | null;
  unit: string;
  score: 'good' | 'needs-improvement' | 'poor' | 'unavailable';
  dataKind: 'field' | 'lab' | 'unavailable';
}

export interface PagePerformance {
  psiAvailable: boolean;
  fieldDataAvailable: boolean;
  lcp: CoreWebVital;
  inp: CoreWebVital;
  cls: CoreWebVital;
  fcp: CoreWebVital;
  speedIndex: CoreWebVital;
  totalBlockingTime: CoreWebVital;
  performanceScore: number | null;
  source: string | null;
}

export interface StructuredDataFinding {
  type: string;
  present: boolean;
  valid: boolean;
  issues: string[];
  recommendation: string | null;
}

export interface PageAnalysis {
  url: string;
  finalUrl: string;
  statusCode: number | null;
  redirectChain: string[];
  robotsAllowed: boolean | null;
  indexable: boolean | null;
  title: string | null;
  metaDescription: string | null;
  canonical: string | null;
  metaRobots: string | null;
  xRobotsTag: string | null;
  h1: string | null;
  headings: { level: number; text: string }[];
  wordCount: number;
  https: boolean;
  mixedContent: string[];
  images: { total: number; missingAlt: number; genericFilenames: number };
  internalLinks: { total: number; broken: number; anchors: string[] };
  externalLinks: { total: number; broken: number; anchors: string[] };
  structuredData: StructuredDataFinding[];
  performance: PagePerformance;
  readability: { fleschScore: number | null; avgSentenceLength: number | null; label: string };
  keywordData: { focus: string | null; density: number | null; inTitle: boolean; inDescription: boolean; inH1: boolean; inFirstParagraph: boolean; inUrl: boolean };
  contentQuality: {
    measured: boolean;
    depthLabel: string | null;
    freshness: string | null;
    aiAnalysisUsed: boolean;
    notes: string[];
  };
  categoryScores: Record<string, { score: number; measured: boolean; explanation: string }>;
  overallScore: number;
  issues: SeoIssue[];
}

/* ------------------------------------------------------------------ */
/* Opportunities                                                       */
/* ------------------------------------------------------------------ */

export type OpportunityType =
  | 'ranking_positions_5_20'
  | 'ranking_positions_3_10'
  | 'low_ctr'
  | 'declining_impressions'
  | 'declining_clicks'
  | 'high_ctr_low_impressions'
  | 'multi_keyword_page'
  | 'keyword_gap'
  | 'cannibalization'
  | 'content_expansion';

export interface SeoOpportunity {
  type: OpportunityType;
  url: string;
  queries: string[];
  evidence: Record<string, unknown>;
  recommendedAction: string;
  explanation: string;
  opportunityScore: number;
  priority: IssuePriority;
  difficulty: 'easy' | 'medium' | 'hard';
  confidence: number; // 0-100
  potentialBenefit: 'traffic' | 'ctr' | 'revenue' | 'topical_authority';
  dataSource: 'gsc' | 'gsc+ai' | 'internal';
}

/* ------------------------------------------------------------------ */
/* Keywords                                                            */
/* ------------------------------------------------------------------ */

export type SearchIntent = 'informational' | 'commercial' | 'transactional' | 'navigational' | 'unknown';
export type KeywordCategory =
  | 'primary'
  | 'secondary'
  | 'long_tail'
  | 'semantic'
  | 'question'
  | 'comparison'
  | 'buyer_intent';

export interface KeywordWithMetrics {
  keyword: string;
  intent: SearchIntent;
  categories: KeywordCategory[];
  /** Provider metrics — null means genuinely unavailable (never 0). */
  searchVolume: number | null;
  cpc: number | null;
  currency: string | null;
  competition: number | null;
  difficulty: number | null;
  provider: string | null;
  retrievedAt: string | null;
  source: MetricSource;
  opportunityScore: number | null;
  relevance: number | null; // 0-100 relevance to the seed (AI or token overlap)
  clusterId?: string | null;
  country?: string | null;
}

/* ------------------------------------------------------------------ */
/* Articles                                                            */
/* ------------------------------------------------------------------ */

export type ArticleImprovementMode =
  | 'metadata_only'
  | 'structure'
  | 'introduction'
  | 'section_rewrite'
  | 'full_rewrite'
  | 'readability'
  | 'topical_expansion'
  | 'faq'
  | 'internal_links';

export interface ArticleSuggestion {
  id: string;
  mode: ArticleImprovementMode | 'issue';
  label: string;
  original: string;
  suggested: string;
  rationale: string;
  status: 'pending' | 'accepted' | 'rejected';
}

export interface ArticleMetadata {
  seoTitle: string;
  metaDescription: string;
  focusKeyphrase: string;
  secondaryKeywords: string[];
  slug: string;
  ogTitle: string;
  ogDescription: string;
}

export interface ArticleFinalPackage {
  optimizedArticle: string;
  metadata: ArticleMetadata;
  h1: string;
  h2h3: { level: number; text: string }[];
  faqs: { question: string; answer: string }[];
  imageAltSuggestions: string[];
  internalLinkSuggestions: { anchor: string; target: string; reason: string }[];
  externalSourceSuggestions: { title: string; url: string; reason: string }[];
  seoScore: number;
  remainingIssues: string[];
}

/* ------------------------------------------------------------------ */
/* Jobs & integrations                                                 */
/* ------------------------------------------------------------------ */

export type JobType =
  | 'website_audit'
  | 'keyword_research'
  | 'article_processing'
  | 'report_generation'
  | 'gsc_sync'
  | 'serp_analysis';

export type JobStatus = 'pending' | 'processing' | 'partially_completed' | 'completed' | 'failed';

export type IntegrationStatus = 'connected' | 'disconnected' | 'error' | 'not_configured';

export interface IntegrationState {
  provider: ProviderId;
  label: string;
  configured: boolean;
  status: IntegrationStatus;
  lastSyncedAt: string | null;
  lastError: string | null;
  requiresEnv: string[];
  docsHint: string;
}
