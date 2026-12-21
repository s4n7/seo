import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { asJson } from '@/lib/supabase/json';

export const dynamic = 'force-dynamic';

/**
 * Accept/reject individual article suggestions (spec §10.6).
 * Accepting a suggestion updates the article's current_content when the
 * full optimized article is applied.
 */
const suggestionSchema = z.object({
  analysisId: z.string().uuid(),
  suggestionId: z.string().min(1).max(60),
  action: z.enum(['accept', 'reject']),
  applyContent: z.boolean().optional(),
});

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(
    async (ctx) => {
      const { data: input, error } = await parseBody(ctx.request, suggestionSchema);
      if (error) return error;

      const { data: article } = await ctx.supabase.from('articles').select('id, user_id, current_content, original_content').eq('id', id).eq('user_id', ctx.userId).maybeSingle();
      if (!article) return jsonError('Article not found', 404);

      const { data: analysis } = await ctx.supabase
        .from('article_analyses')
        .select('id, suggestions, optimized_content')
        .eq('id', input.analysisId)
        .eq('article_id', id)
        .eq('user_id', ctx.userId)
        .maybeSingle();
      if (!analysis) return jsonError('Analysis not found', 404);

      const suggestions = ((analysis.suggestions ?? []) as { id: string; status: string }[]).map((s) =>
        s.id === input.suggestionId ? { ...s, status: input.action === 'accept' ? 'accepted' : 'rejected' } : s
      );
      const target = suggestions.find((s) => s.id === input.suggestionId);
      if (!target) return jsonError('Suggestion not found', 404);

      const { error: updateError } = await ctx.supabase
        .from('article_analyses')
        .update({ suggestions: asJson(suggestions) })
        .eq('id', input.analysisId);
      if (updateError) return jsonError(updateError.message, 400);

      // Apply the optimized content when explicitly requested (final package).
      if (input.applyContent && analysis.optimized_content && input.action === 'accept') {
        await ctx.supabase
          .from('articles')
          .update({ current_content: analysis.optimized_content, updated_at: new Date().toISOString() })
          .eq('id', id);
      }

      await audit(ctx, 'articles.suggestion', 'article', id, { suggestionId: input.suggestionId, action: input.action });
      return jsonOk({ suggestions, applied: Boolean(input.applyContent) });
    },
    { rateLimitAction: 'articles.analyze', mutating: true }
  )(request);
}
