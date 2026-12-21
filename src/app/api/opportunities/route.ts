import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { detectOpportunities, type GscRow } from '@/lib/opportunities/detection';
import { runAgent } from '@/lib/ai/orchestration';
import { OPPORTUNITY_EXPLANATION_PROMPT } from '@/lib/ai/prompts';
import { OpportunityExplanationSchema } from '@/lib/ai/schemas';
import { isGlmConfigured } from '@/lib/ai/glm-client';
import { asJson } from '@/lib/supabase/json';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const GET = withAuth(async ({ supabase, userId }) => {
  const { data, error } = await supabase
    .from('opportunities')
    .select('*')
    .eq('user_id', userId)
    .order('opportunity_score', { ascending: false, nullsFirst: false })
    .limit(200);
  if (error) return jsonError(error.message, 400);
  return jsonOk({ opportunities: data ?? [] });
});

const analyzeSchema = z.object({
  projectId: z.string().uuid().optional().nullable(),
  siteUrl: z.string().min(4).max(500).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  replaceExisting: z.boolean().optional(),
});

export const POST = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, analyzeSchema);
    if (error) return error;

    // Load synced GSC data (real measurements only).
    let query = ctx.supabase
      .from('search_console_metrics')
      .select('query, page, date, clicks, impressions, ctr, position, device, country')
      .eq('user_id', ctx.userId)
      .gte('date', data.startDate)
      .lte('date', data.endDate)
      .limit(50000);
    if (data.siteUrl) query = query.eq('site_url', data.siteUrl);
    else if (data.projectId) {
      const { data: integration } = await ctx.supabase
        .from('integrations')
        .select('config')
        .eq('user_id', ctx.userId)
        .eq('provider', 'search_console')
        .maybeSingle();
      const config = (integration?.config ?? {}) as { property?: string };
      if (config.property) query = query.eq('site_url', config.property);
      else query = query.eq('project_id', data.projectId!);
    }

    const { data: metrics, error: metricsError } = await query;
    if (metricsError) return jsonError(metricsError.message, 400);
    if (!metrics || metrics.length === 0) {
      return jsonOk(
        {
          opportunities: [],
          summary: null,
          notes: ['No Search Console data found for the selected property and date range. Sync data first (Integrations → Search Console → Sync).'],
          dataAvailable: false,
        },
        200
      );
    }

    const gscRows: GscRow[] = metrics.map((m) => ({
      query: m.query,
      page: m.page,
      date: m.date,
      clicks: m.clicks,
      impressions: m.impressions,
      ctr: m.ctr,
      position: m.position,
      device: m.device,
      country: m.country,
    }));

    const detection = detectOpportunities(gscRows);

    // AI enrichment for the top opportunities (clearly labeled).
    let aiExplained = 0;
    if (isGlmConfigured()) {
      for (const opp of detection.opportunities.slice(0, 5)) {
        const explanation = await runAgent(
          'opportunity_explanation',
          ctx.userId,
          OPPORTUNITY_EXPLANATION_PROMPT,
          { opportunity_type: opp.type, url: opp.url, evidence: JSON.stringify(opp.evidence), queries: opp.queries.join(', '), recommended_action: opp.recommendedAction },
          OpportunityExplanationSchema,
          ctx.supabase,
          { cacheTtlSeconds: 24 * 3600 }
        );
        if (explanation) {
          opp.explanation = `${explanation.explanation}\n\nRisks: ${explanation.risks.join('; ') || 'none noted'}\n\nExpected effort: ${explanation.expectedEffort}. (AI-written explanation of measured GSC data.)`;
          opp.dataSource = 'gsc+ai';
          aiExplained++;
        }
      }
    }

    if (data.replaceExisting !== false) {
      // Replace open opportunities for this project (keep accepted/rejected).
      let del = ctx.supabase.from('opportunities').delete().eq('user_id', ctx.userId).eq('status', 'open');
      if (data.projectId) del = del.eq('project_id', data.projectId);
      await del;

      const rows = detection.opportunities.map((o) => ({
        user_id: ctx.userId,
        project_id: data.projectId ?? null,
        type: o.type,
        url: o.url,
        queries: asJson(o.queries),
        evidence: asJson(o.evidence),
        recommended_action: o.recommendedAction,
        explanation: o.explanation,
        opportunity_score: o.opportunityScore,
        priority: o.priority,
        difficulty: o.difficulty,
        confidence: o.confidence,
        potential_benefit: o.potentialBenefit,
        data_source: o.dataSource,
        status: 'open',
      }));
      if (rows.length > 0) {
        const { error: insertError } = await ctx.supabase.from('opportunities').insert(rows);
        if (insertError) return jsonError(`Could not save opportunities: ${insertError.message}`, 400);
      }
    }

    await audit(ctx, 'opportunities.analyze', 'project', data.projectId ?? null, {
      rows: gscRows.length,
      found: detection.opportunities.length,
      aiExplained,
    });

    return jsonOk({
      opportunities: detection.opportunities,
      summary: detection.summary,
      notes: [...detection.notes, ...(aiExplained > 0 ? [`${aiExplained} top opportunities enriched with AI explanations (labeled).`] : [])],
      dataAvailable: true,
      persisted: data.replaceExisting !== false,
    });
  },
  { rateLimitAction: 'opportunities.analyze', mutating: true }
);
