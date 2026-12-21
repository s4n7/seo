import type { Database } from '@/types/database';
import { runWebsiteAudit } from '@/lib/seo/audit-runner';
import { buildAuditReport, buildOpportunityReport, buildMonetizationReport, buildArticleReport } from '@/lib/reporting/builders';
import { detectOpportunities } from '@/lib/opportunities/detection';
import { asJson } from '@/lib/supabase/json';

/**
 * Job handlers (spec §17). Each handler receives the service-role client and
 * the job row; handlers must be idempotent where practical (audits upsert
 * pages per audit_id, reports append a new row).
 */

type Db = import('@supabase/supabase-js').SupabaseClient<Database>;

export interface JobRow {
  id: string;
  user_id: string;
  project_id: string | null;
  type: string;
  payload: Record<string, unknown>;
}

export type JobOutcome = { status: 'completed' | 'failed' | 'partially_completed'; error?: string; result?: Record<string, unknown> };

export async function runJobHandler(db: Db, job: JobRow): Promise<JobOutcome> {
  switch (job.type) {
    case 'website_audit':
      return runWebsiteAuditJob(db, job);
    case 'report_generation':
      return runReportGenerationJob(db, job);
    case 'gsc_sync':
      return runGscSyncJob(db, job);
    case 'serp_analysis':
      return runSerpAnalysisJob(db, job);
    case 'keyword_research':
      return runKeywordResearchJob(db, job);
    case 'article_processing':
      return runArticleProcessingJob(db, job);
    default:
      return { status: 'failed', error: `Unknown job type: ${job.type}` };
  }
}

async function runWebsiteAuditJob(db: Db, job: JobRow): Promise<JobOutcome> {
  const auditId = String(job.payload.auditId ?? '');
  if (!auditId) return { status: 'failed', error: 'missing auditId' };
  const result = await runWebsiteAudit(db, auditId);
  return { status: result.status, error: result.error ?? undefined, result: { auditId } };
}

async function runReportGenerationJob(db: Db, job: JobRow): Promise<JobOutcome> {
  const reportType = String(job.payload.reportType ?? 'audit');
  const sourceId = job.payload.sourceId ? String(job.payload.sourceId) : null;
  const projectId = job.project_id ?? (job.payload.projectId ? String(job.payload.projectId) : null);

  let built: Awaited<ReturnType<typeof buildAuditReport>> = null;
  let title = 'Report';

  if (reportType === 'audit' && sourceId) {
    built = await buildAuditReport(db, sourceId, job.user_id);
    title = built?.payload.meta.title ?? 'SEO Audit Report';
    if (!built) return { status: 'failed', error: 'Audit not found for report generation' };
  } else if (reportType === 'opportunity') {
    built = await buildOpportunityReport(db, projectId, job.user_id);
    title = built?.payload.meta.title ?? 'SEO Opportunity Report';
  } else if (reportType === 'monetization') {
    built = await buildMonetizationReport(db, projectId, job.user_id);
    title = built?.payload.meta.title ?? 'Monetization Report';
  } else if (reportType === 'article' && sourceId) {
    built = await buildArticleReport(db, sourceId, job.user_id);
    title = built?.payload.meta.title ?? 'Article Report';
    if (!built) return { status: 'failed', error: 'Article not found for report generation' };
  } else {
    return { status: 'failed', error: `Invalid report generation request (type=${reportType}, sourceId=${sourceId})` };
  }

  const { error } = await db.from('reports').insert({
    user_id: job.user_id,
    project_id: built?.projectId ?? projectId,
    type: reportType,
    title,
    source_type: sourceId ? reportType : null,
    source_id: sourceId,
    payload: asJson(built?.payload ?? {}),
    data_sources: asJson(built?.payload.meta.dataSources ?? []),
    unavailable: asJson(built?.payload.meta.unavailable ?? []),
    period_start: built?.payload.meta.period?.start ?? null,
    period_end: built?.payload.meta.period?.end ?? null,
  });
  if (error) return { status: 'failed', error: `report insert failed: ${error.message}` };
  return { status: 'completed' };
}

async function runGscSyncJob(db: Db, job: JobRow): Promise<JobOutcome> {
  const { querySearchAnalytics, testGscConnection } = await import('@/lib/integrations/search-console');
  const { decryptTokens } = await import('@/lib/integrations/google-oauth');
  const siteUrl = String(job.payload.siteUrl ?? '');
  const startDate = String(job.payload.startDate ?? '');
  const endDate = String(job.payload.endDate ?? '');
  const projectId = job.project_id;
  if (!siteUrl || !startDate || !endDate) return { status: 'failed', error: 'missing siteUrl/startDate/endDate' };

  const { data: integration } = await db
    .from('integrations')
    .select('config')
    .eq('user_id', job.user_id)
    .eq('provider', 'search_console')
    .maybeSingle();
  const config = (integration?.config ?? {}) as { tokens?: string; property?: string };
  if (!config.tokens) return { status: 'failed', error: 'Search Console is not connected (no stored tokens)' };
  const tokens = decryptTokens(config.tokens);
  if (!tokens) return { status: 'failed', error: 'Stored Search Console tokens could not be decrypted (check APP_ENCRYPTION_KEY)' };

  try {
    // 'date' dimension gives per-day rows so trend detection works.
    const result = await querySearchAnalytics(tokens.refreshToken, siteUrl, startDate, endDate, ['date', 'query', 'page'], 25000);
    const rows = result.rows
      .map((r) => ({
        user_id: job.user_id,
        project_id: projectId,
        site_url: siteUrl,
        query: r.keys[1] ?? null,
        page: r.keys[2] ?? '',
        date: r.keys[0] ?? endDate,
        clicks: r.clicks,
        impressions: r.impressions,
        ctr: r.ctr,
        position: r.position,
        synced_at: result.syncedAt,
      }))
      .filter((r) => r.page);

    // Idempotent resync: replace this site+range's rows.
    await db.from('search_console_metrics').delete().eq('user_id', job.user_id).eq('site_url', siteUrl).gte('date', startDate).lte('date', endDate);

    let inserted = 0;
    const batchSize = 500;
    for (let i = 0; i < rows.length; i += batchSize) {
      const { error } = await db.from('search_console_metrics').insert(rows.slice(i, i + batchSize));
      if (error) return { status: 'failed', error: `metrics insert failed: ${error.message}` };
      inserted += Math.min(batchSize, rows.length - i);
    }
    await db
      .from('integrations')
      .update({ status: 'connected', last_synced_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() })
      .eq('user_id', job.user_id)
      .eq('provider', 'search_console');
    return { status: 'completed', result: { rows: inserted } };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db
      .from('integrations')
      .update({ status: 'error', last_error: message, updated_at: new Date().toISOString() })
      .eq('user_id', job.user_id)
      .eq('provider', 'search_console');
    return { status: 'failed', error: message };
  }
}

async function runSerpAnalysisJob(db: Db, job: JobRow): Promise<JobOutcome> {
  const { fetchSerp } = await import('@/lib/integrations/serp-provider');
  const keyword = String(job.payload.keyword ?? '');
  const country = String(job.payload.country ?? 'US');
  if (!keyword) return { status: 'failed', error: 'missing keyword' };
  const serp = await fetchSerp(keyword, country);
  if (!serp) return { status: 'failed', error: 'SERP provider not configured or request failed' };
  return { status: 'completed', result: { features: serp.features, results: serp.results.length } };
}

async function runKeywordResearchJob(db: Db, job: JobRow): Promise<JobOutcome> {
  const { researchKeywords } = await import('@/lib/keywords/engine');
  const { saveKeywordResearch } = await import('@/lib/keywords/persist');
  const researchId = String(job.payload.researchId ?? '');
  if (!researchId) return { status: 'failed', error: 'missing researchId' };
  const { data: research } = await db.from('keyword_research').select('*').eq('id', researchId).maybeSingle();
  if (!research || research.user_id !== job.user_id) return { status: 'failed', error: 'keyword_research record not found' };

  await db.from('keyword_research').update({ status: 'processing' }).eq('id', researchId);
  try {
    const result = await researchKeywords(
      {
        seed: research.seed,
        country: research.country ?? 'US',
        language: research.language ?? 'en',
        intent: research.intent,
        industry: research.industry,
        useGoogleAds: job.payload.useGoogleAds === true,
      },
      research.user_id,
      db
    );
    const counts = await saveKeywordResearch(db, research.user_id, research.project_id, researchId, result);
    await db
      .from('keyword_research')
      .update({ status: 'completed', keywords_found: counts.saved, provider: result.provider, summary: asJson({ dataSources: result.dataSources, unavailable: result.unavailable, clusters: result.clusters.slice(0, 10), methodology: result.methodology, notes: result.notes }) })
      .eq('id', researchId);
    return { status: 'completed', result: { keywords: counts.saved } };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db.from('keyword_research').update({ status: 'failed' }).eq('id', researchId);
    return { status: 'failed', error: message };
  }
}

async function runArticleProcessingJob(db: Db, job: JobRow): Promise<JobOutcome> {
  const { optimizeArticle } = await import('@/lib/articles/optimize');
  const { analyzeArticle } = await import('@/lib/articles/analyze');
  const articleId = String(job.payload.articleId ?? '');
  const mode = String(job.payload.mode ?? 'optimize');
  if (!articleId) return { status: 'failed', error: 'missing articleId' };
  const { data: article } = await db.from('articles').select('*').eq('id', articleId).maybeSingle();
  if (!article || article.user_id !== job.user_id) return { status: 'failed', error: 'article not found' };

  const modes = (job.payload.modes as string[] | undefined) ?? ['metadata_only'];
  const output =
    mode === 'analyze'
      ? { analysis: analyzeArticle({ content: article.original_content, proposedTitle: article.title, focusKeyword: article.focus_keyword, topic: article.topic }), suggestions: [], aiUsed: false, metadata: null, finalPackage: null, outline: null, notes: [] as string[] }
      : await optimizeArticle(
          {
            content: article.original_content,
            proposedTitle: article.title,
            topic: article.topic,
            focusKeyword: article.focus_keyword,
            country: article.country,
            language: article.language,
            category: article.category,
            modes: modes as never,
          },
          article.user_id,
          db
        );

  const { error } = await db.from('article_analyses').insert({
    article_id: articleId,
    user_id: article.user_id,
    mode,
    seo_score: output.analysis.score,
    category_scores: asJson({ categories: output.analysis.categories, methodology: output.analysis.methodology }),
    issues: asJson(output.analysis.issues),
    keywords: asJson({ focus: article.focus_keyword }),
    metadata: asJson(output.metadata ?? {}),
    optimized_content: output.finalPackage?.optimizedArticle ?? null,
    suggestions: asJson(output.suggestions ?? []),
    ai_used: output.aiUsed,
  });
  if (error) return { status: 'failed', error: `article_analyses insert failed: ${error.message}` };
  if (output.finalPackage) {
    await db.from('articles').update({ current_content: output.finalPackage.optimizedArticle, updated_at: new Date().toISOString() }).eq('id', articleId);
  }
  return { status: 'completed' };
}
