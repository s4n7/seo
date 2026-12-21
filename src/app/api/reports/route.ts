import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { buildAuditReport, buildOpportunityReport, buildMonetizationReport, buildArticleReport } from '@/lib/reporting/builders';
import { asJson } from '@/lib/supabase/json';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const GET = withAuth(async ({ supabase, userId }) => {
  const { data, error } = await supabase
    .from('reports')
    .select('id, type, title, source_type, source_id, data_sources, unavailable, period_start, period_end, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) return jsonError(error.message, 400);
  return jsonOk({ reports: data ?? [] });
});

const generateSchema = z.object({
  type: z.enum(['audit', 'opportunity', 'monetization', 'article']),
  sourceId: z.string().uuid().optional().nullable(),
  projectId: z.string().uuid().optional().nullable(),
});

export const POST = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, generateSchema);
    if (error) return error;

    let built: Awaited<ReturnType<typeof buildAuditReport>> = null;
    if (data.type === 'audit') {
      if (!data.sourceId) return jsonError('sourceId (audit id) is required for audit reports', 422);
      built = await buildAuditReport(ctx.supabase, data.sourceId, ctx.userId);
    } else if (data.type === 'opportunity') {
      built = await buildOpportunityReport(ctx.supabase, data.projectId ?? null, ctx.userId);
    } else if (data.type === 'monetization') {
      built = await buildMonetizationReport(ctx.supabase, data.projectId ?? null, ctx.userId);
    } else {
      if (!data.sourceId) return jsonError('sourceId (article id) is required for article reports', 422);
      built = await buildArticleReport(ctx.supabase, data.sourceId, ctx.userId);
    }

    if (!built) return jsonError('Source record not found for this report type.', 404);

    const { data: report, error: insertError } = await ctx.supabase
      .from('reports')
      .insert({
        user_id: ctx.userId,
        project_id: built.projectId ?? data.projectId ?? null,
        type: data.type,
        title: built.payload.meta.title,
        source_type: data.type,
        source_id: data.sourceId ?? null,
        payload: asJson(built.payload),
        data_sources: asJson(built.payload.meta.dataSources),
        unavailable: asJson(built.payload.meta.unavailable),
        period_start: built.payload.meta.period?.start ?? null,
        period_end: built.payload.meta.period?.end ?? null,
      })
      .select('id, title, type, created_at')
      .single();
    if (insertError || !report) return jsonError('Could not store the report.', 400);

    await audit(ctx, 'reports.generate', 'report', report.id, { type: data.type });
    return jsonOk({ report: { ...report, payload: built.payload } }, 201);
  },
  { rateLimitAction: 'reports.generate', mutating: true }
);
