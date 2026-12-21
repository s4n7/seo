import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';

export const dynamic = 'force-dynamic';

const patchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  url: z.string().min(4).max(2000).optional(),
  sitemap_url: z.string().max(2000).optional().nullable(),
  default_country: z.string().length(2).optional(),
  default_language: z.string().max(10).optional(),
  industry: z.string().max(80).optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
});

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(async ({ supabase, userId }) => {
    const { data, error } = await supabase.from('projects').select('*').eq('id', id).eq('user_id', userId).maybeSingle();
    if (error || !data) return jsonError('Project not found', 404);
    return jsonOk({ project: data });
  })(request);
}

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(
    async (ctx) => {
      const { data, error } = await parseBody(ctx.request, patchSchema);
      if (error) return error;
      const { data: updated, error: updateError } = await ctx.supabase
        .from('projects')
        .update({ ...data, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', ctx.userId)
        .select('id')
        .single();
      if (updateError || !updated) return jsonError('Project not found or not updated', 404);
      await audit(ctx, 'projects.update', 'project', id);
      return jsonOk({ updated: true });
    },
    { rateLimitAction: 'projects.write', mutating: true }
  )(request);
}

export async function DELETE(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(
    async (ctx) => {
      const { error } = await ctx.supabase.from('projects').delete().eq('id', id).eq('user_id', ctx.userId);
      if (error) return jsonError(error.message, 400);
      await audit(ctx, 'projects.delete', 'project', id);
      return jsonOk({ deleted: true });
    },
    { rateLimitAction: 'projects.write', mutating: true }
  )(request);
}
