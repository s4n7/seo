import type { ExtractedPage } from './extract';
import type { StructuredDataFinding } from '@/types/domain';

/**
 * Structured data detection, validation and recommendation (spec §6.5).
 * JSON-LD only for validation; microdata is detected informationally.
 * Recommendations are honest: FAQPage only when question-shaped headings
 * exist; nothing misleading.
 */

const KNOWN_TYPES = [
  'Article',
  'BlogPosting',
  'Organization',
  'Person',
  'BreadcrumbList',
  'Product',
  'Review',
  'FAQPage',
  'LocalBusiness',
  'WebSite',
] as const;

const REQUIRED_PROPS: Record<string, string[]> = {
  Article: ['headline', 'datePublished', 'author'],
  BlogPosting: ['headline', 'datePublished', 'author'],
  Organization: ['name', 'url'],
  Person: ['name'],
  BreadcrumbList: ['itemListElement'],
  Product: ['name'],
  Review: ['itemReviewed', 'author'],
  FAQPage: ['mainEntity'],
  LocalBusiness: ['name', 'address'],
  WebSite: ['name', 'url'],
};

export interface ParsedSchemaNode {
  type: string | null;
  node: Record<string, unknown>;
}

/** Flattens @graph arrays and nested @type lists into nodes. */
export function flattenJsonLd(jsonLd: unknown[]): ParsedSchemaNode[] {
  const nodes: ParsedSchemaNode[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      if (obj.__invalid !== undefined) return;
      const graph = obj['@graph'];
      if (Array.isArray(graph)) {
        graph.forEach(visit);
        return;
      }
      const t = obj['@type'];
      if (typeof t === 'string') nodes.push({ type: t, node: obj });
      else if (Array.isArray(t)) t.forEach((tt) => nodes.push({ type: typeof tt === 'string' ? tt : null, node: obj }));
      else nodes.push({ type: null, node: obj });
    }
  };
  jsonLd.forEach(visit);
  return nodes;
}

export function validateSchemaNode(type: string, node: Record<string, unknown>): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  const required = REQUIRED_PROPS[type];
  if (!required) return { valid: true, issues };
  for (const prop of required) {
    const value = node[prop];
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) {
      issues.push(`Missing required property "${prop}" for ${type}`);
    }
  }
  return { valid: issues.length === 0, issues };
}

/** Detects all spec-required types + validity. */
export function analyzeStructuredData(page: ExtractedPage): StructuredDataFinding[] {
  const nodes = flattenJsonLd(page.jsonLd);
  const byType = new Map<string, { present: boolean; valid: boolean; issues: string[] }>();

  for (const { type, node } of nodes) {
    if (!type) continue;
    // match exact or subtype (e.g., "Organization#LocalBusiness" or inheritance-style)
    const matched = KNOWN_TYPES.find((k) => type === k || type.includes(k) || k === type.split('#')[0]);
    const key = matched ?? type;
    const validation = validateSchemaNode(key, node);
    const existing = byType.get(key);
    if (!existing || (!existing.valid && validation.valid)) {
      byType.set(key, { present: true, ...validation });
    } else {
      byType.set(key, { present: true, valid: existing.valid && validation.valid, issues: [...existing.issues, ...validation.issues] });
    }
  }

  return KNOWN_TYPES.map((type) => {
    const found = byType.get(type);
    if (found) {
      return {
        type,
        present: true,
        valid: found.valid,
        issues: found.issues.slice(0, 5),
        recommendation: found.valid ? null : `Fix ${type} markup: ${found.issues[0] ?? 'invalid structure'}`,
      };
    }
    return { type, present: false, valid: false, issues: [], recommendation: null };
  });
}

export interface JsonLdRecommendation {
  type: string;
  reason: string;
  jsonLd: Record<string, unknown>;
}

function isQuestionHeading(text: string): boolean {
  return /^(what|why|how|when|where|who|which|can|do|does|is|are|should)\b/i.test(text) || text.trim().endsWith('?');
}

/**
 * Generates honest JSON-LD recommendations from actual page values.
 * Only recommends what the page genuinely supports.
 */
export function generateStructuredDataRecommendations(
  page: ExtractedPage,
  url: string,
  siteName?: string | null
): JsonLdRecommendation[] {
  const recommendations: JsonLdRecommendation[] = [];
  const host = (() => {
    try {
      return new URL(url).origin;
    } catch {
      return '';
    }
  })();

  const looksLikeArticle = page.wordCount > 300 && page.headings.length > 1 && (page.publishedTime !== null || page.h1.length > 0);

  if (looksLikeArticle) {
    const present = page.headings[0]?.text ?? page.title ?? 'Article';
    recommendations.push({
      type: 'Article',
      reason: 'Long-form dated content: Article markup helps search engines understand headline, author and dates.',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: present.slice(0, 110),
        datePublished: page.publishedTime ?? '[publish date]',
        dateModified: page.modifiedTime ?? '[last update date]',
        author: { '@type': 'Person', name: '[author name]' },
        mainEntityOfPage: url,
      },
    });
  }

  if (page.h1.length > 0 && url !== host + '/') {
    recommendations.push({
      type: 'BreadcrumbList',
      reason: 'Breadcrumbs clarify site hierarchy for search results.',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: host },
          { '@type': 'ListItem', position: 2, name: '[section]', item: '[section url]' },
          { '@type': 'ListItem', position: 3, name: page.h1[0].slice(0, 80), item: url },
        ],
      },
    });
  }

  const orgName = siteName || page.title?.split(/[|\-–—:]/)[0]?.trim();
  if (orgName) {
    recommendations.push({
      type: 'WebSite',
      reason: 'WebSite/Organization markup connects the site to its entity.',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: orgName,
        url: host,
        publisher: { '@type': 'Organization', name: orgName, url: host },
      },
    });
  }

  const questionHeadings = page.headings.filter((h) => h.level <= 3 && isQuestionHeading(h.text));
  if (questionHeadings.length >= 2) {
    recommendations.push({
      type: 'FAQPage',
      reason: `The page already answers ${questionHeadings.length} question-shaped headings with substantive content — eligible for FAQ markup.`,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: questionHeadings.slice(0, 6).map((h) => ({
          '@type': 'Question',
          name: h.text.slice(0, 160),
          acceptedAnswer: { '@type': 'Answer', text: '[answer text from this section]' },
        })),
      },
    });
  }

  return recommendations;
}
