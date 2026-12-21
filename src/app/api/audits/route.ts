import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, jsonDbError, audit } from '@/lib/api/helpers';
import { enqueueJob } from '@/lib/queue/enqueue';
import { asJson } from '@/lib/supabase/json';
import { parseAndValidateUrl } from '@/lib/security/ssrf';

export const dynamic = 'force-dynamic';

const startSchema = z.object({
  projectId: z.string().uuid().optional().nullable(),
  type: z.enum(['single_page', 'website', 'sitemap', 'url_list']),
  target: z.string().max(2000).optional(),
  urlList: z.array(z.string().max(2000)).max(100).optional(),
  maxPages: z.number().int().min(1).max(100).optional(),
  includePsi: z.boolean().optional(),
  psiLimit: z.number().int().min(1).max(10).optional(),
  aiPagesLimit: z.number().int().min(0).max(10).optional(),
  followInternalLinks: z.boolean().optional(),
  focusKeyword: z.string().max(120).optional().nullable(),
});

export const GET = withAuth(async ({ supabase, userId }) => {
  const { data, error } = await supabase
    .from('audits')
    .select('id, type, target, status, overall_score, category_scores, pages_total, pages_audited, summary, error, created_at, completed_at, project_id')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return jsonError(error.message, 400);
  return jsonOk({ audits: data ?? [] });
});

export const POST = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, startSchema);
    if (error) return error;

    // Resolve target: explicit target, project URL, or URL list.
    let target = data.target ?? '';
    let projectId = data.projectId ?? null;
    if (projectId) {
      const { data: project } = await ctx.supabase.from('projects').select('id, url, sitemap_url, default_country, default_language').eq('id', projectId).eq('user_id', ctx.userId).maybeSingle();
      if (!project) return jsonError('Project not found', 404);
      if (data.type === 'sitemap' && project.sitemap_url) target = project.sitemap_url;
      else if (!target) target = project.url;
    }

    if (data.type === 'url_list') {
      if (!data.urlList || data.urlList.length === 0) return jsonError('urlList requires at least one URL', 422);
      target = data.urlList[0];
    }

    if (!target) return jsonError('A target URL is required', 422);
    try {
      parseAndValidateUrl(target);
      if (data.urlList) for (const u of data.urlList) parseAndValidateUrl(u);
    } catch (e) {
      return jsonError(e instanceof Error ? e.message : 'Invalid URL', 422);
    }

    const options = {
      maxPages: data.maxPages ?? 25,
      includePsi: data.includePsi ?? true,
      psiLimit: data.psiLimit ?? 3,
      aiPagesLimit: data.aiPagesLimit ?? 3,
      followInternalLinks: data.followInternalLinks ?? true,
      urlList: data.urlList,
      focusKeyword: data.focusKeyword ?? undefined,
    };

    const { data: audit_, error: insertError } = await ctx.supabase
      .from('audits')
      .insert({
        user_id: ctx.userId,
        project_id: projectId,
        type: data.type,
        target,
        status: 'pending',
        options: asJson(options),
        pages_total: data.type === 'url_list' ? (data.urlList?.length ?? 0) : null,
      })
      .select('id')
      .single();
    if (insertError || !audit_) return jsonDbError(insertError, 'Could not create the audit.');

    const enqueued = await enqueueJob(ctx.supabase, {
      userId: ctx.userId,
      projectId,
      type: 'website_audit',
      payload: { auditId: audit_.id },
    });
    if (!enqueued.jobId) return jsonDbError(enqueued.dbError, 'Could not queue the audit job.', 500);

    await audit(ctx, 'audit.start', 'audit', audit_.id, { type: data.type, target });
    return jsonOk({ auditId: audit_.id, jobId: enqueued.jobId, status: 'pending' }, 201);
  },
  { rateLimitAction: 'audit.start', mutating: true }
);
