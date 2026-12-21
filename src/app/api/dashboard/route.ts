import { withAuth, jsonOk } from '@/lib/api/helpers';

/**
 * Dashboard aggregation (spec §5). Every number comes from real stored data.
 * When nothing exists yet, zeros are returned — never fabricated analytics.
 */
export const dynamic = 'force-dynamic';

export const GET = withAuth(async ({ supabase, userId }) => {
  const [projects, audits, articles, keywords, opportunities, reports, jobs, gsc] = await Promise.all([
    supabase.from('projects').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.from('audits').select('id, overall_score, status, pages_audited, created_at', { count: 'exact' }).eq('user_id', userId).order('created_at', { ascending: false }).limit(50),
    supabase.from('articles').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.from('keywords').select('id, keyword, cpc, opportunity_score', { count: 'exact' }).eq('user_id', userId),
    supabase.from('opportunities').select('id, opportunity_score, status, type, priority, url, created_at', { count: 'exact' }).eq('user_id', userId).order('opportunity_score', { ascending: false, nullsFirst: false }).limit(200),
    supabase.from('reports').select('id, type, title, created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(10),
    supabase.from('background_jobs').select('id, type, status, progress, progress_total, error, created_at').eq('user_id', userId).in('status', ['pending', 'processing', 'partially_completed']).order('created_at', { ascending: false }).limit(10),
    supabase.from('search_console_metrics').select('clicks, impressions, ctr, position, date').eq('user_id', userId).limit(20000),
  ]);

  // Critical issues count requires the join through audits (seo_issues has no user_id column).
  const auditIds = (audits.data ?? []).map((a) => a.id);
  const criticalIssues = auditIds.length
    ? await supabase.from('seo_issues').select('severity', { count: 'exact', head: true }).in('audit_id', auditIds).eq('severity', 'critical')
    : { count: 0 };
  const highIssues = auditIds.length
    ? await supabase.from('seo_issues').select('severity', { count: 'exact', head: true }).in('audit_id', auditIds).eq('severity', 'high')
    : { count: 0 };

  // Average SEO score over audited audits with a score.
  const scored = (audits.data ?? []).filter((a) => a.overall_score !== null);
  const avgScore = scored.length ? Math.round(scored.reduce((acc, a) => acc + (a.overall_score ?? 0), 0) / scored.length) : null;
  const pagesAudited = (audits.data ?? []).reduce((acc, a) => acc + (a.pages_audited ?? 0), 0);

  // GSC aggregates (only when data exists — real measured data).
  const gscRows = gsc.data ?? [];
  const gscClicks = gscRows.reduce((acc, r) => acc + r.clicks, 0);
  const gscImpressions = gscRows.reduce((acc, r) => acc + r.impressions, 0);
  const positionWeighted = gscRows.reduce((acc, r) => acc + (r.position ?? 0) * r.impressions, 0);
  const impressionsTotal = gscRows.reduce((acc, r) => acc + r.impressions, 0);
  const avgCtr = gscImpressions > 0 ? Math.round((gscClicks / gscImpressions) * 10000) / 100 : null;
  const avgPosition = impressionsTotal > 0 ? Math.round((positionWeighted / impressionsTotal) * 10) / 10 : null;

  // Organic traffic trend by date (from GSC).
  const byDate = new Map<string, { clicks: number; impressions: number }>();
  for (const r of gscRows) {
    const agg = byDate.get(r.date) ?? { clicks: 0, impressions: 0 };
    agg.clicks += r.clicks;
    agg.impressions += r.impressions;
    byDate.set(r.date, agg);
  }
  const trafficTrend = Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-60)
    .map(([date, v]) => ({ date, clicks: v.clicks, impressions: v.impressions }));

  // SEO health trend: audit scores over time.
  const healthTrend = scored
    .slice()
    .reverse()
    .map((a) => ({ date: a.created_at.slice(0, 10), score: a.overall_score ?? 0 }));

  // Keyword opportunity distribution (buckets of opportunity score).
  const kwRows = keywords.data ?? [];
  const buckets = { high: 0, medium: 0, low: 0, unscored: 0 };
  for (const k of kwRows) {
    if (k.opportunity_score === null || k.opportunity_score === undefined) buckets.unscored++;
    else if (k.opportunity_score >= 70) buckets.high++;
    else if (k.opportunity_score >= 45) buckets.medium++;
    else buckets.low++;
  }

  // Issue distribution by severity (all audits of this user).
  const issueDistribution = [
    { severity: 'critical', count: criticalIssues.count ?? 0 },
    { severity: 'high', count: highIssues.count ?? 0 },
  ];

  // High-CPC keywords (real provider data only).
  const highCpcKeywords = kwRows
    .filter((k) => k.cpc !== null && k.cpc !== undefined)
    .sort((a, b) => (b.cpc ?? 0) - (a.cpc ?? 0))
    .slice(0, 5)
    .map((k) => ({ id: k.id, keyword: k.keyword, cpc: k.cpc }));

  const opportunityRows = opportunities.data ?? [];
  const openOpportunities = opportunityRows.filter((o) => o.status === 'open');

  return jsonOk({
    stats: {
      totalProjects: projects.count ?? 0,
      totalAudits: audits.count ?? 0,
      pagesAudited,
      averageSeoScore: avgScore,
      criticalIssues: criticalIssues.count ?? 0,
      highIssues: highIssues.count ?? 0,
      highPriorityOpportunities: openOpportunities.filter((o) => o.priority === 'P1').length,
      articlesAnalyzed: articles.count ?? 0,
      keywordsResearched: keywords.count ?? 0,
      highCpcKeywords,
      organicClicks: gscClicks,
      organicImpressions: gscImpressions,
      averageCtr: avgCtr,
      averagePosition: avgPosition,
      gscDataAvailable: gscRows.length > 0,
    },
    charts: {
      healthTrend,
      trafficTrend,
      keywordOpportunityDistribution: buckets,
      issueDistribution,
      opportunityTypes: countByType(openOpportunities),
      topOpportunities: openOpportunities.slice(0, 8).map((o) => ({
        id: o.id,
        type: o.type,
        url: o.url,
        score: o.opportunity_score,
        priority: o.priority,
      })),
    },
    recentAudits: (audits.data ?? []).slice(0, 6).map((a) => ({
      id: a.id,
      status: a.status,
      score: a.overall_score,
      pages: a.pages_audited,
      created_at: a.created_at,
    })),
    recentReports: reports.data ?? [],
    pendingJobs: jobs.data ?? [],
  });
});

function countByType(list: { type: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const o of list) out[o.type] = (out[o.type] ?? 0) + 1;
  return out;
}
