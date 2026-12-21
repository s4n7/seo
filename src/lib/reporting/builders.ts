import type { Database, Tables } from '@/types/database';
import type { SupabaseClient } from '@supabase/supabase-js';
import { runAgent } from '@/lib/ai/orchestration';
import { REPORT_NARRATIVE_PROMPT } from '@/lib/ai/prompts';
import { ReportNarrativeSchema } from '@/lib/ai/schemas';
import { isGlmConfigured } from '@/lib/ai/glm-client';
import { SCORING_METHODOLOGY } from '@/lib/seo/scoring/audit-score';
import { OPPORTUNITY_SCORING_METHODOLOGY } from '@/lib/opportunities/scoring';
import { KEYWORD_SCORING_METHODOLOGY } from '@/lib/keywords/scoring';
import { ARTICLE_SCORING_METHODOLOGY } from '@/lib/articles/analyze';

/**
 * Report builders (spec §12). Every report records its data sources, dates
 * and unavailable measurements. Executive summaries are deterministic by
 * default; GLM writes the narrative when configured (labeled).
 */

export interface ReportSection {
  title: string;
  kind: 'text' | 'list' | 'table' | 'score';
  text?: string;
  items?: string[];
  table?: { columns: string[]; rows: (string | number | null)[][]; note?: string };
  score?: { value: number; label: string };
}

export interface ReportPayload {
  meta: {
    type: 'audit' | 'opportunity' | 'monetization' | 'article';
    title: string;
    generatedAt: string;
    period?: { start: string; end: string } | null;
    project?: { id: string; name: string; url: string } | null;
    dataSources: string[];
    unavailable: string[];
  };
  executiveSummary: { summary: string; topActions: string[]; limitations: string[]; source: 'ai' | 'deterministic' };
  sections: ReportSection[];
}

type Db = SupabaseClient<Database>;

async function aiNarrative(userId: string, db: Db, dataSummary: string, contextTitle: string): Promise<{ summary: string; topActions: string[]; limitations: string[]; source: 'ai' | 'deterministic' } | null> {
  if (!isGlmConfigured()) return null;
  const result = await runAgent('report_narrative', userId, REPORT_NARRATIVE_PROMPT, { report_data: dataSummary }, ReportNarrativeSchema, db, { cacheTtlSeconds: 3600, trustedContext: `Report: ${contextTitle}. All numbers in the data are measured facts; cite them, do not invent others.` });
  if (!result) return null;
  return { summary: result.summary, topActions: result.topActions, limitations: result.limitations, source: 'ai' };
}

/* ------------------------------------------------------------------ */
/* 12.1 Website Audit Report                                           */
/* ------------------------------------------------------------------ */

export async function buildAuditReport(db: Db, auditId: string, userId: string): Promise<{ payload: ReportPayload; projectId: string | null } | null> {
  const { data: audit } = await db.from('audits').select('*').eq('id', auditId).maybeSingle();
  if (!audit || audit.user_id !== userId) return null;

  const { data: pages } = await db.from('audit_pages').select('id, url, title, word_count, status_code, scores').eq('audit_id', auditId).order('created_at').limit(200);
  const { data: issues } = await db.from('seo_issues').select('*').eq('audit_id', auditId).order('severity').limit(500);

  const summary = (audit.summary ?? {}) as {
    methodology?: string;
    dataSources?: string[];
    unavailable?: string[];
    issueCounts?: Record<string, number>;
    topIssues?: { code: string; title: string; count: number }[];
    pagesFailed?: number;
    aiPagesAnalyzed?: number;
    psiPagesAnalyzed?: number;
    generatedAt?: string;
  };

  const overall = audit.overall_score ?? 0;
  const counts = summary.issueCounts ?? {};
  const severityRank: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  const sortedIssues = (issues ?? []).slice().sort((a, b) => (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9));
  const pageRows = (pages ?? []).map((p) => {
    const scores = (p.scores ?? {}) as { overall?: number };
    return [p.url, p.status_code, p.word_count, scores.overall ?? null];
  });

  const dataSummary = JSON.stringify({
    type: 'audit',
    target: audit.target,
    status: audit.status,
    overallScore: overall,
    pagesTotal: audit.pages_total,
    pagesAudited: audit.pages_audited,
    issueCounts: counts,
    topIssues: summary.topIssues,
    categoryScores: audit.category_scores,
  });

  const narrative =
    (await aiNarrative(userId, db, dataSummary, `Audit of ${audit.target}`)) ?? {
      summary: `The audit of ${audit.target} analyzed ${audit.pages_audited ?? 0} of ${audit.pages_total ?? 0} target pages and produced an internal SEO score of ${overall}/100. ${counts.critical ?? 0} critical, ${counts.high ?? 0} high, ${counts.medium ?? 0} medium and ${counts.low ?? 0} low severity issues were detected by the rules engine${summary.aiPagesAnalyzed ? `, with GLM content analysis on ${summary.aiPagesAnalyzed} page(s)` : ''}. This score is an internal diagnostic, not a Google ranking metric.`,
      topActions: (summary.topIssues ?? []).slice(0, 5).map((t) => `Fix "${t.title}" (affects ${t.count} page(s))`),
      limitations: (summary.unavailable ?? []).map((u) => `Unavailable: ${u}`),
      source: 'deterministic' as const,
    };

  const sections: ReportSection[] = [
    { title: 'Overall SEO Score', kind: 'score', score: { value: overall, label: 'Internal diagnostic score (0–100), not a Google ranking score' } },
    { title: 'Scoring Methodology', kind: 'text', text: summary.methodology ?? SCORING_METHODOLOGY },
    {
      title: 'Technical SEO Findings',
      kind: 'table',
      table: {
        columns: ['Severity', 'Issue', 'Evidence', 'Recommendation'],
        rows: sortedIssues.filter((i) => i.category === 'technical').slice(0, 30).map((i) => [i.severity, i.title, (i.evidence ?? '').slice(0, 120), (i.recommendation ?? '').slice(0, 160)]),
        note: 'Detected by the deterministic rules engine from the crawled HTML and server responses.',
      },
    },
    {
      title: 'On-Page SEO Findings',
      kind: 'table',
      table: {
        columns: ['Severity', 'Issue', 'Evidence', 'Recommendation'],
        rows: sortedIssues.filter((i) => i.category === 'on_page').slice(0, 30).map((i) => [i.severity, i.title, (i.evidence ?? '').slice(0, 120), (i.recommendation ?? '').slice(0, 160)]),
      },
    },
    {
      title: 'Content Quality',
      kind: 'table',
      table: {
        columns: ['Severity', 'Issue', 'Evidence', 'Source'],
        rows: sortedIssues.filter((i) => i.category === 'content_quality').slice(0, 30).map((i) => [i.severity, i.title, (i.evidence ?? '').slice(0, 140), i.data_source === 'ai' ? 'GLM AI analysis (labeled)' : 'rules engine']),
        note: 'AI-labeled issues are GLM suggestions; everything else is measured by the rules engine.',
      },
    },
    {
      title: 'Pages',
      kind: 'table',
      table: { columns: ['URL', 'HTTP', 'Words', 'Score'], rows: pageRows.slice(0, 50) },
    },
  ];

  return {
    payload: {
      meta: {
        type: 'audit',
        title: `SEO Audit Report — ${audit.target}`,
        generatedAt: new Date().toISOString(),
        project: null,
        dataSources: summary.dataSources ?? ['Rules engine'],
        unavailable: summary.unavailable ?? [],
      },
      executiveSummary: narrative,
      sections,
    },
    projectId: audit.project_id,
  };
}

/* ------------------------------------------------------------------ */
/* 12.2 SEO Opportunity Report                                         */
/* ------------------------------------------------------------------ */

export async function buildOpportunityReport(db: Db, projectId: string | null, userId: string): Promise<{ payload: ReportPayload; projectId: string | null } | null> {
  let query = db.from('opportunities').select('*').eq('user_id', userId).order('opportunity_score', { ascending: false }).limit(300);
  if (projectId) query = query.eq('project_id', projectId);
  const { data: opportunities } = await query;

  let project: { id: string; name: string; url: string } | null = null;
  if (projectId) {
    const { data: p } = await db.from('projects').select('id, name, url').eq('id', projectId).maybeSingle();
    if (p) project = p;
  }

  const list = opportunities ?? [];
  const quickWins = list.filter((o) => (o.opportunity_score ?? 0) >= 70 && o.difficulty === 'easy');
  const byType = new Map<string, typeof list>();
  for (const o of list) {
    byType.set(o.type, [...(byType.get(o.type) ?? []), o]);
  }

  const dataSummary = JSON.stringify({
    type: 'opportunities',
    total: list.length,
    quickWins: quickWins.length,
    byType: Array.from(byType.entries()).map(([t, os]) => ({ type: t, count: os.length })),
    top: list.slice(0, 10).map((o) => ({ type: o.type, url: o.url, score: o.opportunity_score, priority: o.priority, evidence: o.evidence })),
  });

  const narrative =
    (await aiNarrative(userId, db, dataSummary, 'SEO Opportunity Report')) ?? {
      summary: `Analysis of your Search Console data identified ${list.length} SEO opportunities, including ${quickWins.length} quick wins (score ≥ 70 with easy implementation). Every finding is based on measured clicks, impressions, CTR and position data from your authorized Search Console property; benchmark comparisons use clearly-labeled internal estimates. No ranking or traffic outcome is guaranteed.`,
      topActions: list.slice(0, 5).map((o) => `${o.priority ?? ''} [${o.type}] ${(o.recommended_action ?? '').slice(0, 120)}`),
      limitations: list.length === 0 ? ['No opportunities found — sync Search Console data for the selected property and date range.'] : [],
      source: 'deterministic' as const,
    };

  const typeSections: ReportSection[] = Array.from(byType.entries()).map(([type, os]) => ({
    title: type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    kind: 'table' as const,
    table: {
      columns: ['URL', 'Score', 'Priority', 'Difficulty', 'Confidence', 'Recommended Action'],
      rows: os.slice(0, 15).map((o) => [o.url, o.opportunity_score, o.priority, o.difficulty, o.confidence, (o.recommended_action ?? '').slice(0, 160)]),
      note: os[0]?.data_source === 'gsc' ? 'Evidence: Google Search Console measurements + internal CTR benchmarks (estimates).' : 'Evidence source recorded per opportunity.',
    },
  }));

  return {
    payload: {
      meta: {
        type: 'opportunity',
        title: `SEO Opportunity Report${project ? ` — ${project.name}` : ''}`,
        generatedAt: new Date().toISOString(),
        project,
        dataSources: ['Google Search Console (measured clicks/impressions/CTR/position)', 'Internal CTR benchmarks (estimates, labeled)'],
        unavailable: list.length === 0 ? ['Search Console data not synced or empty for the selected range.'] : [],
      },
      executiveSummary: narrative,
      sections: [
        {
          title: 'Quick Wins (score ≥ 70, easy)',
          kind: 'table',
          table: {
            columns: ['URL', 'Type', 'Score', 'Action'],
            rows: quickWins.slice(0, 15).map((o) => [o.url, o.type, o.opportunity_score, (o.recommended_action ?? '').slice(0, 160)]),
            note: quickWins.length === 0 ? 'No quick wins in the current data set.' : undefined,
          },
        },
        { title: 'Scoring Methodology', kind: 'text', text: OPPORTUNITY_SCORING_METHODOLOGY },
        ...typeSections,
      ],
    },
    projectId,
  };
}

/* ------------------------------------------------------------------ */
/* 12.3 Monetization Report                                            */
/* ------------------------------------------------------------------ */

export async function buildMonetizationReport(db: Db, projectId: string | null, userId: string): Promise<{ payload: ReportPayload; projectId: string | null } | null> {
  let kwQuery = db
    .from('keywords')
    .select('id, keyword, cpc, currency, search_volume, competition, intent, project_id')
    .eq('user_id', userId)
    .not('cpc', 'is', null)
    .order('cpc', { ascending: false })
    .limit(100);
  if (projectId) kwQuery = kwQuery.eq('project_id', projectId);
  const { data: commercialKeywords } = await kwQuery;

  let metricQuery = db.from('monetization_metrics').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(500);
  if (projectId) metricQuery = metricQuery.eq('project_id', projectId);
  const { data: monetizationMetrics } = await metricQuery;

  let project: { id: string; name: string; url: string } | null = null;
  if (projectId) {
    const { data: p } = await db.from('projects').select('id, name, url').eq('id', projectId).maybeSingle();
    if (p) project = p;
  }

  const actualRevenue = (monetizationMetrics ?? []).filter((m) => m.is_actual && m.metric_type === 'revenue');
  const rpmMetrics = (monetizationMetrics ?? []).filter((m) => m.metric_type === 'rpm' && m.is_actual);
  const estimateCpcs = (monetizationMetrics ?? []).filter((m) => m.metric_type === 'cpc');

  const dataSummary = JSON.stringify({
    type: 'monetization',
    keywordsWithCpc: (commercialKeywords ?? []).length,
    topCpc: (commercialKeywords ?? []).slice(0, 10).map((k) => ({ keyword: k.keyword, cpc: k.cpc, currency: k.currency, volume: k.search_volume })),
    actualRevenueRows: actualRevenue.length,
    providerMetrics: estimateCpcs.length,
  });

  const narrative =
    (await aiNarrative(userId, db, dataSummary, 'Monetization Report')) ?? {
      summary: `Monetization analysis covers ${(commercialKeywords ?? []).length} commercial keywords with provider CPC data${actualRevenue.length > 0 ? ` and actual publisher revenue from authorized reporting (${actualRevenue.length} revenue records)` : ' (no authorized publisher reporting connected — revenue indicators only, no fabricated income)'}. CPC, CPM and RPM are kept strictly distinct: CPC/CPM are advertiser-side metrics; RPM is publisher revenue per 1,000 page views as reported by your provider.`,
      topActions: (commercialKeywords ?? []).slice(0, 5).map((k) => `Evaluate "${k.keyword}" (CPC ${k.cpc} ${k.currency ?? 'USD'}${k.search_volume ? `, volume ${k.search_volume}` : ''}) for a dedicated buyer-intent article.`),
      limitations: [
        ...(estimateCpcs.length === 0 && (commercialKeywords ?? []).length === 0 ? ['No keyword provider or Google Ads data available — CPC/volume columns empty rather than estimated.'] : []),
        ...(actualRevenue.length === 0 ? ['Publisher revenue unavailable — connect AdSense reporting for actual revenue/RPM.'] : []),
      ],
      source: 'deterministic' as const,
    };

  const geoRows = new Map<string, (string | number | null)[]>();
  for (const m of monetizationMetrics ?? []) {
    if (m.country && (m.metric_type === 'cpc' || m.metric_type === 'search_volume')) {
      const key = `${m.country}:${m.keyword_id ?? ''}`;
      geoRows.set(key, [m.country, m.metric_type, m.value, m.currency, m.is_actual ? 'actual' : 'estimate']);
    }
  }

  return {
    payload: {
      meta: {
        type: 'monetization',
        title: `Monetization Intelligence Report${project ? ` — ${project.name}` : ''}`,
        generatedAt: new Date().toISOString(),
        project,
        dataSources: [
          ...((commercialKeywords ?? []).length > 0 ? ['Keyword provider / Google Ads (CPC + volume estimates, advertiser-side)'] : []),
          ...(actualRevenue.length > 0 ? ['Google AdSense Management API (ACTUAL publisher revenue/RPM)'] : []),
        ],
        unavailable: [
          ...((commercialKeywords ?? []).length === 0 ? ['CPC data — no keyword provider configured'] : []),
          ...(actualRevenue.length === 0 ? ['Actual publisher revenue — AdSense not connected; indicators only'] : []),
        ],
      },
      executiveSummary: narrative,
      sections: [
        {
          title: 'Commercial Keyword Opportunities (provider CPC data)',
          kind: 'table',
          table: {
            columns: ['Keyword', 'CPC', 'Currency', 'Volume', 'Competition', 'Intent'],
            rows: (commercialKeywords ?? []).slice(0, 50).map((k) => [k.keyword, k.cpc, k.currency, k.search_volume, k.competition, k.intent]),
            note: 'CPC is the ADVERTISER cost per click — it is not publisher revenue. High CPC ≠ high RPM.',
          },
        },
        { title: 'CPC / CPM / RPM Definitions', kind: 'text', text: 'CPC = advertiser cost per click. CPM = advertiser cost per 1,000 AD impressions. RPM = publisher revenue per 1,000 page views (per the reporting provider). These metrics are never treated as interchangeable; high CPC does not guarantee high publisher CPM or RPM.' },
        {
          title: 'Publisher Revenue (actual, when connected)',
          kind: 'table',
          table: {
            columns: ['Period', 'Metric', 'Value', 'Currency', 'Source'],
            rows: [
              ...actualRevenue.slice(0, 25).map((m) => [`${m.period_start ?? '?'} → ${m.period_end ?? '?'}`, 'revenue', m.value, m.currency, m.source ?? '']),
              ...rpmMetrics.slice(0, 25).map((m) => [`${m.period_start ?? '?'} → ${m.period_end ?? '?'}`, 'RPM', m.value, m.currency, m.source ?? '']),
            ],
            note: actualRevenue.length === 0 ? 'Not connected — monetization opportunity indicators are shown instead of fabricated income.' : 'Actual values from authorized publisher reporting.',
          },
        },
        {
          title: 'Geographic Comparison',
          kind: 'table',
          table: {
            columns: ['Country', 'Metric', 'Value', 'Currency', 'Type'],
            rows: Array.from(geoRows.values()).slice(0, 40),
            note: geoRows.size === 0 ? 'No per-country provider metrics stored yet. Run geographic research from the Monetization page.' : undefined,
          },
        },
        { title: 'Keyword Opportunity Methodology', kind: 'text', text: KEYWORD_SCORING_METHODOLOGY },
      ],
    },
    projectId,
  };
}

/* ------------------------------------------------------------------ */
/* 12.4 Article Report                                                 */
/* ------------------------------------------------------------------ */

export async function buildArticleReport(db: Db, articleId: string, userId: string): Promise<{ payload: ReportPayload; projectId: string | null } | null> {
  const { data: article } = await db.from('articles').select('*').eq('id', articleId).maybeSingle();
  if (!article || article.user_id !== userId) return null;
  const { data: analyses } = await db.from('article_analyses').select('*').eq('article_id', articleId).order('created_at', { ascending: false }).limit(20);

  const latest = (analyses ?? [])[0];
  const categoryScores = ((latest?.category_scores ?? {}) as { categories?: { category: string; weight: number; score: number; explanation: string }[] })?.categories ?? [];
  const suggestions = ((latest?.suggestions ?? []) as { label: string; original: string; suggested: string; rationale: string; status: string }[]) ?? [];
  const metadata = (latest?.metadata ?? {}) as { seoTitle?: string; metaDescription?: string; focusKeyphrase?: string; slug?: string };

  const dataSummary = JSON.stringify({
    type: 'article',
    title: article.title,
    wordCount: article.original_content?.split(/\s+/).length ?? 0,
    score: latest?.seo_score,
    aiUsed: latest?.ai_used,
    categories: categoryScores,
    suggestionCount: suggestions.length,
  });

  const narrative =
    (await aiNarrative(userId, db, dataSummary, `Article report — ${article.title ?? 'untitled'}`)) ?? {
      summary: `The article "${article.title ?? 'untitled'}" scored ${latest?.seo_score ?? 'n/a'}/100 on the article SEO scale (weighted: intent, keywords, quality, structure, readability, metadata, internal linking; keyword repetition is penalized, not rewarded). ${latest?.ai_used ? 'GLM contributed analysis and optimization suggestions, labeled as AI output.' : 'Analysis is fully deterministic (GLM not configured).'} ${suggestions.length} optimization suggestion(s) were generated; the original article is always preserved.`,
      topActions: suggestions.filter((s) => s.status !== 'rejected').slice(0, 5).map((s) => `Apply: ${s.label}`),
      limitations: latest?.ai_used ? [] : ['AI-powered rewriting and structure suggestions unavailable (GLM not configured).'],
      source: 'deterministic' as const,
    };

  return {
    payload: {
      meta: {
        type: 'article',
        title: `Article SEO Report — ${article.title ?? 'Untitled'}`,
        generatedAt: new Date().toISOString(),
        project: null,
        dataSources: [latest?.ai_used ? 'Rules engine + GLM AI analysis (labeled)' : 'Rules engine (deterministic)'],
        unavailable: latest?.ai_used ? [] : ['AI analysis (GLM not configured)'],
      },
      executiveSummary: narrative,
      sections: [
        { title: 'Article SEO Score', kind: 'score', score: { value: latest?.seo_score ?? 0, label: 'Weighted article score (repetition penalized)' } },
        { title: 'Methodology', kind: 'text', text: ARTICLE_SCORING_METHODOLOGY },
        { title: 'Search Intent & Keyword Targets', kind: 'text', text: `Dominant intent (deterministic classification): focus keyphrase "${article.focus_keyword ?? metadata.focusKeyphrase ?? 'not set'}", topic "${article.topic ?? 'not set'}". Metadata generated: title "${metadata.seoTitle ?? 'n/a'}", description "${metadata.metaDescription ?? 'n/a'}", slug "${metadata.slug ?? 'n/a'}".` },
        {
          title: 'Category Scores',
          kind: 'table',
          table: {
            columns: ['Category', 'Weight', 'Score', 'Explanation'],
            rows: categoryScores.map((c) => [c.category, `${Math.round(c.weight * 100)}%`, c.score, c.explanation.slice(0, 140)]),
          },
        },
        {
          title: 'Original vs Optimized (suggestions)',
          kind: 'table',
          table: {
            columns: ['Change', 'Status', 'Original (excerpt)', 'Suggested (excerpt)'],
            rows: suggestions.slice(0, 20).map((s) => [s.label, s.status, s.original.slice(0, 80), s.suggested.slice(0, 80)]),
            note: 'Every suggestion is individually acceptable/rejectable; the original is preserved.',
          },
        },
        {
          title: 'Final Optimized Article',
          kind: 'text',
          text: (latest?.optimized_content ?? article.current_content ?? article.original_content ?? '').slice(0, 4000) + ((latest?.optimized_content ?? article.current_content ?? article.original_content ?? '').length > 4000 ? '\n\n[truncated in report — full text stored in the article record]' : ''),
        },
      ],
    },
    projectId: article.project_id,
  };
}

/* ------------------------------------------------------------------ */
/* Historical comparison (spec §12.5)                                  */
/* ------------------------------------------------------------------ */

export interface AuditComparison {
  auditA: { id: string; date: string; score: number | null };
  auditB: { id: string; date: string; score: number | null };
  scoreDelta: number | null;
  issueDelta: Record<string, number>;
  categoryDelta: Record<string, number>;
}

export async function compareAudits(db: Db, auditIdA: string, auditIdB: string, userId: string): Promise<AuditComparison | null> {
  const { data: a } = await db.from('audits').select('id, user_id, created_at, overall_score, category_scores, target').eq('id', auditIdA).maybeSingle();
  const { data: b } = await db.from('audits').select('id, user_id, created_at, overall_score, category_scores, target').eq('id', auditIdB).maybeSingle();
  if (!a || !b || a.user_id !== userId || b.user_id !== userId) return null;

  const issueCount = async (auditId: string): Promise<Record<string, number>> => {
    const { data } = await db.from('seo_issues').select('severity').eq('audit_id', auditId);
    const counts: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const i of data ?? []) counts[i.severity] = (counts[i.severity] ?? 0) + 1;
    return counts;
  };
  const issuesA = await issueCount(auditIdA);
  const issuesB = await issueCount(auditIdB);

  const catsA = (a.category_scores ?? {}) as Record<string, { score: number }>;
  const catsB = (b.category_scores ?? {}) as Record<string, { score: number }>;
  const categoryDelta: Record<string, number> = {};
  for (const key of new Set([...Object.keys(catsA), ...Object.keys(catsB)])) {
    categoryDelta[key] = (catsB[key]?.score ?? 0) - (catsA[key]?.score ?? 0);
  }

  const issueDelta: Record<string, number> = {};
  for (const key of ['critical', 'high', 'medium', 'low']) {
    issueDelta[key] = (issuesB[key] ?? 0) - (issuesA[key] ?? 0);
  }

  return {
    auditA: { id: a.id, date: a.created_at, score: a.overall_score },
    auditB: { id: b.id, date: b.created_at, score: b.overall_score },
    scoreDelta: (b.overall_score ?? 0) - (a.overall_score ?? 0),
    issueDelta,
    categoryDelta,
  };
}
