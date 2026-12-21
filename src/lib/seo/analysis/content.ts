import type { ExtractedPage } from './extract';
import { analyzeReadability } from './readability';
import type { SeoIssue } from '@/types/domain';
import type { ContentAnalysis } from '@/lib/ai/schemas';

/**
 * Content quality analysis (spec §6.4).
 * Deterministic layer: depth, freshness, readability, structure, duplicate risk.
 * AI layer (optional, GLM): intent satisfaction, gaps, subtopics — clearly labeled.
 */

const ISSUE = (
  url: string,
  code: string,
  title: string,
  severity: SeoIssue['severity'],
  description: string,
  evidence: string,
  recommendation: string,
  example: string | null = null,
  dataSource: SeoIssue['dataSource'] = 'rules-engine'
): SeoIssue => ({
  category: 'content_quality',
  code,
  title,
  severity,
  priority: severity === 'critical' || severity === 'high' ? 'P1' : severity === 'medium' ? 'P2' : 'P3',
  description,
  evidence,
  recommendation,
  example,
  url,
  dataSource,
});

export interface ContentQualityResult {
  issues: SeoIssue[];
  measured: boolean;
  depthLabel: string;
  freshness: string | null;
  aiAnalysisUsed: boolean;
  aiAnalysis: ContentAnalysis | null;
  notes: string[];
}

export function depthLabel(wordCount: number): string {
  if (wordCount === 0) return 'no content extracted';
  if (wordCount < 300) return 'thin';
  if (wordCount < 800) return 'standard';
  if (wordCount < 1600) return 'in-depth';
  return 'comprehensive';
}

export function analyzeContentQuality(
  page: ExtractedPage,
  url: string,
  aiAnalysis: ContentAnalysis | null
): ContentQualityResult {
  const issues: SeoIssue[] = [];
  const notes: string[] = [];
  const readability = analyzeReadability(page.text);

  const depth = depthLabel(page.wordCount);
  if (page.wordCount > 0 && page.wordCount < 300) {
    issues.push(ISSUE(url, 'content_thin', `Thin content: ${page.wordCount} words`, 'medium',
      'Pages with very little content rarely satisfy search intent or earn links.',
      `${page.wordCount} words (label: ${depth})`, 'Cover the topic with useful specifics, examples and answers to likely questions.'));
  }

  /* Freshness signals */
  let freshness: string | null = null;
  if (page.publishedTime) {
    const d = new Date(page.publishedTime);
    if (!Number.isNaN(d.getTime())) {
      const ageMonths = (Date.now() - d.getTime()) / (1000 * 60 * 60 * 24 * 30.4);
      freshness = `published ${d.toISOString().slice(0, 10)} (${Math.round(ageMonths)} months ago)`;
      if (page.modifiedTime) {
        freshness += `, modified ${new Date(page.modifiedTime).toISOString().slice(0, 10)}`;
      }
      if (ageMonths > 24 && !page.modifiedTime) {
        issues.push(ISSUE(url, 'content_stale', 'Content is over 2 years old with no update signal', 'medium',
          'Freshness matters for topics that evolve; an explicit updated date signals maintenance.',
          freshness, 'Review and update the content; expose dateModified in structured data.'));
      }
    }
  } else if (page.wordCount > 500) {
    notes.push('No publish or modified date detected (check visible dates and article:published_time meta).');
  }

  /* Readability as content quality */
  if (readability.fleschScore !== null && readability.fleschScore < 40 && page.wordCount > 400) {
    issues.push(ISSUE(url, 'readability_hard', `Difficult readability (Flesch ${readability.fleschScore.toFixed(0)})`, 'medium',
      'Dense text loses readers; plain language improves engagement for most audiences.',
      readability.label, 'Shorten sentences, prefer common words, break up paragraphs.'));
  }

  /* Paragraph structure */
  if (page.ogTags && page.wordCount > 600) {
    const headingDensity = page.headings.length / (page.wordCount / 300);
    if (headingDensity < 0.5) {
      issues.push(ISSUE(url, 'content_unstructured', 'Long content with sparse heading structure', 'medium',
        'Walls of text hurt scannability; structured content performs better for informational intents.',
        `${page.headings.length} headings over ${page.wordCount} words`, 'Add H2/H3 sections roughly every 300 words.'));
    }
  }

  /* AI analysis enrichment (labeled as AI) */
  if (aiAnalysis) {
    if (aiAnalysis.intentSatisfaction < 55) {
      issues.push(ISSUE(url, 'intent_mismatch', 'Content may not satisfy dominant search intent (AI analysis)', 'high',
        'When content does not match what searchers want, rankings plateau regardless of optimization.',
        `AI intent: ${aiAnalysis.searchIntent}; satisfaction ${aiAnalysis.intentSatisfaction}/100. ${aiAnalysis.intentReasoning}`,
        'Restructure around the dominant intent and its expected answer format.',
        null, 'ai'));
    }
    for (const gap of aiAnalysis.contentGaps.slice(0, 3)) {
      issues.push(ISSUE(url, 'content_gap', `Content gap: ${gap.slice(0, 80)}`, 'medium',
        'Missing important aspects of the topic weakens topical completeness.',
        gap, 'Cover this aspect with genuine, useful detail.', null, 'ai'));
    }
    if (aiAnalysis.topicalCompleteness < 50) {
      issues.push(ISSUE(url, 'topical_incomplete', `Topical completeness low (${aiAnalysis.topicalCompleteness}/100, AI analysis)`, 'medium',
        'Incomplete coverage of the topic space reduces the page ability to become a complete answer.',
        `Missing subtopics: ${aiAnalysis.missingSubtopics.slice(0, 3).join('; ') || 'see analysis'}`,
        'Expand coverage of the missing subtopics that matter to searchers.', null, 'ai'));
    }
  } else {
    notes.push('AI content analysis unavailable (GLM not configured) — intent and gap analysis skipped.');
  }

  return {
    issues,
    measured: page.wordCount > 0,
    depthLabel: depth,
    freshness,
    aiAnalysisUsed: aiAnalysis !== null,
    aiAnalysis,
    notes,
  };
}

/* ------------------------------------------------------------------ */
/* Near-duplicate detection (shingle hashing across pages)            */
/* ------------------------------------------------------------------ */

export interface DuplicatePair {
  urlA: string;
  urlB: string;
  similarity: number;
}

function shingleSet(text: string, size = 8): Set<string> {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const set = new Set<string>();
  for (let i = 0; i + size <= words.length; i++) {
    set.add(words.slice(i, i + size).join(' '));
  }
  return set;
}

/** Jaccard similarity of 8-word shingles; only flags pairs > 70% similar. */
export function findNearDuplicates(pages: { url: string; text: string }[]): DuplicatePair[] {
  const sets = pages.map((p) => ({ url: p.url, set: shingleSet(p.text) }));
  const results: DuplicatePair[] = [];
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const a = sets[i].set;
      const b = sets[j].set;
      if (a.size < 20 || b.size < 20) continue; // too short to judge
      let intersection = 0;
      for (const s of a) if (b.has(s)) intersection++;
      const union = a.size + b.size - intersection;
      const similarity = union === 0 ? 0 : intersection / union;
      if (similarity > 0.7) results.push({ urlA: sets[i].url, urlB: sets[j].url, similarity: Math.round(similarity * 100) / 100 });
    }
  }
  return results.sort((x, y) => y.similarity - x.similarity).slice(0, 10);
}
