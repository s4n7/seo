import { z } from 'zod';
import { withAuth, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { compareCountries, fetchKeywordMetrics, isKeywordProviderConfigured, keywordProviderName } from '@/lib/integrations/keyword-provider';
import { COMMERCIAL_RESEARCH_INDUSTRIES, GEO_MARKETS, INDUSTRY_DISCLAIMER, METRIC_DEFINITIONS, monetizationIndicator } from '@/lib/monetization/definitions';
import { researchKeywords } from '@/lib/keywords/engine';
import { runAgent } from '@/lib/ai/orchestration';
import { MONETIZATION_ANALYSIS_PROMPT } from '@/lib/ai/prompts';
import { MonetizationAnalysisSchema } from '@/lib/ai/schemas';
import { isGlmConfigured } from '@/lib/ai/glm-client';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const geoSchema = z.object({
  keyword: z.string().min(2).max(120),
  countries: z.array(z.string().length(2)).min(1).max(8),
});

const industrySchema = z.object({
  industry: z.string().min(2).max(40),
  country: z.string().length(2).default('US'),
  language: z.string().max(10).default('en'),
});

export const GET = withAuth(async () => {
  return jsonOk({
    industries: COMMERCIAL_RESEARCH_INDUSTRIES,
    geoMarkets: GEO_MARKETS,
    definitions: METRIC_DEFINITIONS,
    disclaimer: INDUSTRY_DISCLAIMER,
    providerConfigured: isKeywordProviderConfigured(),
    provider: keywordProviderName(),
  });
});

export const POST = withAuth(
  async (ctx) => {
    const body: unknown = await ctx.request.json().catch(() => ({}));

    if ((body as { mode?: string }).mode === 'geography') {
      const parsed = geoSchema.safeParse(body);
      if (!parsed.success) return jsonError('Invalid input for geography mode', 422);
      const data = parsed.data;

      if (!isKeywordProviderConfigured()) {
        return jsonOk({
          mode: 'geography',
          keyword: data.keyword,
          countries: data.countries.map((c) => ({ country: c, volume: null, cpc: null, currency: null, competition: null })),
          unavailable: 'No keyword provider configured (KEYWORD_PROVIDER / KEYWORD_PROVIDER_API_KEY) — volumes and CPCs are unavailable rather than estimated.',
          dataSources: [],
        });
      }
      const rows = await compareCountries(data.keyword, data.countries);
      return jsonOk({
        mode: 'geography',
        keyword: data.keyword,
        countries: rows,
        dataSources: [`${keywordProviderName()} (per-country search volume + CPC, provider estimates)`],
        unavailable: rows.every((r) => r.volume === null && r.cpc === null) ? 'Provider returned no metrics for this keyword.' : [],
        disclaimer: 'Do not assume commercial keyword value is identical across countries: CPC is advertiser-side, per-country, and in the provider-reported currency.',
      });
    }

    if ((body as { mode?: string }).mode === 'industry') {
      const parsed = industrySchema.safeParse(body);
      if (!parsed.success) return jsonError('Invalid input for industry mode', 422);
      const data = parsed.data;

      const industry = COMMERCIAL_RESEARCH_INDUSTRIES.find((i) => i.id === data.industry);
      if (!industry) return jsonError('Unknown industry', 422);

      // Research 5 seeds from the industry (AI ideas + provider enrichment).
      const research = await researchKeywords(
        { seed: industry.seeds[0], country: data.country, language: data.language, industry: industry.label },
        ctx.userId,
        ctx.supabase
      );

      // Score commercial relevance for the top keywords (AI, labeled).
      const commercial = research.keywords.slice(0, 15).map((k) => {
        const indicator = monetizationIndicator(k.cpc, k.currency, industry.label);
        return { ...k, indicator };
      });

      let aiAnalysis: Awaited<ReturnType<typeof runAgent>> = null;
      if (isGlmConfigured()) {
        aiAnalysis = await runAgent(
          'monetization_analysis',
          ctx.userId,
          MONETIZATION_ANALYSIS_PROMPT,
          { keywords: commercial.slice(0, 10).map((k) => `${k.keyword} (cpc: ${k.cpc ?? 'unavailable'}, intent: ${k.intent})`).join('\n'), industry: industry.label },
          MonetizationAnalysisSchema,
          ctx.supabase,
          { cacheTtlSeconds: 12 * 3600 }
        );
      }

      await audit(ctx, 'monetization.analyze', null, null, { industry: industry.id, keywords: commercial.length });

      return jsonOk({
        mode: 'industry',
        industry: industry.label,
        keywords: commercial,
        dataSources: research.dataSources,
        unavailable: research.unavailable,
        disclaimer: INDUSTRY_DISCLAIMER,
        aiAnalysis,
        notes: research.notes,
      });
    }

    return jsonError('Unknown mode (use "geography" or "industry")', 422);
  },
  { rateLimitAction: 'monetization.analyze', mutating: true }
);
