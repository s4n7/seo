import type { ExtractedPage } from './extract';
import { analyzeReadability } from './readability';
import type { SeoIssue } from '@/types/domain';

/**
 * On-page SEO checks (spec §6.3). Deterministic rules engine.
 * Every issue carries: existing value, problem, importance, suggestion,
 * example replacement, priority.
 */

const ISSUE = (
  url: string,
  code: string,
  title: string,
  severity: SeoIssue['severity'],
  description: string,
  evidence: string,
  recommendation: string,
  example: string | null
): SeoIssue => ({
  category: 'on_page',
  code,
  title,
  severity,
  priority: severity === 'critical' || severity === 'high' ? 'P1' : severity === 'medium' ? 'P2' : 'P3',
  description,
  evidence,
  recommendation,
  example,
  url,
  dataSource: 'rules-engine',
});

export interface OnPageAnalysisInput {
  page: ExtractedPage;
  url: string;
  focusKeyword?: string | null;
  /** Duplicate titles/descriptions across the site (site audits only). */
  duplicateTitles?: Set<string>;
  duplicateDescriptions?: Set<string>;
}

export interface OnPageResult {
  issues: SeoIssue[];
  readability: ReturnType<typeof analyzeReadability>;
  keyword: {
    focus: string | null;
    density: number | null;
    inTitle: boolean;
    inDescription: boolean;
    inH1: boolean;
    inFirstParagraph: boolean;
    inUrl: boolean;
    stuffing: boolean;
  };
}

function normalizeKeyword(kw: string): string {
  return kw.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function analyzeOnPage(input: OnPageAnalysisInput): OnPageResult {
  const { page, url } = input;
  const issues: SeoIssue[] = [];
  const readability = analyzeReadability(page.text);

  /* Title */
  if (!page.title) {
    issues.push(
      ISSUE(url, 'title_missing', 'Missing SEO title', 'critical',
        'The <title> tag is the strongest on-page relevance signal and the primary text shown in search results.',
        'No <title> element found', 'Add a unique 30–60 character title that leads with the primary keyword.',
        page.h1[0] ? `${page.h1[0].slice(0, 50)} | [Site Name]` : 'Primary Keyword — Clear Promise | [Site Name]')
    );
  } else {
    if (page.titleLength < 30) {
      issues.push(ISSUE(url, 'title_too_short', 'SEO title is too short', 'medium',
        'Titles under ~30 characters waste search-result real estate and undersell the page.',
        `"${page.title}" (${page.titleLength} chars)`, 'Expand toward 30–60 characters with the keyword plus a value proposition.',
        `${page.title} — Complete Guide (2026)`));
    } else if (page.titleLength > 60) {
      issues.push(ISSUE(url, 'title_too_long', 'SEO title may be truncated', 'medium',
        'Google typically truncates titles beyond ~60 characters; important words can be cut off.',
        `"${page.title}" (${page.titleLength} chars)`, 'Move the primary keyword to the front and cut to ≤60 characters.',
        page.title.slice(0, 57) + '…'));
    }
    if (input.duplicateTitles?.has(page.title)) {
      issues.push(ISSUE(url, 'title_duplicate', 'Duplicate SEO title', 'high',
        'Duplicate titles across pages confuse search engines about which page to rank and reduce CTR.',
        `"${page.title}" is used by multiple pages`, 'Rewrite the title so it uniquely describes this page.',
        `${page.title} — [Unique differentiator]`));
    }
  }

  /* Meta description */
  if (!page.metaDescription) {
    issues.push(ISSUE(url, 'meta_description_missing', 'Missing meta description', 'high',
      'Without a meta description, search engines generate snippets from page text, reducing click-through control.',
      'No meta description tag', 'Write a 70–155 character description with the keyword and a clear benefit.',
      `Learn ${page.h1[0] ?? 'about this topic'} with practical examples, step-by-step guidance and expert tips.`));
  } else if (page.metaDescriptionLength < 70) {
    issues.push(ISSUE(url, 'meta_description_too_short', 'Meta description is too short', 'low',
      'Very short descriptions underuse the snippet space.',
      `"${page.metaDescription}" (${page.metaDescriptionLength} chars)`, 'Expand to 70–155 characters.',
      page.metaDescription + ' Includes examples and common pitfalls.'));
  } else if (page.metaDescriptionLength > 160) {
    issues.push(ISSUE(url, 'meta_description_too_long', 'Meta description may be truncated', 'low',
      'Descriptions beyond ~155-160 characters are usually cut off in results.',
      `"${page.metaDescription}" (${page.metaDescriptionLength} chars)`, 'Trim to ≤155 characters, keeping the CTA at the end.',
      page.metaDescription.slice(0, 152) + '…'));
  } else if (input.duplicateDescriptions?.has(page.metaDescription)) {
    issues.push(ISSUE(url, 'meta_description_duplicate', 'Duplicate meta description', 'medium',
      'Duplicate snippets make pages look identical in results.',
      `"${page.metaDescription.slice(0, 60)}…" is used by multiple pages`, 'Write a unique description for this page.',
      null));
  }

  /* H1 */
  if (page.h1.length === 0) {
    issues.push(ISSUE(url, 'h1_missing', 'Missing H1 heading', 'high',
      'The H1 states the page topic for users and search engines; its absence weakens topical clarity.',
      'No H1 found', 'Add exactly one H1 that states the page topic, ideally containing the primary keyword.',
      page.title ? page.title.split(/[|\-–—]/)[0].trim() : 'What is [Topic]? Complete Explanation'));
  } else if (page.h1.length > 1) {
    issues.push(ISSUE(url, 'h1_multiple', `Multiple H1 headings (${page.h1.length})`, 'medium',
      'Multiple H1s split topical emphasis and break the heading outline.',
      page.h1.slice(0, 3).map((h) => `"${h.slice(0, 50)}"`).join(', '), 'Keep one H1; demote the others to H2.',
      `<h1>${page.h1[0].slice(0, 60)}</h1> (change the rest to <h2>)`));
  }

  /* Heading hierarchy */
  const levels = page.headings.map((h) => h.level);
  let skip = 0;
  for (let i = 1; i < levels.length; i++) {
    if (levels[i] - levels[i - 1] > 1) skip++;
  }
  if (skip > 0) {
    issues.push(ISSUE(url, 'heading_hierarchy_skip', `Heading hierarchy skips levels (${skip} places)`, 'low',
      'Skipping levels (e.g., H2 → H4) breaks the logical outline that assistive technology and crawlers use.',
      `Sequence: ${levels.slice(0, 12).join(' → ')}${levels.length > 12 ? ' …' : ''}`,
      'Use sequential heading levels without skipping.', null));
  }
  const h2Count = page.headings.filter((h) => h.level === 2).length;
  if (page.wordCount > 800 && h2Count < 2) {
    issues.push(ISSUE(url, 'structure_thin', 'Long content with few H2 sections', 'medium',
      'Long pages without section headings are hard to scan for users and search engines.',
      `${page.wordCount} words, ${h2Count} H2 sections`, 'Break the content into logical H2/H3 sections.',
      'Add 4-8 descriptive H2s covering the main subtopics.'));
  }

  /* Keyword usage */
  const focus = input.focusKeyword ? normalizeKeyword(input.focusKeyword) : null;
  const lowerText = page.text.toLowerCase();
  const lowerTitle = (page.title ?? '').toLowerCase();
  const lowerDesc = (page.metaDescription ?? '').toLowerCase();
  const lowerH1 = page.h1.join(' ').toLowerCase();
  const lowerFirstP = (page.firstParagraph ?? '').toLowerCase();
  const lowerUrl = url.toLowerCase();

  let density: number | null = null;
  let stuffing = false;
  let inTitle = false, inDescription = false, inH1 = false, inFirstParagraph = false, inUrl = false;

  if (focus) {
    const occurrences = countOccurrences(lowerText, focus);
    const words = page.wordCount || 1;
    density = Math.round((occurrences / words) * 10000) / 100; // percent
    stuffing = density > 2.5 && occurrences > 5;
    inTitle = lowerTitle.includes(focus);
    inDescription = lowerDesc.includes(focus);
    inH1 = lowerH1.includes(focus);
    inFirstParagraph = lowerFirstP.includes(focus);
    inUrl = normalizeForUrl(lowerUrl).includes(normalizeForUrl(focus));

    if (!inTitle) {
      issues.push(ISSUE(url, 'keyword_not_in_title', 'Focus keyword not in SEO title', 'high',
        'The title is the strongest placement for the primary keyword.',
        `Title: "${page.title ?? ''}" — keyword "${focus}" absent`, 'Include the focus keyword naturally in the title, ideally near the front.',
        `${focus.charAt(0).toUpperCase() + focus.slice(1)}: ${page.title?.slice(0, 40) ?? 'Complete Guide'}`));
    }
    if (!inH1 && page.h1.length > 0) {
      issues.push(ISSUE(url, 'keyword_not_in_h1', 'Focus keyword not in H1', 'medium',
        'The H1 should confirm the page topic matches the target query.',
        `H1: "${page.h1[0]}"`, 'Align the H1 with the focus keyword or a close variant.', null));
    }
    if (!inFirstParagraph) {
      issues.push(ISSUE(url, 'keyword_not_in_intro', 'Focus keyword not in first paragraph', 'low',
        'Early keyword placement helps establish topical relevance for users and crawlers.',
        'First ~40 words do not contain the keyword', 'Mention the topic naturally in the opening paragraph.',
        null));
    }
    if (stuffing) {
      issues.push(ISSUE(url, 'keyword_stuffing', 'Possible keyword stuffing', 'critical',
        'Repeating the keyword far beyond natural usage violates Google spam policies and harms readability.',
        `Density ${density.toFixed(1)}% (${occurrences} occurrences in ${words} words)`,
        'Reduce to natural usage (typically 0.5–1.5%); replace repetitions with synonyms and entities.',
        'Use variants like related terms and natural phrasing instead of repeating the exact keyword.'));
    }
  }

  /* Images */
  if (page.images.length > 0) {
    const missingAlt = page.images.filter((img) => img.alt === null || img.alt.trim() === '').length;
    if (missingAlt > 0) {
      issues.push(ISSUE(url, 'image_alt_missing', `${missingAlt} of ${page.images.length} images missing alt text`, 'medium',
        'Alt text is required for accessibility (WCAG) and appears in image search; missing alt is a quality signal gap.',
        `${missingAlt} images without alt attribute`, 'Describe each image concisely; decorative images may use alt="".',
        `alt="${page.h1[0] ? page.h1[0].slice(0, 40) : 'descriptive image alt'}"`));
    }
    const generic = page.images.filter((img) => /^(img|image|photo|picture|untitled|dsc[_-]?\d+)[.\-_]?\d*\.(jpg|png|webp|gif)$/i.test(img.filename)).length;
    if (generic > 0) {
      issues.push(ISSUE(url, 'image_filename_generic', `${generic} images have generic filenames`, 'low',
        'Descriptive filenames give image search and page context additional relevance signals.',
        `${generic} files like "IMG_1234.jpg"`, 'Rename to descriptive, hyphenated filenames.',
        'blue-widget-installation-guide.webp'));
    }
  }

  /* Links */
  if (page.internalLinks.length === 0) {
    issues.push(ISSUE(url, 'internal_links_missing', 'No internal links found in content', 'high',
      'Internal links distribute authority and help search engines discover related pages; zero internal links isolates this page.',
      '0 internal links', 'Link to 3-10 genuinely related pages with descriptive anchors.',
      `<a href="/related-guide">Related: ${page.h1[0]?.slice(0, 30) ?? 'topic'} guide</a>`));
  } else {
    const genericAnchors = page.internalLinks.filter((l) => /^(click here|read more|learn more|here|this|link)$/i.test(l.anchor)).length;
    if (genericAnchors > 0) {
      issues.push(ISSUE(url, 'anchor_text_generic', `${genericAnchors} generic internal anchors`, 'low',
        'Descriptive anchor text tells users and search engines what the target page is about.',
        'Anchors like "click here", "read more"', 'Use anchor text describing the destination.',
      'See: how to install a blue widget'));
    }
  }
  if (page.externalLinks.length === 0 && page.wordCount > 500) {
    issues.push(ISSUE(url, 'external_links_missing', 'No external references', 'low',
      'Citing authoritative external sources supports factual claims (E-E-A-T signals).',
      '0 external links', 'Reference primary sources for key claims.',
      `<a href="https://example-authority.org/report" rel="noopener">Source: 2026 industry report</a>`));
  }

  /* Readability */
  if (readability.avgSentenceLength !== null && readability.avgSentenceLength > 25) {
    issues.push(ISSUE(url, 'readability_long_sentences', `Long average sentence length (${readability.avgSentenceLength} words)`, 'medium',
      'Sentences over ~25 words reduce comprehension, especially for mobile readers.',
      `Average sentence: ${readability.avgSentenceLength} words; Flesch ${readability.fleschScore ?? 'n/a'} (${readability.label})`,
      'Split long sentences; aim for an average of 15-20 words.', null));
  }

  /* Content length (contextual information, never a hard rule) */
  if (page.wordCount > 0 && page.wordCount < 300) {
    issues.push(ISSUE(url, 'content_very_short', `Thin content (${page.wordCount} words)`, 'medium',
      'Content under ~300 words rarely satisfies informational search intent. Length is context, not a target — some intents need little text.',
      `${page.wordCount} words of main content`, 'Expand to fully answer the query; avoid padding.',
      null));
  }

  return { issues, readability, keyword: { focus, density, inTitle, inDescription, inH1, inFirstParagraph, inUrl, stuffing } };
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let idx = haystack.indexOf(needle);
  while (idx !== -1) {
    count++;
    idx = haystack.indexOf(needle, idx + needle.length);
  }
  return count;
}

function normalizeForUrl(s: string): string {
  return s.replace(/[-_+]/g, ' ').replace(/\s+/g, ' ').trim();
}
