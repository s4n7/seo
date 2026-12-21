import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { researchKeywords } from '@/lib/keywords/engine';
import { saveKeywordResearch } from '@/lib/keywords/persist';
import { asJson } from '@/lib/supabase/json';
import { isKeywordProviderConfigured } from '@/lib/integrations/keyword-provider';
import { isGoogleAdsConfigured } from '@/lib/integrations/google-ads';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const researchSchema = z.object({
  seed: z.string().min(2).max(120),
  projectId: z.string().uuid().optional().nullable(),
  country: z.string().length(2).default('US'),
  language: z.string().max(10).default('en'),
  intent: z.enum(['all', 'informational', 'commercial', 'transactional', 'navigational']).optional(),
  industry: z.string().max(80).optional().nullable(),
  useGoogleAds: z.boolean().optional(),
  save: z.boolean().optional(),
});

export const POST = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, researchSchema);
    if (error) return error;

    // Create the research session record first.
    const { data: research, error: researchError } = await ctx.supabase
      .from('keyword_research')
      .insert({
        user_id: ctx.userId,
        project_id: data.projectId ?? null,
        seed: data.seed,
        country: data.country,
        language: data.language,
        intent: data.intent ?? null,
        industry: data.industry ?? null,
        status: 'processing',
      })
      .select('id')
      .single();
    if (researchError || !research) return jsonError('Could not create the research session.', 400);

    const result = await researchKeywords(
      {
        seed: data.seed,
        country: data.country ?? 'US',
        language: data.language ?? 'en',
        intent: data.intent,
        industry: data.industry,
        useGoogleAds: data.useGoogleAds,
      },
      ctx.userId,
      ctx.supabase
    );

    let saved = 0;
    if (data.save !== false) {
      const counts = await saveKeywordResearch(ctx.supabase, ctx.userId, data.projectId ?? null, research.id, result);
      saved = counts.saved;
    } else {
      await ctx.supabase
        .from('keyword_research')
        .update({ status: 'completed', keywords_found: result.keywords.length, summary: asJson({ dataSources: result.dataSources, unavailable: result.unavailable, methodology: result.methodology, notes: result.notes, clusters: result.clusters.slice(0, 10) }) })
        .eq('id', research.id);
    }

    await audit(ctx, 'keywords.research', 'keyword_research', research.id, { seed: data.seed, saved });

    return jsonOk({
      researchId: research.id,
      keywords: result.keywords.slice(0, 200),
      clusters: result.clusters,
      dataSources: result.dataSources,
      unavailable: result.unavailable,
      providerConfigured: isKeywordProviderConfigured(),
      googleAdsConfigured: isGoogleAdsConfigured(),
      aiGeneratedCount: result.aiGeneratedCount,
      saved,
      methodology: result.methodology,
      notes: result.notes,
    });
  },
  { rateLimitAction: 'keywords.research', mutating: true }
);
