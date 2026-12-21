import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { secureFetch } from '@/lib/seo/crawler/fetcher';
import { extractFromHtml } from '@/lib/articles/extract';
import { isAllowed, parseRobots } from '@/lib/seo/crawler/robots';
import { fetchRobotsTxt } from '@/lib/seo/crawler/sitemap';
import { CRAWLER_USER_AGENT } from '@/lib/seo/crawler/fetcher';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const createSchema = z.object({
  title: z.string().max(200).optional().nullable(),
  content: z.string().min(50).max(200000),
  format: z.enum(['text', 'markdown']).optional(),
  sourceType: z.enum(['paste', 'url']).default('paste'),
  sourceUrl: z.string().max(2000).optional().nullable(),
  projectId: z.string().uuid().optional().nullable(),
  topic: z.string().max(200).optional().nullable(),
  focusKeyword: z.string().max(120).optional().nullable(),
  country: z.string().length(2).optional(),
  language: z.string().max(10).optional(),
  category: z.string().max(80).optional().nullable(),
});

export const GET = withAuth(async ({ supabase, userId }) => {
  const { data, error } = await supabase
    .from('articles')
    .select('id, title, source_type, content_format, focus_keyword, topic, country, language, category, created_at, updated_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) return jsonError(error.message, 400);
  return jsonOk({ articles: data ?? [] });
});

export const POST = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, createSchema);
    if (error) return error;

    let content = data.content;
    let format = data.format ?? 'text';
    let title = data.title ?? null;
    let sourceUrl: string | null = data.sourceUrl ?? null;
    let sourceType = data.sourceType;

    // URL mode: authorized crawl of a public article (robots respected).
    if (sourceType === 'url') {
      if (!sourceUrl) return jsonError('sourceUrl is required for url sourceType', 422);
      try {
        const robots = await fetchRobotsTxt(new URL(sourceUrl).origin);
        if (robots.txt) {
          const parsed = { ...parseRobots(robots.txt), fetchedAt: new Date().toISOString(), available: true };
          if (!isAllowed(parsed, sourceUrl, CRAWLER_USER_AGENT)) {
            return jsonError('This URL is disallowed by the site’s robots.txt — paste the article text instead.', 403);
          }
        }
        const res = await secureFetch(sourceUrl);
        if (!res.ok || !res.body) return jsonError(`Could not fetch the article (HTTP ${res.status}).`, 422);
        const extracted = extractFromHtml(res.body);
        if (extracted.wordCount < 50) return jsonError('Could not extract meaningful article text from this URL.', 422);
        content = extracted.text;
        format = extracted.format === 'text' ? 'text' : 'markdown';
        title = title ?? extracted.title;
        sourceUrl = res.url;
      } catch (e) {
        return jsonError(e instanceof Error ? e.message : 'Could not fetch the article URL', 422);
      }
    }

    const { data: article, error: insertError } = await ctx.supabase
      .from('articles')
      .insert({
        user_id: ctx.userId,
        project_id: data.projectId ?? null,
        title,
        original_content: content,
        current_content: null,
        content_format: format === 'text' ? 'text' : 'markdown',
        source_type: sourceType,
        source_url: sourceUrl,
        focus_keyword: data.focusKeyword ?? null,
        topic: data.topic ?? null,
        country: data.country ?? 'US',
        language: data.language ?? 'en',
        category: data.category ?? null,
      })
      .select('id')
      .single();
    if (insertError || !article) return jsonError('Could not save the article.', 400);

    await audit(ctx, 'articles.create', 'article', article.id, { sourceType, words: content.split(/\s+/).length });
    return jsonOk({ articleId: article.id }, 201);
  },
  { rateLimitAction: 'articles.analyze', mutating: true }
);
