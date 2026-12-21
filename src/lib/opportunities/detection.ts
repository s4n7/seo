import type { SeoOpportunity } from '@/types/domain';
import { benchmarkForPosition, isLowCtr, ctrDeficit, CTR_BENCHMARK_SOURCE } from './ctr-benchmarks';
import { makeOpportunity, type ScoringInputs } from './scoring';
import { classifyIntent } from '@/lib/keywords/intent';

/**
 * Opportunity detection from real Search Console data (spec §7).
 * Input: synced search_console_metrics rows for a property + date range.
 * Every number in the evidence comes from GSC. Benchmark comparisons are
 * labeled estimates. Competitor claims are never made here.
 */

export interface GscRow {
  query: string | null;
  page: string;
  date: string;
  clicks: number;
  impressions: number;
  ctr: number | null;
  position: number | null;
  device: string | null;
  country: string | null;
}

interface PageAgg {
  page: string;
  clicks: number;
  impressions: number;
  positionSum: number; // impression-weighted
  positionWeight: number;
  queries: Map<string, { clicks: number; impressions: number; positionSum: number; weight: number }>;
  firstHalfImpressions: number;
  secondHalfImpressions: number;
  firstHalfClicks: number;
  secondHalfClicks: number;
}

function weightedPosition(agg: { positionSum: number; positionWeight?: number; weight?: number }): number | null {
  const w = agg.positionWeight ?? agg.weight ?? 0;
  return w > 0 ? agg.positionSum / w : null;
}

function aggregate(rows: GscRow[]): { pages: Map<string, PageAgg>; queries: Map<string, { impressions: number; clicks: number; pages: Map<string, number> }> } {
  const dates = rows.map((r) => r.date).sort();
  const midDate = dates.length > 0 ? dates[Math.floor(dates.length / 2)] : '';

  const pages = new Map<string, PageAgg>();
  const queries = new Map<string, { impressions: number; clicks: number; pages: Map<string, number> }>();

  for (const row of rows) {
    const query = (row.query ?? '').toLowerCase().trim();
    if (!query || query === '(other)' || query === '(not set)') continue;

    let agg = pages.get(row.page);
    if (!agg) {
      agg = {
        page: row.page,
        clicks: 0,
        impressions: 0,
        positionSum: 0,
        positionWeight: 0,
        queries: new Map(),
        firstHalfImpressions: 0,
        secondHalfImpressions: 0,
        firstHalfClicks: 0,
        secondHalfClicks: 0,
      };
      pages.set(row.page, agg);
    }
    agg.clicks += row.clicks;
    agg.impressions += row.impressions;
    if (row.position !== null) {
      agg.positionSum += row.position * row.impressions;
      agg.positionWeight += row.impressions;
    }
    const q = agg.queries.get(query) ?? { clicks: 0, impressions: 0, positionSum: 0, weight: 0 };
    q.clicks += row.clicks;
    q.impressions += row.impressions;
    if (row.position !== null) {
      q.positionSum += row.position * row.impressions;
      q.weight += row.impressions;
    }
    agg.queries.set(query, q);

    if (row.date < midDate) {
      agg.firstHalfImpressions += row.impressions;
      agg.firstHalfClicks += row.clicks;
    } else {
      agg.secondHalfImpressions += row.impressions;
      agg.secondHalfClicks += row.clicks;
    }

    let qa = queries.get(query);
    if (!qa) {
      qa = { impressions: 0, clicks: 0, pages: new Map() };
      queries.set(query, qa);
    }
    qa.impressions += row.impressions;
    qa.clicks += row.clicks;
    qa.pages.set(row.page, (qa.pages.get(row.page) ?? 0) + row.impressions);
  }

  return { pages, queries };
}

function commercialRelevance(queries: string[]): number {
  if (queries.length === 0) return 30;
  const commercial = queries.filter((q) => ['commercial', 'transactional'].includes(classifyIntent(q).intent)).length;
  return Math.round((commercial / queries.length) * 100);
}

function baseEvidence(agg: PageAgg): Record<string, number | string | null> {
  return {
    clicks: agg.clicks,
    impressions: agg.impressions,
    ctr: agg.impressions > 0 ? Math.round((agg.clicks / agg.impressions) * 10000) / 10000 : null,
    avgPosition: weightedPosition(agg) ? Math.round(weightedPosition(agg)! * 10) / 10 : null,
    distinctQueries: agg.queries.size,
  };
}

export interface DetectionResult {
  opportunities: (SeoOpportunity & { scoringInputs: ScoringInputs })[];
  summary: { pages: number; queries: number; rows: number; period: { start: string; end: string } | null };
  notes: string[];
}

export function detectOpportunities(rows: GscRow[]): DetectionResult {
  const { pages, queries } = aggregate(rows);
  const opportunities: (SeoOpportunity & { scoringInputs: ScoringInputs })[] = [];
  const notes: string[] = [];
  const dates = rows.map((r) => r.date);
  const period = dates.length > 0 ? { start: dates[0], end: dates[dates.length - 1] } : null;

  for (const agg of pages.values()) {
    const position = weightedPosition(agg);
    const ctr = agg.impressions > 0 ? agg.clicks / agg.impressions : 0;
    const topQueries = Array.from(agg.queries.entries())
      .sort((a, b) => b[1].impressions - a[1].impressions)
      .slice(0, 6)
      .map(([q]) => q);
    const commercial = commercialRelevance(topQueries);

    /* 1. Pages ranking 5–20 */
    if (position !== null && position >= 5 && position <= 20 && agg.impressions >= 500) {
      opportunities.push(
        makeOpportunity({
          type: 'ranking_positions_5_20',
          url: agg.page,
          queries: topQueries,
          evidence: { ...baseEvidence(agg), insight: `Page averages position ${position.toFixed(1)} — page 1 visibility but below the top results.` },
          recommendedAction: 'Strengthen this page to compete for top-5 positions: deepen content for the listed queries, improve title/H1 alignment, add internal links from strong pages, and ensure it fully satisfies search intent.',
          explanation: `GSC shows ${agg.impressions.toLocaleString()} impressions at an average position of ${position.toFixed(1)} over the selected range. Pages in positions 5–20 already have index trust; targeted improvements typically have the highest ROI here. ${CTR_BENCHMARK_SOURCE.includes('Internal') ? 'Benchmark context: internal estimate curves.' : ''}`,
          difficulty: 'medium',
          confidence: 80,
          potentialBenefit: 'traffic',
          dataSource: 'gsc',
          scoringInputs: { impressions: agg.impressions, clicks: agg.clicks, avgPosition: position, queryCount: agg.queries.size, difficulty: 'medium', commercialRelevance: commercial, confidence: 80 },
        })
      );
    }

    /* 2. Positions 3–10 with improvement potential */
    if (position !== null && position >= 3 && position <= 10 && agg.impressions >= 1000) {
      opportunities.push(
        makeOpportunity({
          type: 'ranking_positions_3_10',
          url: agg.page,
          queries: topQueries,
          evidence: { ...baseEvidence(agg), insight: `Position ${position.toFixed(1)} with ${agg.impressions.toLocaleString()} impressions — near the top, small gains compound.` },
          recommendedAction: 'Aim for position 1-3: sharpen the title for CTR, add missing subtopics top results cover, add FAQ coverage, and strengthen internal anchor text to this page.',
          explanation: `This page already ranks in positions 3–10 with substantial impressions. Moving from mid page-1 to the top can multiply clicks at the same impression level — the highest-leverage stage.`,
          difficulty: 'medium',
          confidence: 75,
          potentialBenefit: 'traffic',
          dataSource: 'gsc',
          scoringInputs: { impressions: agg.impressions, clicks: agg.clicks, avgPosition: position, queryCount: agg.queries.size, difficulty: 'medium', commercialRelevance: commercial, confidence: 75 },
        })
      );
    }

    /* 3. Low CTR */
    if (isLowCtr(ctr, position ?? 99, agg.impressions)) {
      const deficit = ctrDeficit(ctr, position ?? 99);
      opportunities.push(
        makeOpportunity({
          type: 'low_ctr',
          url: agg.page,
          queries: topQueries,
          evidence: { ...baseEvidence(agg), expectedCtr: benchmarkForPosition(position ?? 99).expectedCtr, deficit: Math.round(deficit * 10000) / 10000, benchmark: benchmarkForPosition(position ?? 99).label },
          recommendedAction: 'Rewrite the SEO title and meta description: lead with the query value, add a specific benefit, keep the title ≤ 60 characters and the description 70–155 characters. Test one change at a time.',
          explanation: `CTR is ${(ctr * 100).toFixed(1)}% vs an expected ~${(benchmarkForPosition(position ?? 99).expectedCtr * 100).toFixed(0)}% at average position ${(position ?? 0).toFixed(1)} (internal benchmark estimate). Recovering the deficit on ${agg.impressions.toLocaleString()} impressions ≈ ${Math.round(deficit * agg.impressions).toLocaleString()} additional clicks — an estimate, not a guarantee.`,
          difficulty: 'easy',
          confidence: 70,
          potentialBenefit: 'ctr',
          dataSource: 'gsc',
          scoringInputs: { impressions: agg.impressions, clicks: agg.clicks, avgPosition: position, queryCount: agg.queries.size, difficulty: 'easy', commercialRelevance: commercial, confidence: 70 },
        })
      );
    }

    /* 4. Declining impressions */
    const impTrend = agg.firstHalfImpressions > 100 ? (agg.secondHalfImpressions - agg.firstHalfImpressions) / agg.firstHalfImpressions : null;
    if (impTrend !== null && impTrend < -0.25) {
      opportunities.push(
        makeOpportunity({
          type: 'declining_impressions',
          url: agg.page,
          queries: topQueries,
          evidence: { ...baseEvidence(agg), firstHalfImpressions: agg.firstHalfImpressions, secondHalfImpressions: agg.secondHalfImpressions, trend: `${Math.round(impTrend * 100)}%` },
          recommendedAction: 'Investigate: check for SERP changes on the listed queries, refresh and update the content, verify no technical regressions (indexing, canonical, page speed), and strengthen internal links.',
          explanation: `Impressions fell from ${agg.firstHalfImpressions.toLocaleString()} to ${agg.secondHalfImpressions.toLocaleString()} (${Math.round(impTrend * 100)}%) between the two halves of the period. Declining impressions often precede ranking loss — investigate before it compounds.`,
          difficulty: 'medium',
          confidence: 85,
          potentialBenefit: 'traffic',
          dataSource: 'gsc',
          scoringInputs: { impressions: agg.impressions, clicks: agg.clicks, avgPosition: position, impressionTrend: impTrend, queryCount: agg.queries.size, difficulty: 'medium', commercialRelevance: commercial, confidence: 85 },
        })
      );
    }

    /* 5. Declining clicks */
    const clickTrend = agg.firstHalfClicks > 20 ? (agg.secondHalfClicks - agg.firstHalfClicks) / agg.firstHalfClicks : null;
    if (clickTrend !== null && clickTrend < -0.3) {
      opportunities.push(
        makeOpportunity({
          type: 'declining_clicks',
          url: agg.page,
          queries: topQueries,
          evidence: { ...baseEvidence(agg), firstHalfClicks: agg.firstHalfClicks, secondHalfClicks: agg.secondHalfClicks, trend: `${Math.round(clickTrend * 100)}%` },
          recommendedAction: 'Compare CTR change vs position change: if position holds but clicks fall, refresh title/snippet; if position falls, refresh content depth and internal linking.',
          explanation: `Clicks dropped from ${agg.firstHalfClicks} to ${agg.secondHalfClicks} (${Math.round(clickTrend * 100)}%) while the period progressed — real measured decline in traffic value.`,
          difficulty: 'medium',
          confidence: 85,
          potentialBenefit: 'traffic',
          dataSource: 'gsc',
          scoringInputs: { impressions: agg.impressions, clicks: agg.clicks, avgPosition: position, impressionTrend: impTrend, queryCount: agg.queries.size, difficulty: 'medium', commercialRelevance: commercial, confidence: 85 },
        })
      );
    }

    /* 6. Strong CTR but limited impressions */
    if (position !== null && agg.impressions < 300 && agg.impressions >= 50 && ctr > benchmarkForPosition(position).expectedCtr * 1.2) {
      opportunities.push(
        makeOpportunity({
          type: 'high_ctr_low_impressions',
          url: agg.page,
          queries: topQueries,
          evidence: { ...baseEvidence(agg), insight: `CTR ${(ctr * 100).toFixed(1)}% above benchmark at position ${position.toFixed(1)} — but only ${agg.impressions} impressions.` },
          recommendedAction: 'The page resonates when shown. Expand topical coverage around its queries, add related long-tail sections, and build internal links so search engines associate it with the broader topic.',
          explanation: `When users see this result they click at ${(ctr * 100).toFixed(1)}% (above the internal benchmark for its position), but impressions are limited — the page is not being shown for the full demand. Expanding coverage can widen eligibility.`,
          difficulty: 'hard',
          confidence: 60,
          potentialBenefit: 'topical_authority',
          dataSource: 'gsc',
          scoringInputs: { impressions: agg.impressions, clicks: agg.clicks, avgPosition: position, queryCount: agg.queries.size, difficulty: 'hard', commercialRelevance: commercial, confidence: 60 },
        })
      );
    }

    /* 7. Multi-keyword page */
    const strongQueries = Array.from(agg.queries.values()).filter((q) => q.impressions >= 100 && weightedPosition(q) !== null && (weightedPosition(q) as number) <= 30);
    if (strongQueries.length >= 5 && position !== null && position > 4) {
      opportunities.push(
        makeOpportunity({
          type: 'multi_keyword_page',
          url: agg.page,
          queries: topQueries,
          evidence: { ...baseEvidence(agg), strongQueries: strongQueries.length, insight: `Ranks for ${strongQueries.length} queries with 100+ impressions each.` },
          recommendedAction: 'Treat this as a pillar page: cover the listed queries thoroughly with dedicated H2/H3 sections, add supporting articles targeting the subtopics and link them back with descriptive anchors.',
          explanation: `One article ranking for ${strongQueries.length} related queries with real impressions is a topical authority hub. Strengthening it (and building a supporting cluster around it) compounds across all those queries.`,
          difficulty: 'medium',
          confidence: 70,
          potentialBenefit: 'topical_authority',
          dataSource: 'gsc',
          scoringInputs: { impressions: agg.impressions, clicks: agg.clicks, avgPosition: position, queryCount: strongQueries.length, difficulty: 'medium', commercialRelevance: commercial, confidence: 70 },
        })
      );
    }
  }

  /* 8. Keyword gaps: real demand, weak presence */
  const gapQueries = Array.from(queries.entries())
    .map(([query, q]) => {
      // average position across pages weighted by impressions
      let pSum = 0;
      let w = 0;
      for (const [page, impressions] of q.pages) {
        const pa = pages.get(page)!;
        const pq = pa.queries.get(query);
        if (pq && pq.weight > 0) {
          pSum += (pq.positionSum / pq.weight) * impressions;
          w += impressions;
        }
      }
      return { query, impressions: q.impressions, clicks: q.clicks, pages: q.pages, avgPosition: w > 0 ? pSum / w : null };
    })
    .filter((q) => q.impressions >= 300 && (q.avgPosition === null || q.avgPosition > 12))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 15);

  for (const gap of gapQueries) {
    const topPages = Array.from(gap.pages.keys()).slice(0, 3);
    opportunities.push(
      makeOpportunity({
        type: 'keyword_gap',
        url: topPages[0] ?? '',
        queries: [gap.query],
        evidence: {
          query: gap.query,
          impressions: gap.impressions,
          clicks: gap.clicks,
          avgPosition: gap.avgPosition ? Math.round(gap.avgPosition * 10) / 10 : null,
          insight: `Site shows ${gap.impressions.toLocaleString()} impressions for "${gap.query}" but ranks weakly (avg position ${gap.avgPosition ? gap.avgPosition.toFixed(1) : 'n/a'} > 12).`,
        },
        recommendedAction: gap.avgPosition === null
          ? `Create a dedicated, intent-matched page targeting "${gap.query}".`
          : `Create or strengthen a page for "${gap.query}": the current pages rank beyond position 12. Match the dominant intent and cover the subtopics searchers expect.`,
        explanation: `Search Console shows real demand (${gap.impressions.toLocaleString()} impressions) for this query, but the site's presence is weak — a coverage gap on a topic you already have visibility for. No competitor data is used in this finding.`,
        difficulty: 'hard',
        confidence: 65,
        potentialBenefit: classifyIntent(gap.query).intent === 'informational' ? 'traffic' : 'revenue',
        dataSource: 'gsc',
        scoringInputs: { impressions: gap.impressions, clicks: gap.clicks, avgPosition: gap.avgPosition, queryCount: 1, difficulty: 'hard', commercialRelevance: commercialRelevance([gap.query]), confidence: 65 },
      })
    );
  }

  /* 9. Cannibalization: same query ranking on multiple pages */
  for (const [query, q] of queries.entries()) {
    if (q.impressions < 500) continue;
    const pageList = Array.from(q.pages.entries()).sort((a, b) => b[1] - a[1]);
    if (pageList.length < 2) continue;
    const [pageA, impA] = pageList[0];
    const [pageB, impB] = pageList[1];
    if (impB < q.impressions * 0.15 || impB < 100) continue; // secondary page must be meaningful
    const pa = pages.get(pageA);
    const pb = pages.get(pageB);
    const posA = pa ? (Array.from(pa.queries.entries()).find(([name]) => name === query)?.[1] ?? null) : null;
    const posB = pb ? (Array.from(pb.queries.entries()).find(([name]) => name === query)?.[1] ?? null) : null;
    const posAVal = posA ? weightedPosition(posA) : null;
    const posBVal = posB ? weightedPosition(posB) : null;
    if (posAVal === null || posBVal === null) continue;
    if (Math.abs(posAVal - posBVal) > 15) continue; // same-query intent competition

    opportunities.push(
      makeOpportunity({
        type: 'cannibalization',
        url: pageA,
        queries: [query],
        evidence: {
          query,
          pageA: { url: pageA, impressions: impA, avgPosition: Math.round(posAVal * 10) / 10 },
          pageB: { url: pageB, impressions: impB, avgPosition: Math.round(posBVal * 10) / 10 },
          insight: `Two pages split impressions for "${query}".`,
        },
        recommendedAction: `Decide the canonical winner for "${query}": differentiate the two pages for distinct intents, or consolidate into the stronger page and 301/internal-link the weaker one. Do NOT merge just because they share a keyword — check intent first.`,
        explanation: `Both ${pageA} (avg position ${posAVal.toFixed(1)}) and ${pageB} (avg position ${posBVal.toFixed(1)}) receive meaningful impressions for "${query}". When two URLs alternate for one query, Google may flip between them and neither accumulates full strength. Check whether the two pages genuinely serve different intents before consolidating.`,
        difficulty: 'medium',
        confidence: 75,
        potentialBenefit: 'traffic',
        dataSource: 'gsc',
        scoringInputs: { impressions: q.impressions, clicks: q.clicks, avgPosition: Math.min(posAVal, posBVal), queryCount: 1, difficulty: 'medium', commercialRelevance: commercialRelevance([query]), confidence: 75 },
      })
    );
  }

  /* 10. Content expansion: page with many weak queries (position 8-30) */
  for (const agg of pages.values()) {
    const weakQueries = Array.from(agg.queries.entries())
      .map(([name, q]) => ({ name, ...q, position: weightedPosition(q) }))
      .filter((q) => q.position !== null && q.position >= 8 && q.position <= 30 && q.impressions >= 150);
    if (weakQueries.length >= 4 && agg.impressions >= 1000) {
      const queryNames = weakQueries.slice(0, 6).map((q) => q.name);
      opportunities.push(
        makeOpportunity({
          type: 'content_expansion',
          url: agg.page,
          queries: queryNames,
          evidence: { ...baseEvidence(agg), weakQueries: weakQueries.length, insight: `${weakQueries.length} queries rank 8–30 — on the cusp of page 1.` },
          recommendedAction: 'Expand this page (or create supporting subpages) for the listed queries: dedicated sections answering each query, internal links between them, and updated structured data.',
          explanation: `The page already has impressions for ${weakQueries.length} queries positioned 8–30 — real demand just below page 1. Topical expansion is the white-hat way to move these.`,
          difficulty: 'medium',
          confidence: 70,
          potentialBenefit: 'traffic',
          dataSource: 'gsc',
          scoringInputs: { impressions: agg.impressions, clicks: agg.clicks, avgPosition: weightedPosition(agg), queryCount: weakQueries.length, difficulty: 'medium', commercialRelevance: commercialRelevance(queryNames), confidence: 70 },
        })
      );
    }
  }

  if (rows.length === 0) {
    notes.push('No Search Console data in range — sync data first.');
  }
  notes.push(CTR_BENCHMARK_SOURCE);

  opportunities.sort((a, b) => b.opportunityScore - a.opportunityScore);
  return { opportunities: opportunities.slice(0, 100), summary: { pages: pages.size, queries: queries.size, rows: rows.length, period }, notes };
}
