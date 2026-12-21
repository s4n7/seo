import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { runAgent } from '@/lib/ai/orchestration';
import { CONTENT_IDEAS_PROMPT } from '@/lib/ai/prompts';
import { ContentIdeasSchema } from '@/lib/ai/schemas';
import { isGlmConfigured } from '@/lib/ai/glm-client';
import { clusterKeywords } from '@/lib/keywords/clustering';
import { classifyIntent } from '@/lib/keywords/intent';

/**
 * Content planner engine (spec §11): idea generation, cluster generation,
 * and the cannibalization guard run BEFORE assigning a keyword to an article.
 */

export const CONTENT_STATUSES = [
  'idea',
  'researching',
  'outline_ready',
  'drafting',
  'seo_review',
  'ready_to_publish',
  'published',
  'needs_update',
] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const STATUS_TRANSITIONS: Record<ContentStatus, ContentStatus[]> = {
  idea: ['researching', 'outline_ready'],
  researching: ['outline_ready', 'idea'],
  outline_ready: ['drafting', 'researching'],
  drafting: ['seo_review', 'outline_ready'],
  seo_review: ['ready_to_publish', 'drafting'],
  ready_to_publish: ['published', 'seo_review'],
  published: ['needs_update'],
  needs_update: ['researching', 'drafting', 'published'],
};

export function canTransition(from: ContentStatus, to: ContentStatus): boolean {
  return STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

export interface GeneratedIdea {
  title: string;
  targetKeyword: string;
  format: string;
  angle: string;
  suggestedType: 'pillar' | 'supporting';
}

export async function generateContentIdeas(
  clusterName: string,
  keywords: string[],
  userId: string,
  db: SupabaseClient<Database> | null
): Promise<{ ideas: GeneratedIdea[]; aiUsed: boolean }> {
  if (isGlmConfigured() && keywords.length > 0) {
    const result = await runAgent(
      'content_ideas',
      userId,
      CONTENT_IDEAS_PROMPT,
      { cluster_topic: clusterName, keywords: keywords.slice(0, 40).join('\n') },
      ContentIdeasSchema,
      db,
      { cacheTtlSeconds: 0 }
    );
    if (result && result.ideas.length > 0) {
      return { ideas: result.ideas, aiUsed: true };
    }
  }

  // Deterministic fallback: one idea per keyword.
  const ideas: GeneratedIdea[] = keywords.slice(0, 15).map((keyword) => {
    const { intent } = classifyIntent(keyword);
    const format = intent === 'commercial' ? 'comparison' : intent === 'transactional' ? 'listicle' : 'guide';
    return {
      title: keyword.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\sVs\s/, ' vs '),
      targetKeyword: keyword,
      format,
      angle: `Cover "${keyword}" as part of the ${clusterName} cluster (${intent} intent).`,
      suggestedType: 'supporting',
    };
  });
  return { ideas, aiUsed: false };
}

export async function generateClusters(
  keywords: string[],
  userId: string,
  db: SupabaseClient<Database> | null
): Promise<{ name: string; pillarTopic: string; description: string; keywords: string[] }[]> {
  // Deterministic clustering is always computed; GLM refines when available.
  const deterministic = clusterKeywords(keywords);
  if (isGlmConfigured()) {
    const { ClusterSchema } = await import('@/lib/ai/schemas');
    const { CLUSTER_PROMPT } = await import('@/lib/ai/prompts');
    const aiResult = await runAgent('cluster', userId, CLUSTER_PROMPT, { keywords: keywords.join('\n') }, ClusterSchema, db, { cacheTtlSeconds: 3600 });
    if (aiResult) {
      return aiResult.clusters.map((c) => ({ name: c.name, pillarTopic: c.pillarTopic, description: c.description, keywords: c.keywords }));
    }
  }
  return deterministic.map((c) => ({
    name: c.name,
    pillarTopic: c.keywords[0] ?? c.name,
    description: `Cluster of ${c.keywords.length} related keywords sharing topical terms.`,
    keywords: c.keywords,
  }));
}

/* ------------------------------------------------------------------ */
/* Cannibalization guard (spec §11)                                    */
/* ------------------------------------------------------------------ */

export interface CannibalizationWarning {
  keyword: string;
  risk: 'high' | 'medium' | 'low';
  conflicts: { calendarTitle: string; status: string; targetKeyword: string; id: string }[];
  reason: string;
}

/**
 * Checks whether assigning `keyword` to a new/updated calendar item would
 * compete with existing assignments (same or near-identical target keyword,
 * or overlapping token sets across items).
 */
export function checkCannibalization(
  keyword: string,
  existing: { id: string; title: string; status: string; target_keyword: string | null; assigned_url: string | null }[]
): CannibalizationWarning | null {
  const kwTokens = new Set(keyword.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2));
  if (kwTokens.size === 0) return null;

  const conflicts: { calendarTitle: string; status: string; targetKeyword: string; id: string }[] = [];
  let exactMatch = false;

  for (const item of existing) {
    if (!item.target_keyword) continue;
    const other = item.target_keyword.toLowerCase().trim();
    if (other === keyword.toLowerCase().trim()) {
      exactMatch = true;
      conflicts.push({ id: item.id, calendarTitle: item.title, status: item.status, targetKeyword: item.target_keyword });
      continue;
    }
    const otherTokens = new Set(other.split(/[^a-z0-9]+/).filter((t) => t.length > 2));
    let overlap = 0;
    for (const t of kwTokens) if (otherTokens.has(t)) overlap++;
    const similarity = overlap / Math.min(kwTokens.size, otherTokens.size || 1);
    if (similarity >= 0.75) {
      conflicts.push({ id: item.id, calendarTitle: item.title, status: item.status, targetKeyword: item.target_keyword });
    }
  }

  if (conflicts.length === 0) return null;

  return {
    keyword,
    risk: exactMatch ? 'high' : conflicts.some((c) => exactMatch) ? 'high' : 'medium',
    conflicts,
    reason: exactMatch
      ? `The exact keyword "${keyword}" is already assigned to another planned/published article. Targeting the same keyword with two articles risks cannibalization: the pages will compete for the same queries and Google may alternate between them. Differentiate the intent, consolidate, or choose a distinct keyword.`
      : `Near-duplicate target keywords detected (≥75% token overlap). Verify the articles serve genuinely different search intents before publishing both.`,
  };
}
