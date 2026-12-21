import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { generateContentIdeas, checkCannibalization } from '@/lib/planner';
import { asJson } from '@/lib/supabase/json';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ideasSchema = z.object({
  clusterId: z.string().uuid().optional().nullable(),
  clusterName: z.string().max(120).optional(),
  keywords: z.array(z.string().max(120)).max(60).optional(),
  projectId: z.string().uuid().optional().nullable(),
});

/**
 * Content idea generation (spec §11): GLM ideas (labeled) or deterministic
 * fallback. New ideas enter the calendar as status "idea". Cannibalization
 * is checked BEFORE assigning a keyword.
 */
export const POST = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, ideasSchema);
    if (error) return error;

    let keywords = data.keywords ?? [];
    let clusterName = data.clusterName ?? 'Cluster';
    if (data.clusterId) {
      const { data: cluster } = await ctx.supabase
        .from('content_clusters')
        .select('name, keywords')
        .eq('id', data.clusterId)
        .eq('user_id', ctx.userId)
        .maybeSingle();
      if (!cluster) return jsonError('Cluster not found', 404);
      clusterName = cluster.name;
      keywords = (cluster.keywords as string[]) ?? [];
    }
    if (keywords.length === 0) return jsonError('No keywords to generate ideas from.', 422);

    const { ideas, aiUsed } = await generateContentIdeas(clusterName, keywords, ctx.userId, ctx.supabase);

    // Existing assignments for the cannibalization guard.
    const { data: existing } = await ctx.supabase
      .from('content_calendar')
      .select('id, title, status, target_keyword, assigned_url')
      .eq('user_id', ctx.userId);

    const rows = [];
    const warnings = [];
    for (const idea of ideas.slice(0, 12)) {
      const warning = checkCannibalization(idea.targetKeyword, existing ?? []);
      if (warning) {
        warnings.push({ keyword: warning.keyword, risk: warning.risk, reason: warning.reason });
      }
      rows.push({
        user_id: ctx.userId,
        project_id: data.projectId ?? null,
        cluster_id: data.clusterId ?? null,
        title: idea.title,
        target_keyword: idea.targetKeyword,
        supporting_keywords: asJson([]),
        status: 'idea',
        notes: `Format: ${idea.format}. Angle: ${idea.angle}${warning ? `\n\n⚠ Cannibalization warning: ${warning.reason}` : ''}`,
      });
    }

    const { data: inserted, error: insertError } = await ctx.supabase
      .from('content_calendar')
      .insert(rows as never)
      .select('id, title, target_keyword, status, notes');
    if (insertError) return jsonError(insertError.message, 400);

    await audit(ctx, 'planner.ideas', null, null, { count: inserted?.length ?? 0, aiUsed, warnings: warnings.length });
    return jsonOk({ ideas: inserted ?? [], warnings, aiUsed }, 201);
  },
  { rateLimitAction: 'planner.generate', mutating: true }
);
