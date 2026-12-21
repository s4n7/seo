import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import type { PageAnalysis, PagePerformance, SeoIssue } from '@/types/domain';
import { discoverPages } from './crawler/discovery';
import { secureFetch, mapWithConcurrency, withDomainSlot, CRAWLER_USER_AGENT } from './crawler/fetcher';
import { isAllowed, parseRobots, type RobotsInfo } from './crawler/robots';
import { fetchRobotsTxt } from './crawler/sitemap';
import { extractPage, type ExtractedPage } from './analysis/extract';
import { analyzeTechnical, analyzeSiteTechnical } from './analysis/technical';
import { analyzeOnPage } from './analysis/on-page';
import { analyzeContentQuality, findNearDuplicates } from './analysis/content';
import { analyzeStructuredData, generateStructuredDataRecommendations } from './analysis/structured-data';
import { computePageScore, aggregateSiteScore, SCORING_METHODOLOGY } from './scoring/audit-score';
import { runPageSpeed, isPageSpeedConfigured } from '@/lib/integrations/pagespeed';
import { runAgent } from '@/lib/ai/orchestration';
import { CONTENT_ANALYSIS_PROMPT } from '@/lib/ai/prompts';
import { ContentAnalysisSchema, type ContentAnalysis } from '@/lib/ai/schemas';
import { isGlmConfigured } from '@/lib/ai/glm-client';

/**
 * Engine 1 orchestrator: runs a full audit for an existing audits row and
 * persists audit_pages + seo_issues. Executed by the background job worker
 * with a service-role client (progress is visible to the user via RLS reads).
 */

export interface AuditOptions {
  maxPages?: number;
  includePsi?: boolean;
  psiLimit?: number;
  aiPagesLimit?: number;
  followInternalLinks?: boolean;
  urlList?: string[];
  focusKeyword?: string;
}

const PAGE_CONCURRENCY = 2;
const MAX_EXTERNAL_CHECKS = 10;

type Db = SupabaseClient<Database>;

const EMPTY_PERF: PagePerformance = {
  psiAvailable: false,
  fieldDataAvailable: false,
  lcp: { name: 'LCP', value: null, unit: 's', score: 'unavailable', dataKind: 'unavailable' },
  inp: { name: 'INP', value: null, unit: 'ms', score: 'unavailable', dataKind: 'unavailable' },
  cls: { name: 'CLS', value: null, unit: '', score: 'unavailable', dataKind: 'unavailable' },
  fcp: { name: 'FCP', value: null, unit: 's', score: 'unavailable', dataKind: 'unavailable' },
  speedIndex: { name: 'Speed Index', value: null, unit: 's', score: 'unavailable', dataKind: 'unavailable' },
  totalBlockingTime: { name: 'TBT (diagnostic)', value: null, unit: 'ms', score: 'unavailable', dataKind: 'unavailable' },
  performanceScore: null,
  source: null,
};

async function setAudit(db: Db, auditId: string, patch: Database['public']['Tables']['audits']['Update']): Promise<void> {
  const { error } = await db.from('audits').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', auditId);
  if (error) console.error(`audit ${auditId} update failed:`, error.message);
}

const FETCH_FAILED_ISSUE = (url: string, message: string): SeoIssue => ({
  category: 'technical',
  code: 'fetch_failed',
  title: 'Page could not be fetched',
  severity: 'critical',
  priority: 'P1',
  description: 'The crawler could not retrieve this URL; the page cannot be analyzed and cannot rank while unreachable.',
  evidence: message,
  recommendation: 'Verify the URL is publicly reachable (no auth wall, no server error) and try again.',
  example: null,
  url,
  dataSource: 'rules-engine',
});

interface PageResult {
  url: string;
  analysis: PageAnalysis;
  page: ExtractedPage | null;
  fetchError: string | null;
}

async function analyzeOnePage(
  url: string,
  robotsAllowed: boolean | null,
  userId: string,
  db: Db,
  useAi: boolean,
  usePsi: boolean,
  focusKeyword?: string
): Promise<PageResult> {
  let html = '';
  let fetchRes: Awaited<ReturnType<typeof secureFetch>> | null = null;
  let fetchError: string | null = null;

  try {
    const host = new URL(url).host;
    fetchRes = await withDomainSlot(host, () => secureFetch(url));
    html = fetchRes.body;
  } catch (e) {
    fetchError = e instanceof Error ? e.message : String(e);
  }

  const finalUrl = fetchRes?.url ?? url;
  const page: ExtractedPage = fetchRes && fetchRes.body
    ? extractPage(fetchRes.body, finalUrl)
    : extractPage('<html><head><title></title></head><body></body></html>', finalUrl);

  const technicalIssues = fetchRes
    ? analyzeTechnical({ page, fetch: fetchRes, robotsAllowed, url })
    : [FETCH_FAILED_ISSUE(url, fetchError ?? 'unknown error')];

  const onPage = analyzeOnPage({ page, url: finalUrl, focusKeyword });

  let aiAnalysis: ContentAnalysis | null = null;
  if (useAi && page.wordCount > 200 && isGlmConfigured()) {
    aiAnalysis = await runAgent(
      'content_analysis',
      userId,
      CONTENT_ANALYSIS_PROMPT,
      { article_text: page.text.slice(0, 12000), page_title: page.title ?? '', meta_description: page.metaDescription ?? '' },
      ContentAnalysisSchema,
      db,
      { cacheTtlSeconds: 24 * 3600 }
    );
  }

  const content = analyzeContentQuality(page, finalUrl, aiAnalysis);
  const performance = usePsi ? await runPageSpeed(finalUrl, 'mobile') : EMPTY_PERF;
  const structuredData = analyzeStructuredData(page);
  const sdRecommendations = generateStructuredDataRecommendations(page, finalUrl);

  const linking = {
    internalLinkCount: page.internalLinks.length,
    brokenInternalLinks: 0, // computed at site level
    orphanCandidate: false,
    anchorVariety: page.internalLinks.length > 0 ? new Set(page.internalLinks.map((l) => l.anchor.toLowerCase())).size / page.internalLinks.length : 0,
  };

  const score = computePageScore({
    technicalIssues,
    onPageIssues: onPage.issues,
    contentIssues: content.issues,
    structuredDataIssues: [],
    linking,
    content,
    readability: { fleschScore: onPage.readability.fleschScore },
    structuredData,
    performance,
    measured: { content: page.wordCount > 0 },
  });

  const analysis: PageAnalysis = {
    url,
    finalUrl,
    statusCode: fetchRes?.status ?? null,
    redirectChain: fetchRes?.redirectChain ?? [],
    robotsAllowed,
    indexable: fetchRes ? !/(noindex|none)/i.test(page.metaRobots ?? '') && !/(noindex|none)/i.test(fetchRes.headers['x-robots-tag'] ?? '') : null,
    title: page.title,
    metaDescription: page.metaDescription,
    canonical: page.canonical,
    metaRobots: page.metaRobots,
    xRobotsTag: fetchRes?.headers['x-robots-tag'] ?? null,
    h1: page.h1[0] ?? null,
    headings: page.headings.slice(0, 40),
    wordCount: page.wordCount,
    https: page.https,
    mixedContent: page.mixedContent,
    images: {
      total: page.images.length,
      missingAlt: page.images.filter((i) => i.alt === null || i.alt.trim() === '').length,
      genericFilenames: page.images.filter((i) => /^(img|image|photo|picture|untitled|dsc[_-]?\d+)/i.test(i.filename)).length,
    },
    internalLinks: { total: page.internalLinks.length, broken: 0, anchors: page.internalLinks.slice(0, 20).map((l) => l.anchor) },
    externalLinks: { total: page.externalLinks.length, broken: 0, anchors: page.externalLinks.slice(0, 20).map((l) => l.anchor) },
    structuredData,
    performance,
    readability: { fleschScore: onPage.readability.fleschScore, avgSentenceLength: onPage.readability.avgSentenceLength, label: onPage.readability.label },
    keywordData: {
      focus: onPage.keyword.focus,
      density: onPage.keyword.density,
      inTitle: onPage.keyword.inTitle,
      inDescription: onPage.keyword.inDescription,
      inH1: onPage.keyword.inH1,
      inFirstParagraph: onPage.keyword.inFirstParagraph,
      inUrl: onPage.keyword.inUrl,
    },
    contentQuality: {
      measured: content.measured,
      depthLabel: content.depthLabel,
      freshness: content.freshness,
      aiAnalysisUsed: content.aiAnalysisUsed,
      notes: content.notes,
    },
    categoryScores: Object.fromEntries(score.categories.map((c) => [c.category, { score: c.score, measured: c.measured, explanation: c.explanation }])),
    overallScore: score.overall,
    issues: [...technicalIssues, ...onPage.issues, ...content.issues],
  };

  return { url, analysis, page: fetchRes && fetchRes.body ? page : null, fetchError };
}

/** HEAD-check a sample of external links (broken external links, spec §6.1). */
async function checkExternalLinks(
  pages: PageResult[],
  siteTarget: string
): Promise<{ broken: { url: string; onPages: string[] }[]; checked: number; skipped: number }> {
  const targets = new Map<string, string[]>();
  let siteHost = '';
  try {
    siteHost = new URL(siteTarget).host;
  } catch {
    /* ignore */
  }
  for (const p of pages) {
    if (!p.page) continue;
    for (const link of p.page.externalLinks) {
      if (targets.size >= MAX_EXTERNAL_CHECKS && !targets.has(link.href)) continue;
      if (!targets.has(link.href)) targets.set(link.href, []);
      if (targets.get(link.href)!.length < 3) targets.get(link.href)!.push(p.analysis.finalUrl);
    }
  }
  const broken: { url: string; onPages: string[] }[] = [];
  const entries = Array.from(targets.entries()).slice(0, MAX_EXTERNAL_CHECKS);
  await mapWithConcurrency(entries, 3, async ([href, onPages]) => {
    try {
      const res = await secureFetch(href, { method: 'HEAD', timeoutMs: 10_000, maxBytes: 1024 });
      // Some servers reject HEAD (405/501); treat as OK.
      if (res.status >= 400 && res.status !== 405 && res.status !== 501) {
        broken.push({ url: href, onPages });
      }
    } catch {
      // DNS/SSRF-blocked or unreachable — count as broken external link.
      broken.push({ url: href, onPages });
    }
  });
  return { broken, checked: entries.length, skipped: targets.size - entries.length };
}

export interface AuditRunResult {
  status: 'completed' | 'partially_completed' | 'failed';
  error: string | null;
}

export async function runWebsiteAudit(db: Db, auditId: string): Promise<AuditRunResult> {
  const { data: audit, error: auditError } = await db.from('audits').select('*').eq('id', auditId).single();
  if (auditError || !audit) return { status: 'failed', error: 'Audit record not found' };

  const opts = (audit.options ?? {}) as AuditOptions;
  const maxPages = Math.min(opts.maxPages ?? 25, 100);
  const psiLimit = Math.min(opts.psiLimit ?? 3, 10);
  const aiPagesLimit = Math.min(opts.aiPagesLimit ?? 3, 10);
  const userId = audit.user_id;

  await setAudit(db, auditId, { status: 'processing', started_at: new Date().toISOString() });

  try {
    /* ---- 1. Build the URL list ---- */
    let urls: string[] = [];
    let robotsInfo: RobotsInfo | null = null;
    const discoveryNotes: string[] = [];

    if (audit.type === 'single_page') {
      urls = [audit.target];
      try {
        const origin = new URL(audit.target).origin;
        const { txt } = await fetchRobotsTxt(origin);
        if (txt) robotsInfo = { ...parseRobots(txt), fetchedAt: new Date().toISOString(), available: true };
      } catch {
        /* robots optional */
      }
    } else if (audit.type === 'url_list') {
      urls = (opts.urlList ?? []).slice(0, maxPages);
    } else {
      const discovery = await discoverPages(audit.target, {
        maxPages,
        followInternalLinks: opts.followInternalLinks ?? true,
      });
      urls = discovery.urls;
      robotsInfo = discovery.robots;
      discoveryNotes.push(...discovery.discoveryNotes, ...discovery.errors);
    }

    if (urls.length === 0) {
      await setAudit(db, auditId, { status: 'failed', error: 'No pages discovered. Check the target URL/sitemap and robots.txt.' });
      return { status: 'failed', error: 'No pages discovered' };
    }

    await setAudit(db, auditId, { pages_total: urls.length });

    /* ---- 2. Crawl & analyze pages ---- */
    const dataSources: string[] = ['Rules engine (secure crawl + HTML analysis)'];
    const unavailable: string[] = [];
    if (isGlmConfigured()) dataSources.push('GLM AI content analysis (issues labeled "AI")');
    else unavailable.push('AI content analysis — GLM_API_KEY not set');
    if (isPageSpeedConfigured() && opts.includePsi !== false) dataSources.push('Google PageSpeed Insights API');
    else unavailable.push('Core Web Vitals — GOOGLE_PAGESPEED_API_KEY not set');

    const results: PageResult[] = [];
    let failures = 0;

    await mapWithConcurrency(urls, PAGE_CONCURRENCY, async (url, index) => {
      let robotsAllowed: boolean | null = null;
      if (robotsInfo) {
        robotsAllowed = isAllowed(robotsInfo, url, CRAWLER_USER_AGENT);
      } else if (audit.type === 'single_page' || audit.type === 'url_list') {
        robotsAllowed = null; // robots unknown; recorded in the issue output
      }
      const useAi = index < aiPagesLimit;
      const usePsi = index < psiLimit && opts.includePsi !== false && isPageSpeedConfigured();
      try {
        const result = await analyzeOnePage(url, robotsAllowed, userId, db, useAi, usePsi, opts.focusKeyword);
        if (result.fetchError) failures++;
        results.push(result);
      } catch (e) {
        failures++;
        const message = e instanceof Error ? e.message : String(e);
        results.push({
          url,
          analysis: { ...({} as PageAnalysis), overallScore: 0, issues: [FETCH_FAILED_ISSUE(url, message)] } as PageResult['analysis'],
          page: null,
          fetchError: message,
        });
      }
      await setAudit(db, auditId, { pages_audited: results.length });
    });

    const okResults = results.filter((r) => r.fetchError === null);

    /* ---- 3. Site-level checks ---- */
    const siteIssues: SeoIssue[] = [];

    const titleCounts = new Map<string, number>();
    const descCounts = new Map<string, number>();
    for (const { analysis } of okResults) {
      if (analysis.title) titleCounts.set(analysis.title, (titleCounts.get(analysis.title) ?? 0) + 1);
      if (analysis.metaDescription) descCounts.set(analysis.metaDescription, (descCounts.get(analysis.metaDescription) ?? 0) + 1);
    }
    const dupTitles = Array.from(titleCounts.entries()).filter(([, c]) => c > 1);
    const dupDescs = Array.from(descCounts.entries()).filter(([, c]) => c > 1);

    if (dupTitles.length > 0) {
      siteIssues.push({
        category: 'technical',
        code: 'duplicate_titles_site',
        title: `${dupTitles.length} SEO titles used by multiple pages`,
        severity: 'high',
        priority: 'P1',
        description: 'Pages sharing a title compete for the same queries and confuse index selection.',
        evidence: dupTitles.slice(0, 3).map(([t, c]) => `"${t.slice(0, 50)}" ×${c}`).join('; '),
        recommendation: 'Rewrite titles so each page has a unique, specific title.',
        example: null,
        url: audit.target,
        dataSource: 'rules-engine',
      });
    }
    if (dupDescs.length > 0) {
      siteIssues.push({
        category: 'on_page',
        code: 'duplicate_descriptions_site',
        title: `${dupDescs.length} meta descriptions used by multiple pages`,
        severity: 'medium',
        priority: 'P2',
        description: 'Duplicate snippets reduce click-through clarity.',
        evidence: `${dupDescs.length} descriptions reused across pages`,
        recommendation: 'Write a unique description for each page.',
        example: null,
        url: audit.target,
        dataSource: 'rules-engine',
      });
    }

    // Near-duplicate content (only with extracted pages)
    const dupPairs = findNearDuplicates(okResults.filter((r) => r.page).map((r) => ({ url: r.analysis.finalUrl, text: r.page!.text })));
    for (const pair of dupPairs.slice(0, 5)) {
      siteIssues.push({
        category: 'content_quality',
        code: 'near_duplicate_content',
        title: `Near-duplicate content (${Math.round(pair.similarity * 100)}% overlap)`,
        severity: 'high',
        priority: 'P1',
        description: 'These two pages share most of their content; search engines may consolidate or filter one of them.',
        evidence: `${pair.urlA} ↔ ${pair.urlB} (${pair.similarity.toFixed(2)} shingle similarity, rules engine — an indicator, not plagiarism proof)`,
        recommendation: 'Differentiate the pages for distinct intents, consolidate into one strong page, or canonicalize if truly duplicate.',
        example: null,
        url: audit.target,
        dataSource: 'rules-engine',
      });
    }

    // Orphan candidates via link graph
    if (okResults.length > 2) {
      const normalized = new Set(okResults.map((r) => r.analysis.finalUrl.replace(/\/$/, '').toLowerCase()));
      const linked = new Set<string>();
      for (const r of okResults) {
        if (!r.page) continue;
        for (const link of r.page.internalLinks) {
          const norm = link.href.replace(/\/$/, '').toLowerCase();
          if (normalized.has(norm) && norm !== r.analysis.finalUrl.replace(/\/$/, '').toLowerCase()) {
            linked.add(norm);
          }
        }
      }
      const orphans = okResults
        .map((r) => r.analysis.finalUrl.replace(/\/$/, '').toLowerCase())
        .filter((u) => !linked.has(u));
      if (orphans.length > 0 && orphans.length < okResults.length) {
        siteIssues.push({
          category: 'internal_linking',
          code: 'orphan_candidates',
          title: `${orphans.length} orphan-page candidates`,
          severity: 'medium',
          priority: 'P2',
          description: 'These audited pages are not linked from any other audited page; they rely on the sitemap alone for discovery.',
          evidence: orphans.slice(0, 3).join(', '),
          recommendation: 'Link each page from thematically related content with descriptive anchor text.',
          example: null,
          url: audit.target,
          dataSource: 'rules-engine',
        });
      }
    }

    // Broken external links (sampled)
    if (okResults.length > 0) {
      const ext = await checkExternalLinks(okResults, audit.target);
      if (ext.broken.length > 0) {
        siteIssues.push({
          category: 'technical',
          code: 'broken_external_links',
          title: `${ext.broken.length} broken external link(s)`,
          severity: 'low',
          priority: 'P3',
          description: 'Dead external references degrade user experience and site quality signals.',
          evidence: ext.broken.slice(0, 3).map((b) => `${b.url} (linked from ${b.onPages[0]})`).join('; ') + (ext.skipped > 0 ? `; ${ext.skipped} more links not checked (sample limit ${MAX_EXTERNAL_CHECKS})` : ''),
          recommendation: 'Update or remove the broken references.',
          example: null,
          url: audit.target,
          dataSource: 'rules-engine',
        });
      }
    }

    /* ---- 4. Persist pages + issues ---- */
    let persisted = 0;
    for (const { url, analysis, fetchError } of results) {
      const sdRecs = generateStructuredDataRecommendations(
        okResults.find((r) => r.analysis.finalUrl === analysis.finalUrl)?.page ?? extractPage('<html></html>', url),
        analysis.finalUrl
      );
      const { data: pageRow, error: pageErr } = await db
        .from('audit_pages')
        .insert({
          audit_id: auditId,
          url,
          final_url: analysis.finalUrl,
          status_code: analysis.statusCode,
          redirect_chain: analysis.redirectChain as never,
          robots_allowed: analysis.robotsAllowed,
          indexable: analysis.indexable,
          title: analysis.title,
          meta_description: analysis.metaDescription,
          h1: analysis.h1,
          canonical: analysis.canonical,
          word_count: analysis.wordCount,
          scores: { overall: analysis.overallScore, categories: analysis.categoryScores } as never,
          psi: analysis.performance as never,
          data: { analysis, structuredDataRecommendations: sdRecs, fetchError } as never,
        })
        .select('id')
        .single();
      if (pageErr) {
        console.error('audit_page insert failed:', pageErr.message);
        continue;
      }
      persisted++;

      const issueRows = analysis.issues.map((i) => ({
        audit_id: auditId,
        page_id: pageRow.id,
        category: i.category,
        code: i.code,
        severity: i.severity,
        priority: i.priority,
        title: i.title,
        description: i.description,
        evidence: i.evidence,
        recommendation: i.recommendation,
        example: i.example,
        data_source: i.dataSource,
      }));
      if (issueRows.length > 0) {
        const { error: issueErr } = await db.from('seo_issues').insert(issueRows);
        if (issueErr) console.error('seo_issues insert failed:', issueErr.message);
      }
    }

    if (siteIssues.length > 0) {
      const { error } = await db.from('seo_issues').insert(
        siteIssues.map((i) => ({
          audit_id: auditId,
          page_id: null,
          category: i.category,
          code: i.code,
          severity: i.severity,
          priority: i.priority,
          title: i.title,
          description: i.description,
          evidence: i.evidence,
          recommendation: i.recommendation,
          example: i.example,
          data_source: i.dataSource,
        }))
      );
      if (error) console.error('site seo_issues insert failed:', error.message);
    }

    /* ---- 5. Final scoring & summary ---- */
    const pageScores = results.filter((r) => r.fetchError === null).map((r) => r.analysis.overallScore);
    const overall = aggregateSiteScore(pageScores);

    const categoryAgg = new Map<string, { total: number; count: number; measured: boolean }>();
    for (const { analysis } of okResults) {
      for (const [cat, val] of Object.entries(analysis.categoryScores)) {
        const agg = categoryAgg.get(cat) ?? { total: 0, count: 0, measured: false };
        agg.total += val.score;
        agg.count += 1;
        agg.measured = agg.measured || val.measured;
        categoryAgg.set(cat, agg);
      }
    }
    const categoryAvgs: Record<string, { score: number; measured: boolean }> = {};
    for (const [cat, agg] of categoryAgg) {
      categoryAvgs[cat] = { score: Math.round(agg.total / agg.count), measured: agg.measured };
    }

    const allIssues = [...okResults.flatMap((r) => r.analysis.issues), ...siteIssues];
    const countBy = (s: string) => allIssues.filter((i) => i.severity === s).length;
    const codeCounts = new Map<string, { title: string; count: number; severity: string }>();
    for (const i of allIssues) {
      const e = codeCounts.get(i.code);
      if (e) e.count++;
      else codeCounts.set(i.code, { title: i.title, count: 1, severity: i.severity });
    }

    const summary = {
      methodology: SCORING_METHODOLOGY,
      dataSources,
      unavailable,
      discoveryNotes,
      aiPagesAnalyzed: Math.min(aiPagesLimit, okResults.length),
      psiPagesAnalyzed: Math.min(psiLimit, okResults.length),
      pagesFailed: failures,
      pagesPersisted: persisted,
      issueCounts: { critical: countBy('critical'), high: countBy('high'), medium: countBy('medium'), low: countBy('low') },
      topIssues: Array.from(codeCounts.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 8),
      generatedAt: new Date().toISOString(),
    };

    const finalStatus = failures > 0 && persisted > 0 ? 'partially_completed' : failures > 0 ? 'failed' : 'completed';
    await setAudit(db, auditId, {
      status: finalStatus,
      overall_score: overall,
      category_scores: categoryAvgs as never,
      pages_audited: persisted,
      completed_at: new Date().toISOString(),
      summary: summary as never,
      error: failures > 0 ? `${failures} page(s) could not be fetched/analyzed` : null,
    });
    return { status: finalStatus, error: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await setAudit(db, auditId, { status: 'failed', error: message, completed_at: new Date().toISOString() });
    return { status: 'failed', error: message };
  }
}
