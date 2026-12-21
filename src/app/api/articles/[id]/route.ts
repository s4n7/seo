import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(async ({ supabase, userId }) => {
    const { data: article, error } = await supabase.from('articles').select('*').eq('id', id).eq('user_id', userId).maybeSingle();
    if (error || !article) return jsonError('Article not found', 404);
    const { data: analyses } = await supabase
      .from('article_analyses')
      .select('*')
      .eq('article_id', id)
      .order('created_at', { ascending: false })
      .limit(10);
    return jsonOk({ article, analyses: analyses ?? [] });
  })(request);
}

export async function DELETE(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(async ({ supabase, userId }) => {
    const { error } = await supabase.from('articles').delete().eq('id', id).eq('user_id', userId);
    if (error) return jsonError(error.message, 400);
    return jsonOk({ deleted: true });
  })(request);
}

const patchSchema = z.object({
  title: z.string().max(200).optional().nullable(),
  topic: z.string().max(200).optional().nullable(),
  focusKeyword: z.string().max(120).optional().nullable(),
  category: z.string().max(80).optional().nullable(),
  country: z.string().length(2).optional(),
});

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(
    async (ctx) => {
      const { data, error } = await parseBody(ctx.request, patchSchema);
      if (error) return error;
      const { data: updated, error: updateError } = await ctx.supabase
        .from('articles')
        .update({
          title: data.title ?? undefined,
          focus_keyword: data.focusKeyword ?? undefined,
          topic: data.topic ?? undefined,
          category: data.category ?? undefined,
          country: data.country ?? undefined,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('user_id', ctx.userId)
        .select('id')
        .single();
      if (updateError || !updated) return jsonError('Article not found', 404);
      return jsonOk({ updated: true });
    },
    { mutating: true }
  )(request);
}
