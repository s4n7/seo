import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import type { ArticleFinalPackage, ArticleMetadata, ArticleSuggestion, ArticleImprovementMode } from '@/types/domain';
import { runAgent } from '@/lib/ai/orchestration';
import { ARTICLE_STRUCTURE_PROMPT, ARTICLE_REWRITE_PROMPT, TITLE_META_PROMPT, FAQ_GENERATION_PROMPT, INTERNAL_LINK_PROMPT } from '@/lib/ai/prompts';
import { ArticleStructureSchema, ArticleRewriteSchema, TitleMetaSchema, FaqSchema, InternalLinkSchema, type ArticleStructure } from '@/lib/ai/schemas';
import { isGlmConfigured } from '@/lib/ai/glm-client';
import { analyzeArticle, type ArticleAnalysisResult } from './analyze';
import { slugify, truncate } from '@/lib/utils';
import { classifyIntent } from '@/lib/keywords/intent';

/**
 * Article optimization pipeline (spec §10.4–10.7).
 * GLM performs structure/rewriting; deterministic code handles assembly,
 * scoring and fallbacks. The original article is never modified — every
 * change is a suggestion the user can accept or reject.
 */

export interface OptimizeInput {
  content: string;
  proposedTitle?: string | null;
  topic?: string | null;
  focusKeyword?: string | null;
  country?: string | null;
  language?: string | null;
  category?: string | null;
  modes: ArticleImprovementMode[];
  /** Optional keyword set from the keyword engine (keyword-to-article workflow). */
  keywords?: { keyword: string; intent?: string; relevance?: number | null }[];
  /** Optional site pages for internal-link suggestions: {url, title}. */
  sitePages?: { url: string; title: string }[];
}

export interface OptimizeOutput {
  aiUsed: boolean;
  analysis: ArticleAnalysisResult;
  reAnalysis: ArticleAnalysisResult | null;
  suggestions: ArticleSuggestion[];
  outline: ArticleStructureResult | null;
  metadata: ArticleMetadata | null;
  finalPackage: ArticleFinalPackage | null;
  notes: string[];
}

type ArticleStructureResult = ArticleStructure;
type Db = SupabaseClient<Database>;

function splitSections(content: string): { heading: string | null; text: string }[] {
  const sections: { heading: string | null; text: string }[] = [];
  const parts = content.split(/\n(?=##\s)/);
  let first = true;
  for (const part of parts) {
    const match = part.match(/^##\s+(.+)$/m);
    if (match && !first) {
      sections.push({ heading: match[1].trim(), text: part.trim() });
    } else if (first) {
      // Intro (before the first H2)
      const h1Removed = part.replace(/^#\s+.+$/m, '').trim();
      if (h1Removed) sections.push({ heading: null, text: h1Removed });
      first = false;
    }
  }
  if (sections.length === 0 && content.trim()) sections.push({ heading: null, text: content.trim() });
  return sections;
}

function introOf(content: string): string {
  const sections = splitSections(content);
  return sections.find((s) => s.heading === null)?.text ?? sections[0]?.text ?? '';
}

/** Deterministic metadata fallback (no AI): honest, template-based. */
function deterministicMetadata(input: OptimizeInput, analysis: ArticleAnalysisResult): ArticleMetadata {
  const baseTitle = input.proposedTitle ?? analysis.facts.headings.find((h) => h.level === 1)?.text ?? input.topic ?? 'Untitled article';
  const focus = input.focusKeyword ?? input.topic ?? baseTitle;
  let seoTitle = baseTitle;
  if (seoTitle.length < 30) seoTitle = `${truncate(baseTitle, 40)} — ${analysis.facts.intent === 'informational' ? 'Complete Guide' : 'What You Need to Know'}`;
  if (seoTitle.length > 60) seoTitle = truncate(seoTitle, 57) + '…';
  const metaDescription = truncate(
    analysis.facts.firstParagraph ?? `${focus}: practical guidance, examples and key takeaways based on the article content.`,
    152
  );
  return {
    seoTitle,
    metaDescription,
    focusKeyphrase: focus,
    secondaryKeywords: (input.keywords ?? []).slice(0, 6).map((k) => k.keyword),
    slug: slugify(baseTitle),
    ogTitle: seoTitle,
    ogDescription: truncate(metaDescription, 110),
  };
}

export async function optimizeArticle(input: OptimizeInput, userId: string, db: Db | null): Promise<OptimizeOutput> {
  const notes: string[] = [];
  const aiUsed = isGlmConfigured();
  const analysis = analyzeArticle({
    content: input.content,
    proposedTitle: input.proposedTitle,
    focusKeyword: input.focusKeyword,
    topic: input.topic,
  });

  const suggestions: ArticleSuggestion[] = [];
  const modes: ArticleImprovementMode[] = input.modes.length > 0 ? input.modes : (['metadata_only'] as ArticleImprovementMode[]);

  /* ---------------- 1. Metadata ---------------- */
  let metadata: ArticleMetadata | null = null;
  // Metadata is always generated: it is cheap, central, and required for the
  // final package regardless of the selected improvement modes.
  if (aiUsed) {
      const titleMeta = await runAgent(
        'title_meta',
        userId,
        TITLE_META_PROMPT,
        { article_content: input.content.slice(0, 8000), current_title: input.proposedTitle ?? '', focus_keyword: input.focusKeyword ?? '', topic: input.topic ?? '' },
        TitleMetaSchema,
        db,
        { trustedContext: `Target country: ${input.country ?? 'any'}; language: ${input.language ?? 'en'}` }
      );
      const base = titleMeta ? {
        seoTitle: titleMeta.seoTitle,
        metaDescription: titleMeta.metaDescription,
        focusKeyphrase: input.focusKeyword ?? input.topic ?? titleMeta.seoTitle,
        secondaryKeywords: (input.keywords ?? titleMeta.targetKeywords.slice(0, 6).map((k) => ({ keyword: k, intent: '', relevance: null }))).slice(0, 6).map((k) => k.keyword),
        slug: slugify(titleMeta.seoTitle),
        ogTitle: titleMeta.seoTitle,
        ogDescription: truncate(titleMeta.metaDescription, 110),
      } : deterministicMetadata(input, analysis);
      metadata = base;
      suggestions.push({
        id: 'metadata',
        mode: 'metadata_only',
        label: 'SEO title & meta description',
        original: `Title: ${input.proposedTitle ?? '(none)'}\nDescription: (none)`,
        suggested: `Title: ${base.seoTitle} (${base.seoTitle.length} chars)\nDescription: ${base.metaDescription} (${base.metaDescription.length} chars)`,
        rationale: titleMeta?.reasoning ?? 'Template-based metadata from article content (AI unavailable).',
        status: 'pending',
      });
    } else {
      metadata = deterministicMetadata(input, analysis);
      suggestions.push({
        id: 'metadata',
        mode: 'metadata_only',
        label: 'SEO title & meta description (deterministic)',
        original: `Title: ${input.proposedTitle ?? '(none)'}\nDescription: (none)`,
        suggested: `Title: ${metadata.seoTitle} (${metadata.seoTitle.length} chars)\nDescription: ${metadata.metaDescription}`,
        rationale: 'Generated from article content with title length rules (AI unavailable — no GLM key).',
        status: 'pending',
      });
      notes.push('Metadata generated deterministically (GLM not configured).');
    }

  /* ---------------- 2. Structure / outline ---------------- */
  let outline: ArticleStructureResult | null = null;
  if (modes.includes('structure') || modes.includes('topical_expansion')) {
    if (aiUsed) {
      outline = await runAgent(
        'article_structure',
        userId,
        ARTICLE_STRUCTURE_PROMPT,
        { article_topic: input.topic ?? metadata?.focusKeyphrase ?? '', focus_keyword: input.focusKeyword ?? '', existing_article: input.content.slice(0, 10000) },
        ArticleStructureSchema,
        db,
        { trustedContext: `Search intent: ${analysis.facts.intent}; country: ${input.country ?? 'any'}; language: ${input.language ?? 'en'}; keywords: ${(input.keywords ?? []).slice(0, 10).map((k) => k.keyword).join(', ')}` }
      );
      if (outline) {
        suggestions.push({
          id: 'outline',
          mode: 'structure',
          label: 'Optimized article outline',
          original: analysis.facts.headings.filter((h) => h.level <= 2).map((h) => `H${h.level}: ${h.text}`).join('\n') || '(no headings)',
          suggested: [`H1: ${outline.h1}`, ...outline.sections.map((s) => `H2: ${s.h2}${s.h3s.length ? `\n  ${s.h3s.map((h) => `H3: ${h}`).join('\n  ')}` : ''}`)].join('\n'),
          rationale: 'Outline generated to match search intent and complete topical coverage (AI suggestion).',
          status: 'pending',
        });
      }
    } else {
      notes.push('Structure/outline generation skipped (GLM not configured).');
    }
  }

  /* ---------------- 3. Rewriting modes ---------------- */
  const rewriteModes: ArticleImprovementMode[] = ['introduction', 'section_rewrite', 'full_rewrite', 'readability', 'topical_expansion'];
  const wantsRewrite = modes.some((m) => rewriteModes.includes(m));
  let improvedContent: string | null = null;

  if (wantsRewrite && aiUsed) {
    const modeInstruction = modes.includes('full_rewrite')
      ? 'Rewrite the full article with all improvements while preserving facts.'
      : modes.includes('introduction')
        ? 'Rewrite ONLY the introduction (before the first H2): hook the reader, state the value, include the focus keyword naturally.'
        : modes.includes('readability')
          ? 'Rewrite for readability: shorter sentences, simpler words, same meaning. Preserve all facts.'
          : modes.includes('topical_expansion')
            ? 'Expand the article with the missing subtopics and supporting sections; keep existing content largely intact.'
            : 'Improve the article per the issues listed.';
    const rewrite = await runAgent(
      'article_rewrite',
      userId,
      `${ARTICLE_REWRITE_PROMPT}\nRequested improvement mode: ${modeInstruction}`,
      {
        article: input.content.slice(0, 24000),
        focus_keyword: input.focusKeyword ?? '',
        topic: input.topic ?? '',
        known_issues: analysis.issues.slice(0, 8).map((i) => `${i.title}: ${i.evidence}`).join('; ') || 'none',
      },
      ArticleRewriteSchema,
      db,
      { cacheTtlSeconds: 0, maxTokens: 8192, temperature: 0.4 } // rewrites are user-specific: no caching
    );
    if (rewrite) {
      improvedContent = rewrite.improvedContent;
      for (const change of rewrite.changes.slice(0, 12)) {
        const mode: ArticleImprovementMode = modes.includes('full_rewrite')
          ? 'full_rewrite'
          : modes.includes('introduction')
            ? 'introduction'
            : modes.includes('readability')
              ? 'readability'
              : 'topical_expansion';
        suggestions.push({
          id: `rewrite-${suggestions.length}`,
          mode,
          label: change.label,
          original: change.original,
          suggested: change.suggested,
          rationale: change.rationale,
          status: 'pending',
        });
      }
    }
  } else if (wantsRewrite) {
    notes.push('Rewriting modes require GLM (not configured) — deterministic analysis only. Metadata and structure guidance still available.');
  }

  /* ---------------- 4. FAQ generation ---------------- */
  let faqs: { question: string; answer: string }[] = [];
  if (modes.includes('faq')) {
    if (aiUsed) {
      const faq = await runAgent('faq', userId, FAQ_GENERATION_PROMPT, { article_content: input.content.slice(0, 12000) }, FaqSchema, db, {});
      if (faq) faqs = faq.faqs;
    }
    if (faqs.length === 0) {
      // Deterministic fallback: question-shaped headings become FAQs.
      faqs = analysis.facts.headings
        .filter((h) => h.level <= 3 && /^(what|why|how|when|where|who|which|can|do|does|is|are|should)\b/i.test(h.text))
        .slice(0, 6)
        .map((h) => ({ question: h.text, answer: '(Answer with the content from this section of the article.)' }));
      if (faqs.length > 0) notes.push('FAQ generated from question-shaped headings (deterministic — GLM unavailable).');
    }
    if (faqs.length > 0) {
      suggestions.push({
        id: 'faq',
        mode: 'faq',
        label: 'FAQ section',
        original: '(no FAQ section)' ,
        suggested: faqs.map((f) => `**${f.question}**\n${f.answer}`).join('\n\n'),
        rationale: 'FAQs target question-shaped queries and genuinely help readers (only when answers are real).',
        status: 'pending',
      });
    }
  }

  /* ---------------- 5. Internal link suggestions ---------------- */
  let internalLinks: { anchor: string; target: string; reason: string }[] = [];
  if (modes.includes('internal_links')) {
    if (aiUsed && (input.sitePages ?? []).length > 0) {
      const links = await runAgent(
        'internal_links',
        userId,
        INTERNAL_LINK_PROMPT,
        { article: input.content.slice(0, 8000), site_pages: (input.sitePages ?? []).slice(0, 40).map((p) => `${p.title} — ${p.url}`).join('\n') },
        InternalLinkSchema,
        db,
        {}
      );
      if (links) internalLinks = links.links.map((l) => ({ anchor: l.anchor, target: l.to, reason: l.reason }));
    }
    if (internalLinks.length === 0) {
      internalLinks = [
        {
          anchor: input.focusKeyword ?? input.topic ?? 'related guide',
          target: '(your pillar page on this topic)',
          reason: 'Link the focus keyphrase to the pillar page that owns this topic cluster.',
        },
      ];
      notes.push('Internal-link suggestions are generic (no site page list provided or GLM unavailable). Provide site pages for specific suggestions.');
    }
    suggestions.push({
      id: 'internal-links',
      mode: 'internal_links',
      label: 'Internal link recommendations',
      original: `(current internal links: ${analysis.facts.internalLinkCount})`,
      suggested: internalLinks.map((l) => `[${l.anchor}] → ${l.target} — ${l.reason}`).join('\n'),
      rationale: 'Internal links connect this article into its topical cluster.',
      status: 'pending',
    });
  }

  /* ---------------- 6. Final package ---------------- */
  let finalPackage: ArticleFinalPackage | null = null;
  let reAnalysis: ArticleAnalysisResult | null = null;
  if (improvedContent || metadata) {
    const optimizedArticle =
      improvedContent ??
      (metadata ? applyMetadataToContent(input.content, metadata, faqs) : input.content);
    reAnalysis = analyzeArticle({
      content: optimizedArticle,
      proposedTitle: metadata?.seoTitle ?? input.proposedTitle,
      focusKeyword: input.focusKeyword ?? metadata?.focusKeyphrase,
      topic: input.topic,
    });

    const altSuggestions = suggestions
      .map((s) => `alt text: ${truncate(s.suggested, 60)}`)
      .slice(0, 3);

    finalPackage = {
      optimizedArticle,
      metadata: metadata ?? deterministicMetadata(input, analysis),
      h1: outline?.h1 ?? analysis.facts.headings.find((h) => h.level === 1)?.text ?? metadata?.seoTitle ?? '',
      h2h3: (outline
        ? [{ level: 2, text: outline.h1 }, ...outline.sections.flatMap((s) => [{ level: 2, text: s.h2 }, ...s.h3s.map((h) => ({ level: 3, text: h }))])]
        : analysis.facts.headings.filter((h) => h.level >= 2).map((h) => ({ level: h.level, text: h.text }))).slice(0, 30),
      faqs,
      imageAltSuggestions: altSuggestions.length > 0 ? altSuggestions : [`alt text: ${input.topic ?? 'article topic'} illustration`],
      internalLinkSuggestions: internalLinks,
      externalSourceSuggestions: (outline?.sourcesToResearch ?? []).slice(0, 6).map((s) => ({ title: s, url: '(research required)', reason: 'Authoritative source recommended by the structure outline (verify before citing).' })),
      seoScore: reAnalysis.score,
      remainingIssues: reAnalysis.issues.map((i) => `${i.title} — ${i.recommendation}`),
    };
  }

  return {
    aiUsed,
    analysis,
    reAnalysis,
    suggestions,
    outline,
    metadata,
    finalPackage,
    notes,
  };
}

function applyMetadataToContent(content: string, metadata: ArticleMetadata, faqs: { question: string; answer: string }[]): string {
  // Attach H1 when missing; append FAQ block when generated.
  let out = content;
  if (!/^#\s+/m.test(out) && metadata.seoTitle) {
    out = `# ${metadata.seoTitle}\n\n${out}`;
  }
  if (faqs.length > 0 && !/##\s*FAQ/i.test(out)) {
    out += `\n\n## Frequently Asked Questions\n\n${faqs.map((f) => `**${f.question}**\n\n${f.answer}`).join('\n\n')}`;
  }
  return out;
}
