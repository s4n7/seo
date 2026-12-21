import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import type { KeywordWithMetrics } from '@/types/domain';
import { runAgent } from '@/lib/ai/orchestration';
import { KEYWORD_IDEAS_PROMPT, CLUSTER_PROMPT } from '@/lib/ai/prompts';
import { KeywordIdeasSchema, ClusterSchema } from '@/lib/ai/schemas';
import { isGlmConfigured } from '@/lib/ai/glm-client';
import { classifyIntent, classifyCategories } from './intent';
import { scoreKeyword, KEYWORD_SCORING_METHODOLOGY } from './scoring';
import { clusterKeywords } from './clustering';
import { fetchKeywordMetrics, isKeywordProviderConfigured, keywordProviderName } from '@/lib/integrations/keyword-provider';
import { fetchKeywordIdeas, isGoogleAdsConfigured, microsToCurrency } from '@/lib/integrations/google-ads';

/**
 * Keyword research engine (spec §8): AI ideas (labeled) + provider metrics
 * (real) + deterministic classification and scoring.
 */

export interface KeywordResearchInput {
  seed: string;
  country: string;
  language: string;
  intent?: string | null;
  industry?: string | null;
  /** When true, use Google Ads Keyword Planner instead of the generic provider. */
  useGoogleAds?: boolean;
  /** Skip AI idea generation (provider-only mode). */
  skipAi?: boolean;
}

export interface KeywordResearchResult {
  keywords: KeywordWithMetrics[];
  clusters: { name: string; keywords: string[] }[];
  dataSources: string[];
  unavailable: string[];
  provider: string | null;
  aiGeneratedCount: number;
  methodology: string;
  notes: string[];
}

type Db = SupabaseClient<Database>;

function tokenOverlapRelevance(seed: string, keyword: string): number {
  const seedTokens = new Set(seed.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1));
  const kwTokens = new Set(keyword.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1));
  if (seedTokens.size === 0 || kwTokens.size === 0) return 50;
  let inter = 0;
  for (const t of seedTokens) if (kwTokens.has(t)) inter++;
  return Math.round((inter / Math.sqrt(seedTokens.size * kwTokens.size)) * 100);
}

export async function researchKeywords(input: KeywordResearchInput, userId: string, db: Db | null): Promise<KeywordResearchResult> {
  const dataSources: string[] = [];
  const unavailable: string[] = [];
  const notes: string[] = [];
  const seed = input.seed.trim();
  const aiKeywords: KeywordWithMetrics[] = [];
  const providerKeywords: KeywordWithMetrics[] = [];

  /* ---- 1. AI keyword idea generation (GLM, clearly labeled) ---- */
  let aiRan = false;
  if (!input.skipAi && isGlmConfigured()) {
    const ideas = await runAgent(
      'keyword_ideas',
      userId,
      KEYWORD_IDEAS_PROMPT,
      { seed_keyword: seed, industry: input.industry ?? 'general', country: input.country, language: input.language },
      KeywordIdeasSchema,
      db,
      { cacheTtlSeconds: 24 * 3600, maxTokens: 4096 }
    );
    if (ideas) {
      aiRan = true;
      dataSources.push('GLM keyword ideas (AI suggestions — relevance is AI-estimated; NO volume/CPC data from AI)');
      for (const idea of ideas.keywords) {
        const { intent } = classifyIntent(idea.keyword);
        const kw: KeywordWithMetrics = {
          keyword: idea.keyword,
          intent: idea.intent === 'unknown' ? intent : idea.intent,
          categories: idea.categories.length > 0 ? idea.categories : classifyCategories(idea.keyword),
          searchVolume: null,
          cpc: null,
          currency: null,
          competition: null,
          difficulty: null,
          provider: null,
          retrievedAt: null,
          source: 'ai_suggestion',
          opportunityScore: null,
          relevance: Math.min(100, Math.max(0, idea.relevance)),
        };
        aiKeywords.push(kw);
      }
      // seed keyword itself as primary
      aiKeywords.unshift({
        keyword: seed,
        intent: classifyIntent(seed).intent,
        categories: ['primary'],
        searchVolume: null,
        cpc: null,
        currency: null,
        competition: null,
        difficulty: null,
        provider: null,
        retrievedAt: null,
        source: 'ai_suggestion',
        opportunityScore: null,
        relevance: 100,
      });
    }
  }
  if (!aiRan) {
    unavailable.push('AI keyword idea generation — GLM not configured (deterministic keyword variants used instead)');
    // Deterministic fallback variants (labeled, no fake metrics)
    const base = seed.toLowerCase();
    const variants = [
      base,
      `best ${base}`,
      `${base} guide`,
      `${base} tips`,
      `how to choose ${base}`,
      `${base} cost`,
      `${base} examples`,
      `${base} for beginners`,
      `${base} comparison`,
      `${base} alternatives`,
      `${base} vs competitors`,
      `what is ${base}`,
      `why ${base} matters`,
      `${base} checklist`,
      `${base} tools`,
    ];
    for (const v of variants) {
      const { intent } = classifyIntent(v);
      aiKeywords.push({
        keyword: v,
        intent,
        categories: classifyCategories(v, v === base),
        searchVolume: null,
        cpc: null,
        currency: null,
        competition: null,
        difficulty: null,
        provider: null,
        retrievedAt: null,
        source: 'ai_suggestion',
        opportunityScore: null,
        relevance: tokenOverlapRelevance(base, v),
      });
    }
  }

  /* ---- 2. Provider metrics enrichment (real data only) ---- */
  let provider: string | null = null;
  const allKeywords = aiKeywords.map((k) => k.keyword);

  if (input.useGoogleAds && isGoogleAdsConfigured()) {
    try {
      const { ideas, currency } = await fetchKeywordIdeas(seed, [input.country], input.language.slice(0, 2), 60);
      provider = 'google_ads_keyword_planner';
      dataSources.push('Google Ads Keyword Planner (search volume + CPC + competition — advertiser-side estimates)');
      for (const idea of ideas) {
        const { intent } = classifyIntent(idea.keyword);
        providerKeywords.push({
          keyword: idea.keyword,
          intent,
          categories: classifyCategories(idea.keyword),
          searchVolume: idea.avgMonthlySearches,
          cpc: microsToCurrency(idea.lowTopOfPageBidMicros !== null && idea.highTopOfPageBidMicros !== null
            ? (idea.lowTopOfPageBidMicros + idea.highTopOfPageBidMicros) / 2
            : null),
          currency,
          competition: idea.competitionIndex,
          difficulty: null, // Keyword Planner has no organic difficulty
          provider: 'google_ads',
          retrievedAt: new Date().toISOString(),
          source: 'estimate',
          opportunityScore: null,
          relevance: tokenOverlapRelevance(seed, idea.keyword),
        });
      }
    } catch (e) {
      notes.push(`Google Ads Keyword Planner failed: ${e instanceof Error ? e.message : String(e)}`);
      unavailable.push('Google Ads Keyword Planner metrics');
    }
  } else if (isKeywordProviderConfigured()) {
    provider = keywordProviderName();
    const { metrics, error } = await fetchKeywordMetrics(allKeywords, input.country, input.language);
    if (error) {
      notes.push(`Keyword provider error: ${error}`);
      unavailable.push(`Keyword provider metrics (${error})`);
    } else {
      dataSources.push(`${provider} (search volume + CPC + competition — provider estimates with retrieval date)`);
      for (const m of metrics) {
        const existing = aiKeywords.find((k) => k.keyword.toLowerCase() === m.keyword.toLowerCase());
        if (existing) {
          existing.searchVolume = m.searchVolume;
          existing.cpc = m.cpc;
          existing.currency = m.currency;
          existing.competition = m.competition;
          existing.difficulty = m.difficulty;
          existing.provider = m.provider;
          existing.retrievedAt = m.retrievedAt;
          if (m.searchVolume !== null || m.cpc !== null || m.difficulty !== null) {
            existing.source = 'estimate';
          }
        } else {
          const { intent } = classifyIntent(m.keyword);
          providerKeywords.push({
            keyword: m.keyword,
            intent,
            categories: classifyCategories(m.keyword),
            searchVolume: m.searchVolume,
            cpc: m.cpc,
            currency: m.currency,
            competition: m.competition,
            difficulty: m.difficulty,
            provider: m.provider,
            retrievedAt: m.retrievedAt,
            source: 'estimate',
            opportunityScore: null,
            relevance: tokenOverlapRelevance(seed, m.keyword),
          });
        }
      }
    }
  } else {
    unavailable.push('Search volume / CPC / difficulty — no keyword provider configured (KEYWORD_PROVIDER, KEYWORD_PROVIDER_API_KEY)');
  }

  /* ---- 3. Merge, dedupe, score ---- */
  const merged = new Map<string, KeywordWithMetrics>();
  for (const kw of [...aiKeywords, ...providerKeywords]) {
    const key = kw.keyword.toLowerCase().trim();
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, kw);
    } else {
      // Provider metrics win over AI-nulls; AI relevance/cats preserved.
      existing.searchVolume = existing.searchVolume ?? kw.searchVolume;
      existing.cpc = existing.cpc ?? kw.cpc;
      existing.currency = existing.currency ?? kw.currency;
      existing.competition = existing.competition ?? kw.competition;
      existing.difficulty = existing.difficulty ?? kw.difficulty;
      existing.provider = existing.provider ?? kw.provider;
      existing.retrievedAt = existing.retrievedAt ?? kw.retrievedAt;
      if (existing.relevance === null) existing.relevance = kw.relevance;
      if (existing.source === 'ai_suggestion' && kw.source === 'estimate') existing.source = 'estimate';
    }
  }

  // Intent filter
  let keywords = Array.from(merged.values());
  if (input.intent && input.intent !== 'all') {
    keywords = keywords.filter((k) => k.intent === input.intent);
  }

  const withScores = keywords.map((k) => ({ ...k, opportunityScore: scoreKeyword(k, input.country) }));
  withScores.sort((a, b) => (b.opportunityScore ?? 0) - (a.opportunityScore ?? 0));

  /* ---- 4. Clustering (deterministic; AI clusters when available) ---- */
  let clusters = clusterKeywords(withScores.slice(0, 60).map((k) => k.keyword)).map((c) => ({ name: c.name, keywords: c.keywords }));
  if (aiRan) {
    const aiClusters = await runAgent(
      'cluster',
      userId,
      CLUSTER_PROMPT,
      { keywords: withScores.slice(0, 60).map((k) => k.keyword).join('\n') },
      ClusterSchema,
      db,
      { cacheTtlSeconds: 24 * 3600 }
    );
    if (aiClusters) {
      clusters = aiClusters.clusters.map((c) => ({ name: c.name, keywords: c.keywords }));
      dataSources.push('GLM topical clustering (AI)');
    }
  }

  return {
    keywords: withScores,
    clusters,
    dataSources,
    unavailable,
    provider,
    aiGeneratedCount: aiKeywords.length,
    methodology: KEYWORD_SCORING_METHODOLOGY,
    notes,
  };
}
