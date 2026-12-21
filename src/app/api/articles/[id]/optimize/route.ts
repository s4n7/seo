import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { optimizeArticle } from '@/lib/articles/optimize';
import { asJson } from '@/lib/supabase/json';
import type { ArticleImprovementMode } from '@/types/domain';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const optimizeSchema = z.object({
  modes: z
    .array(
      z.enum([
        'metadata_only',
        'structure',
        'introduction',
        'section_rewrite',
        'full_rewrite',
        'readability',
        'topical_expansion',
        'faq',
        'internal_links',
      ])
    )
    .min(1)
    .max(9),
  proposedTitle: z.string().max(200).optional().nullable(),
  topic: z.string().max(200).optional().nullable(),
  focusKeyword: z.string().max(120).optional().nullable(),
  keywords: z
    .array(z.object({ keyword: z.string().max(120), intent: z.string().max(30).optional(), relevance: z.number().min(0).max(100).optional() }))
    .max(20)
    .optional(),
  sitePages: z.array(z.object({ url: z.string().max(500), title: z.string().max(200) })).max(40).optional(),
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

      const { data: input, error: parseError } = await parseBody(ctx.request, optimizeSchema);
      if (parseError) return parseError;

      const output = await optimizeArticle(
        {
          content: article.original_content,
          proposedTitle: input.proposedTitle ?? article.title,
          topic: input.topic ?? article.topic,
          focusKeyword: input.focusKeyword ?? article.focus_keyword,
          country: article.country,
          language: article.language,
          category: article.category,
          modes: input.modes as ArticleImprovementMode[],
          keywords: input.keywords,
          sitePages: input.sitePages,
        },
        ctx.userId,
        ctx.supabase
      );

      // Persist the optimization run.
      const { data: analysisRow, error: insertError } = await ctx.supabase
        .from('article_analyses')
        .insert({
          article_id: article.id,
          user_id: ctx.userId,
          mode: 'optimize',
          seo_score: output.analysis.score,
          category_scores: asJson({ categories: output.analysis.categories, methodology: output.analysis.methodology }),
          issues: asJson(output.analysis.issues),
          keywords: asJson({ focus: input.focusKeyword ?? article.focus_keyword, provided: input.keywords ?? [] }),
          metadata: asJson(output.metadata ?? {}),
          optimized_content: output.finalPackage?.optimizedArticle ?? null,
          suggestions: asJson(output.suggestions),
          ai_used: output.aiUsed,
        })
        .select('id')
        .single();
      if (insertError) console.error('optimization insert failed:', insertError.message);

      await audit(ctx, 'articles.optimize', 'article', article.id, { modes: input.modes, aiUsed: output.aiUsed });

      return jsonOk({
        analysisId: analysisRow?.id ?? null,
        aiUsed: output.aiUsed,
        analysis: output.analysis,
        reAnalysis: output.reAnalysis,
        suggestions: output.suggestions,
        outline: output.outline,
        metadata: output.metadata,
        finalPackage: output.finalPackage,
        notes: output.notes,
      });
    },
    { rateLimitAction: 'articles.optimize', mutating: true }
  )(request);
}
