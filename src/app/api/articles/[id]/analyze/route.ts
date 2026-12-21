import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { analyzeArticle } from '@/lib/articles/analyze';
import { asJson } from '@/lib/supabase/json';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const analyzeSchema = z.object({
  proposedTitle: z.string().max(200).optional().nullable(),
  focusKeyword: z.string().max(120).optional().nullable(),
  topic: z.string().max(200).optional().nullable(),
});

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withAuth(
    async (ctx) => {
      const { data: article, error } = await ctx.supabase
        .from('articles')
        .select('*')
        .eq('id', id)
        .eq('user_id', ctx.userId)
        .maybeSingle();
      if (error || !article) return jsonError('Article not found', 404);

      const overrides = await ctx.request.json().catch(() => ({}));
      const parsed = analyzeSchema.safeParse(overrides);
      if (!parsed.success) return jsonError('Invalid analysis input', 422);

      const analysis = analyzeArticle({
        content: article.original_content,
        proposedTitle: parsed.data.proposedTitle ?? article.title,
        focusKeyword: parsed.data.focusKeyword ?? article.focus_keyword,
        topic: parsed.data.topic ?? article.topic,
      });

      // Persist the analysis run.
      const { error: insertError } = await ctx.supabase.from('article_analyses').insert({
        article_id: article.id,
        user_id: ctx.userId,
        mode: 'analysis',
        seo_score: analysis.score,
        category_scores: asJson({ categories: analysis.categories, methodology: analysis.methodology }),
        issues: asJson(analysis.issues),
        keywords: asJson({ focus: parsed.data.focusKeyword ?? article.focus_keyword }),
        metadata: asJson({}),
        ai_used: false,
      });
      if (insertError) console.error('analysis insert failed:', insertError.message);

      await audit(ctx, 'articles.analyze', 'article', article.id, { score: analysis.score });
      return jsonOk({ analysis, aiAvailable: Boolean(process.env.GLM_API_KEY) });
    },
    { rateLimitAction: 'articles.analyze', mutating: true }
  )(request);
}
