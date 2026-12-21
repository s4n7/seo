import { z } from 'zod';

/**
 * Zod schemas validating every GLM structured response (spec §14).
 * These are the trust boundary: anything the model returns that does
 * not match is rejected and retried / degraded, never passed through.
 */

const score = z.number().min(0).max(100);

export const ContentAnalysisSchema = z.object({
  searchIntent: z.enum(['informational', 'commercial', 'transactional', 'navigational']),
  intentReasoning: z.string().max(600),
  intentSatisfaction: score,
  contentDepth: score,
  topicalCompleteness: score,
  readabilityEstimate: score,
  missingSubtopics: z.array(z.string().max(200)).max(15),
  contentGaps: z.array(z.string().max(300)).max(15),
  freshnessSignals: z.array(z.string().max(200)).max(10),
  originalityIndicators: z.array(z.string().max(300)).max(10),
  factualConsistencyNotes: z.array(z.string().max(300)).max(10),
  userfulness: score,
  structureNotes: z.array(z.string().max(300)).max(10),
  confidence: score,
});
export type ContentAnalysis = z.infer<typeof ContentAnalysisSchema>;

export const SearchIntentSchema = z.object({
  intent: z.enum(['informational', 'commercial', 'transactional', 'navigational', 'unknown']),
  confidence: score,
  reasoning: z.string().max(500),
  commercialSignals: z.array(z.string().max(200)).max(10),
  audienceStage: z.enum(['awareness', 'consideration', 'decision', 'unknown']),
});
export type SearchIntentResult = z.infer<typeof SearchIntentSchema>;

export const KeywordIdeaSchema = z.object({
  keyword: z.string().min(1).max(120),
  intent: z.enum(['informational', 'commercial', 'transactional', 'navigational', 'unknown']),
  categories: z.array(z.enum(['primary', 'secondary', 'long_tail', 'semantic', 'question', 'comparison', 'buyer_intent'])).max(7),
  relevance: score,
  why: z.string().max(300),
});
export const KeywordIdeasSchema = z.object({
  keywords: z.array(KeywordIdeaSchema).min(1).max(60),
  clusters: z.array(z.object({ name: z.string().max(120), keywords: z.array(z.string().max(120)).max(60) })).max(20),
});
export type KeywordIdeas = z.infer<typeof KeywordIdeasSchema>;

export const TitleMetaSchema = z.object({
  seoTitle: z.string().min(3).max(80),
  metaDescription: z.string().min(20).max(320),
  reasoning: z.string().max(600),
  targetKeywords: z.array(z.string().max(120)).max(10),
});
export type TitleMeta = z.infer<typeof TitleMetaSchema>;

export const ArticleStructureSchema = z.object({
  recommendedTitle: z.string().min(3).max(120),
  alternativeTitles: z.array(z.string().max(120)).max(5),
  introductionStructure: z.string().max(1200),
  h1: z.string().max(120),
  sections: z
    .array(
      z.object({
        h2: z.string().max(150),
        h3s: z.array(z.string().max(150)).max(10),
        guidance: z.string().max(1000),
        examplePoints: z.array(z.string().max(300)).max(10),
      })
    )
    .max(30),
  supportingInfo: z.array(z.string().max(300)).max(15),
  sourcesToResearch: z.array(z.string().max(300)).max(15),
  faqs: z.array(z.object({ question: z.string().max(200), answer: z.string().max(1200) })).max(10),
  conclusion: z.string().max(1200),
  cta: z.string().max(600),
  wordCountGuidance: z.string().max(400),
});
export type ArticleStructure = z.infer<typeof ArticleStructureSchema>;

export const ArticleRewriteSchema = z.object({
  improvedContent: z.string().min(1),
  changes: z
    .array(
      z.object({
        label: z.string().max(150),
        rationale: z.string().max(600),
        original: z.string().max(4000),
        suggested: z.string().max(8000),
      })
    )
    .max(30),
  readabilityNote: z.string().max(600),
});
export type ArticleRewrite = z.infer<typeof ArticleRewriteSchema>;

export const OpportunityExplanationSchema = z.object({
  explanation: z.string().min(30).max(2000),
  risks: z.array(z.string().max(300)).max(8),
  expectedEffort: z.enum(['easy', 'medium', 'hard']),
});
export type OpportunityExplanation = z.infer<typeof OpportunityExplanationSchema>;

export const ReportNarrativeSchema = z.object({
  summary: z.string().min(30).max(3000),
  topActions: z.array(z.string().max(400)).max(8),
  limitations: z.array(z.string().max(400)).max(10),
});
export type ReportNarrative = z.infer<typeof ReportNarrativeSchema>;

export const MonetizationAnalysisSchema = z.object({
  commercialRelevance: score,
  monetizationFit: z.string().max(1000),
  advertiserDemandReasoning: z.string().max(800),
  caveats: z.array(z.string().max(300)).max(10),
});
export type MonetizationAnalysis = z.infer<typeof MonetizationAnalysisSchema>;

export const ContentIdeasSchema = z.object({
  ideas: z
    .array(
      z.object({
        title: z.string().min(3).max(150),
        targetKeyword: z.string().max(120),
        format: z.enum(['guide', 'comparison', 'faq', 'tutorial', 'listicle', 'case-study']),
        angle: z.string().max(400),
        suggestedType: z.enum(['pillar', 'supporting']),
      })
    )
    .min(1)
    .max(20),
});
export type ContentIdeas = z.infer<typeof ContentIdeasSchema>;

export const ClusterSchema = z.object({
  clusters: z
    .array(
      z.object({
        name: z.string().max(120),
        pillarTopic: z.string().max(200),
        description: z.string().max(400),
        keywords: z.array(z.string().max(120)).max(100),
      })
    )
    .max(20),
});
export type ClusterResult = z.infer<typeof ClusterSchema>;

export const FaqSchema = z.object({
  faqs: z.array(z.object({ question: z.string().min(5).max(300), answer: z.string().max(1500) })).min(1).max(12),
});
export type FaqResult = z.infer<typeof FaqSchema>;

export const InternalLinkSchema = z.object({
  links: z
    .array(
      z.object({
        from: z.string().max(300),
        to: z.string().max(300),
        anchor: z.string().max(120),
        reason: z.string().max(300),
      })
    )
    .max(20),
});
export type InternalLinkResult = z.infer<typeof InternalLinkSchema>;
