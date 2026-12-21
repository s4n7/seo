import { analyzeReadability } from '@/lib/seo/analysis/readability';
import { classifyIntent } from '@/lib/keywords/intent';
import { countKeywordOccurrences } from './keyword-utils';
import type { ArticleImprovementMode } from '@/types/domain';

/**
 * Article analysis (spec §10.2/§10.3): deterministic scoring across
 * 7 weighted categories. AI analysis (GLM) can enrich intent/quality but
 * never replaces these rules. Keyword repetition is NOT rewarded.
 */

export const ARTICLE_SCORING_METHODOLOGY = `Article SEO score 0–100 = Search Intent 20% + Keyword Optimization 20% + Content Quality 20% + Heading Structure 15% + Readability 10% + Metadata 10% + Internal Linking 5%. Rules-based analysis of the article text (keyword placement, heading hierarchy, readability, FAQ/conclusion/CTA presence, link presence). Keyword density is capped: repetition beyond natural usage REDUCES the score. AI analysis, when configured, refines intent/quality scores and is labeled.`;

export interface ArticleAnalysisInput {
  content: string; // markdown or plain text
  proposedTitle?: string | null;
  focusKeyword?: string | null;
  topic?: string | null;
}

export interface ArticleIssue {
  code: string;
  title: string;
  description: string;
  evidence: string;
  recommendation: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
}

export interface ArticleAnalysisResult {
  score: number;
  categories: { category: string; weight: number; score: number; explanation: string }[];
  issues: ArticleIssue[];
  facts: {
    wordCount: number;
    headings: { level: number; text: string }[];
    h1Count: number;
    paragraphs: number;
    avgParagraphWords: number | null;
    firstParagraph: string | null;
    faqSection: boolean;
    conclusionSection: boolean;
    ctaSignals: string[];
    internalLinkCount: number;
    externalLinkCount: number;
    imageCount: number;
    keyword: {
      focus: string | null;
      occurrences: number;
      density: number | null;
      inTitle: boolean;
      inH1: boolean;
      inFirstParagraph: boolean;
      inIntroduction: boolean;
      inConclusion: boolean;
      stuffing: boolean;
    } | null;
    intent: ReturnType<typeof classifyIntent>['intent'];
    readability: ReturnType<typeof analyzeReadability>;
  };
  methodology: string;
}

const CTA_PATTERNS = [
  /\b(subscribe|sign\s?up|get\s+started|try\s+(?:free|now)|download|contact\s+us|book\s+a\s+(?:call|demo)|start\s+your|learn\s+more)\b/gi,
];

function parseStructure(content: string): { headings: { level: number; text: string }[]; paragraphs: string[] } {
  const lines = content.split(/\n/);
  const headings: { level: number; text: string }[] = [];
  const paragraphs: string[] = [];
  let buffer: string[] = [];

  const flush = (): void => {
    const text = buffer.join(' ').trim();
    if (text) paragraphs.push(text);
    buffer = [];
  };

  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      flush();
      headings.push({ level: headingMatch[1].length, text: headingMatch[2].trim() });
    } else if (line.trim() === '' || /^[-*]\s+/.test(line.trim()) || /^\d+\.\s+/.test(line.trim())) {
      if (/^[-*]\s+/.test(line.trim()) || /^\d+\.\s+/.test(line.trim())) {
        buffer.push(line.trim().replace(/^[-*]\d*\.?\s*/, ''));
      } else {
        flush();
      }
    } else {
      buffer.push(line.trim());
    }
  }
  flush();
  return { headings, paragraphs };
}

export function analyzeArticle(input: ArticleAnalysisInput): ArticleAnalysisResult {
  const content = input.content ?? '';
  const { headings, paragraphs } = parseStructure(content);
  const issues: ArticleIssue[] = [];
  const wordCount = content ? content.split(/\s+/).filter((w) => /[a-zA-Z0-9]/.test(w)).length : 0;
  const lower = content.toLowerCase();

  const title = input.proposedTitle ?? headings.find((h) => h.level === 1)?.text ?? null;
  const h1s = headings.filter((h) => h.level === 1);
  const firstParagraph = paragraphs.find((p) => p.split(/\s+/).length > 25) ?? paragraphs[0] ?? null;
  const lastParagraphs = paragraphs.slice(-3).join(' ').toLowerCase();

  const faqSection =
    headings.some((h) => /faq|frequently\s+asked/i.test(h.text)) ||
    paragraphs.filter((p) => p.trim().endsWith('?') || /^(what|how|why|when|where|who|can|does|is)\b/i.test(p.trim())).length >= 3;
  const conclusionSection = headings.some((h) => /conclusion|summary|final\s+thoughts|key\s+takeaway/i.test(h.text));
  const ctaSignals: string[] = [];
  for (const pattern of CTA_PATTERNS) {
    const matches = content.match(pattern);
    if (matches) ctaSignals.push(...matches.slice(0, 3).map((m) => m.trim()));
  }

  const internalLinks = content.match(/\[[^\]]+\]\(([^)]+)\)/g) ?? [];
  const externalLinkCount = (content.match(/https?:\/\/[^\s)]+/g) ?? []).length;
  const internalLinkCount = Math.max(0, internalLinks.length - externalLinkCount);
  const imageCount = (content.match(/!\[[^\]]*\]\([^)]*\)|<img\s/gi) ?? []).length;

  /* Keyword placement */
  const focus = input.focusKeyword?.toLowerCase().trim() || null;
  const kw = (() => {
    if (!focus) return null;
    const occurrences = countKeywordOccurrences(lower, focus);
    const density = wordCount > 0 ? Math.round((occurrences / wordCount) * 10000) / 100 : 0;
    const inTitle = title ? title.toLowerCase().includes(focus) : false;
    const inH1 = h1s.some((h) => h.text.toLowerCase().includes(focus));
    const inFirstParagraph = firstParagraph ? firstParagraph.toLowerCase().includes(focus) : false;
    const introParagraphs = paragraphs.slice(0, 3).join(' ').toLowerCase();
    const inIntroduction = introParagraphs.includes(focus);
    const inConclusion = lastParagraphs.includes(focus);
    const stuffing = density > 2.2 && occurrences > 6;
    return { focus, occurrences, density, inTitle, inH1, inFirstParagraph, inIntroduction, inConclusion, stuffing };
  })();

  /* Intent (deterministic from topic/title) */
  const intent = classifyIntent(input.topic ?? title ?? paragraphs[0]?.slice(0, 120) ?? 'unknown').intent;

  /* ---- Category scores ---- */

  // 1. Search intent (deterministic baseline; AI refines when configured)
  let intentScore = 55;
  if (intent === 'unknown') intentScore = 45;
  if (faqSection && (intent === 'informational' || intent === 'unknown')) intentScore += 10;
  if (ctaSignals.length > 0 && (intent === 'commercial' || intent === 'transactional')) intentScore += 15;
  if (headings.length >= 4) intentScore += 10;
  intentScore = Math.min(100, intentScore);

  // 2. Keyword optimization
  let keywordScore = 50;
  if (kw) {
    keywordScore = 40;
    if (kw.inTitle) keywordScore += 15;
    if (kw.inH1) keywordScore += 10;
    if (kw.inIntroduction) keywordScore += 10;
    if (kw.density >= 0.3 && kw.density <= 1.8) keywordScore += 15;
    if (kw.occurrences === 0) keywordScore = 20;
    if (kw.stuffing) {
      keywordScore = 25; // stuffing is penalized, not rewarded
      issues.push({
        code: 'keyword_stuffing',
        title: `Keyword stuffing detected (${kw.density.toFixed(1)}% density)`,
        description: 'Repeating the focus keyword far beyond natural usage violates Google spam policies and degrades readability.',
        evidence: `${kw.occurrences} occurrences of "${kw.focus}" in ${wordCount} words`,
        recommendation: 'Reduce to natural usage (0.5–1.5%); replace repetitions with synonyms, entities and natural phrasing.',
        severity: 'critical',
      });
    }
    if (!kw.inTitle) {
      issues.push({
        code: 'keyword_missing_title',
        title: 'Focus keyword missing from SEO title',
        description: 'Title keyword placement is the strongest relevance signal for the target query.',
        evidence: title ? `Title: "${title}"` : 'No title provided',
        recommendation: 'Include the focus keyword naturally in the title, near the front.',
        severity: 'high',
      });
    }
  } else {
    keywordScore = 45;
  }
  keywordScore = Math.min(100, keywordScore);

  // 3. Content quality
  let qualityScore = 50;
  if (wordCount >= 1200) qualityScore += 20;
  else if (wordCount >= 700) qualityScore += 12;
  else if (wordCount >= 400) qualityScore += 5;
  else if (wordCount > 0) {
    qualityScore -= 15;
    issues.push({
      code: 'article_short',
      title: `Article is very short (${wordCount} words)`,
      description: 'Very short articles rarely satisfy informational search intent; length is context, not a target.',
      evidence: `${wordCount} words`,
      recommendation: 'Expand with useful specifics: examples, steps, data, FAQs. Do not pad.',
      severity: 'medium',
    });
  }
  if (conclusionSection) qualityScore += 8;
  if (faqSection) qualityScore += 8;
  if (ctaSignals.length > 0) qualityScore += 4;
  if (paragraphs.length >= 6) qualityScore += 5;
  qualityScore = Math.min(100, qualityScore);

  // 4. Heading structure
  let structureScore = 60;
  const h2Count = headings.filter((h) => h.level === 2).length;
  if (h1s.length === 0) {
    structureScore -= 20;
    issues.push({
      code: 'h1_missing',
      title: 'No H1 in article',
      description: 'The H1 states the article topic; markdown # heading maps to H1.',
      evidence: 'No level-1 heading found',
      recommendation: 'Add exactly one H1 stating the article topic.',
      severity: 'high',
    });
  } else if (h1s.length > 1) {
    structureScore -= 10;
    issues.push({
      code: 'h1_multiple',
      title: `Multiple H1 headings (${h1s.length})`,
      description: 'Multiple H1s split topical emphasis.',
      evidence: h1s.slice(0, 3).map((h) => `"${h.text.slice(0, 50)}"`).join('; '),
      recommendation: 'Keep one H1; demote the others to H2.',
      severity: 'medium',
    });
  }
  if (h2Count >= 3) structureScore += 20;
  else if (h2Count >= 1) structureScore += 8;
  else if (wordCount > 500) {
    structureScore -= 15;
    issues.push({
      code: 'h2_missing',
      title: 'No H2 sections',
      description: 'Articles without section headings are hard to scan and perform worse for informational intents.',
      evidence: `${h2Count} H2 headings in ${wordCount} words`,
      recommendation: 'Break the content into 4-8 H2 sections covering the main subtopics.',
      severity: 'medium',
    });
  }
  const levels = headings.map((h) => h.level);
  const skips = levels.slice(1).filter((l, i) => l - levels[i] > 1).length;
  if (skips > 0) structureScore -= Math.min(15, skips * 5);
  structureScore = Math.max(0, Math.min(100, structureScore));

  // 5. Readability
  const readability = analyzeReadability(content.replace(/[#*`>\-]+/g, ' '));
  const readabilityScore = readability.fleschScore === null ? 50 : readability.fleschScore >= 60 ? 100 : readability.fleschScore >= 50 ? 85 : readability.fleschScore >= 40 ? 65 : 45;
  if (readability.avgSentenceLength !== null && readability.avgSentenceLength > 25) {
    issues.push({
      code: 'sentences_long',
      title: `Long average sentence length (${readability.avgSentenceLength} words)`,
      description: 'Sentences over ~25 words reduce comprehension.',
      evidence: `Flesch ${readability.fleschScore ?? 'n/a'} (${readability.label})`,
      recommendation: 'Split long sentences; aim for 15-20 words average.',
      severity: 'low',
    });
  }

  // 6. Metadata (title present + length; description handled at optimize step)
  let metadataScore = 50;
  if (title) {
    metadataScore += 15;
    if (title.length >= 30 && title.length <= 60) metadataScore += 20;
    else if (title.length < 30) {
      metadataScore -= 5;
      issues.push({
        code: 'title_short',
        title: `SEO title is short (${title.length} chars)`,
        description: 'Titles under 30 characters undersell the article in results.',
        evidence: `"${title}"`,
        recommendation: 'Expand toward 30–60 characters with the keyword plus a value proposition.',
        severity: 'low',
      });
    } else if (title.length > 60) {
      metadataScore -= 5;
      issues.push({
        code: 'title_long',
        title: `SEO title may be truncated (${title.length} chars)`,
        description: 'Google typically truncates titles beyond ~60 characters.',
        evidence: `"${title}"`,
        recommendation: 'Move the keyword to the front and cut to ≤60 characters.',
        severity: 'low',
      });
    }
  } else {
    issues.push({
      code: 'title_missing',
      title: 'No SEO title',
      description: 'The SEO title is required for search result display.',
      evidence: 'No proposed title and no H1',
      recommendation: 'Provide or generate a 30-60 character title.',
      severity: 'high',
    });
  }
  metadataScore = Math.max(0, Math.min(100, metadataScore));

  // 7. Internal linking
  let linkingScore = 50;
  if (internalLinkCount >= 3) linkingScore = 90;
  else if (internalLinkCount === 2) linkingScore = 75;
  else if (internalLinkCount === 1) linkingScore = 60;
  else {
    linkingScore = 30;
    issues.push({
      code: 'internal_links_none',
      title: 'No internal links in the article',
      description: 'Internal links connect the article to your topical cluster and spread authority.',
      evidence: '0 internal links',
      recommendation: 'Add 3-10 links to genuinely related pages with descriptive anchors.',
      severity: 'medium',
    });
  }

  if (!externalLinkCount && wordCount > 500) {
    issues.push({
      code: 'external_sources_none',
      title: 'No external references',
      description: 'Citing authoritative sources supports factual claims (E-E-A-T).',
      evidence: '0 external links',
      recommendation: 'Reference primary sources for key claims.',
      severity: 'low',
    });
  }
  if (!faqSection && wordCount > 600) {
    issues.push({
      code: 'faq_missing',
      title: 'No FAQ section',
      description: 'FAQs capture question-shaped long-tail queries and can earn FAQ rich results when genuinely useful.',
      evidence: 'No FAQ headings or question paragraphs found',
      recommendation: 'Add 4-8 real searcher questions with concise answers.',
      severity: 'low',
    });
  }
  if (!conclusionSection && wordCount > 600) {
    issues.push({
      code: 'conclusion_missing',
      title: 'No conclusion section',
      description: 'A conclusion synthesizes the article for the reader.',
      evidence: 'No conclusion/summary heading',
      recommendation: 'Add a short conclusion with key takeaways.',
      severity: 'low',
    });
  }
  if (imageCount === 0 && wordCount > 800) {
    issues.push({
      code: 'images_missing',
      title: 'No images',
      description: 'Visual aids improve engagement and comprehension for long content.',
      evidence: '0 images',
      recommendation: 'Add 1-3 relevant images (with descriptive alt text and filenames).',
      severity: 'low',
    });
  }

  const categories = [
    { category: 'search_intent', weight: 0.2, score: intentScore, explanation: `Dominant intent classified as ${intent}. FAQ presence: ${faqSection}; CTA signals: ${ctaSignals.length}.` },
    { category: 'keyword_optimization', weight: 0.2, score: keywordScore, explanation: kw ? `Focus "${kw.focus}": ${kw.occurrences} occurrences (${kw.density.toFixed(1)}%), inTitle=${kw.inTitle}, inH1=${kw.inH1}, stuffing=${kw.stuffing}. Density is capped — repetition is penalized.` : 'No focus keyword provided.' },
    { category: 'content_quality', weight: 0.2, score: qualityScore, explanation: `${wordCount} words, ${paragraphs.length} paragraphs; conclusion=${conclusionSection}, FAQ=${faqSection}, CTA=${ctaSignals.length > 0}.` },
    { category: 'heading_structure', weight: 0.15, score: structureScore, explanation: `${h1s.length} H1, ${h2Count} H2, ${headings.length} headings total, ${skips} hierarchy skips.` },
    { category: 'readability', weight: 0.1, score: readabilityScore, explanation: `Flesch ${readability.fleschScore ?? 'n/a'} (${readability.label}); avg sentence ${readability.avgSentenceLength ?? 'n/a'} words.` },
    { category: 'metadata', weight: 0.1, score: metadataScore, explanation: `Title ${title ? `"${title.slice(0, 50)}" (${title.length} chars)` : 'missing'}.` },
    { category: 'internal_linking', weight: 0.05, score: linkingScore, explanation: `${internalLinkCount} internal links, ${externalLinkCount} external references, ${imageCount} images.` },
  ];

  const score = Math.round(categories.reduce((acc, c) => acc + c.score * c.weight, 0));

  return {
    score,
    categories,
    issues,
    facts: {
      wordCount,
      headings,
      h1Count: h1s.length,
      paragraphs: paragraphs.length,
      avgParagraphWords: paragraphs.length > 0 ? Math.round(wordCount / paragraphs.length) : null,
      firstParagraph,
      faqSection,
      conclusionSection,
      ctaSignals,
      internalLinkCount,
      externalLinkCount,
      imageCount,
      keyword: kw,
      intent,
      readability,
    },
    methodology: ARTICLE_SCORING_METHODOLOGY,
  };
}
