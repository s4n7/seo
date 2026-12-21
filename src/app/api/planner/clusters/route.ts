import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { generateClusters } from '@/lib/planner';
import { listKeywords } from '@/lib/keywords/persist';
import { asJson } from '@/lib/supabase/json';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const GET = withAuth(async ({ supabase, userId }) => {
  const { data, error } = await supabase
    .from('content_clusters')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) return jsonError(error.message, 400);
  return jsonOk({ clusters: data ?? [] });
});

const createSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  keywords: z.array(z.string().max(120)).max(200).optional(),
  useSaved: z.boolean().optional(),
  projectId: z.string().uuid().optional().nullable(),
  ai: z.boolean().optional(),
});

export const POST = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, createSchema);
    if (error) return error;

    let keywords = data.keywords ?? [];
    if (data.useSaved) {
      const saved = await listKeywords(ctx.supabase, ctx.userId, { savedOnly: true, limit: 100 });
      keywords = saved.map((k) => k.keyword);
    }
    if (keywords.length === 0) {
      return jsonError('No keywords available. Research keywords first or pass a keyword list.', 422);
    }

    const clusters = await generateClusters(keywords, ctx.userId, ctx.supabase);

    const rows = clusters.slice(0, 15).map((c) => ({
      user_id: ctx.userId,
      project_id: data.projectId ?? null,
      name: c.name,
      pillar_topic: c.pillarTopic,
      description: c.description,
      keywords: asJson(c.keywords.slice(0, 60)),
      generated_by: data.ai === false ? 'user' : 'ai',
    }));
    const { data: inserted, error: insertError } = await ctx.supabase.from('content_clusters').insert(rows).select('id, name, pillar_topic, description, keywords');
    if (insertError) return jsonError(insertError.message, 400);

    await audit(ctx, 'planner.clusters.create', null, null, { count: inserted?.length ?? 0 });
    return jsonOk({ clusters: inserted ?? [] }, 201);
  },
  { rateLimitAction: 'planner.generate', mutating: true }
);

export const DELETE = withAuth(
  async (ctx) => {
    const body = await ctx.request.json().catch(() => ({}));
    const parsed = z.object({ id: z.string().uuid() }).safeParse(body);
    if (!parsed.success) return jsonError('Cluster id required', 422);
    const { error } = await ctx.supabase.from('content_clusters').delete().eq('id', parsed.data.id).eq('user_id', ctx.userId);
    if (error) return jsonError(error.message, 400);
    return jsonOk({ deleted: true });
  },
  { mutating: true }
);
