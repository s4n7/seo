import type { Database } from '@/types/database';
import type { KeywordWithMetrics } from '@/types/domain';
import type { SupabaseClient } from '@supabase/supabase-js';
import { asJson } from '@/lib/supabase/json';
import type { KeywordResearchResult } from './engine';

/**
 * Persists keyword research results with full provenance (provider,
 * currency, retrieval date, data source) per spec §15.
 */

type Db = SupabaseClient<Database>;

export async function saveKeywordResearch(
  db: Db,
  userId: string,
  projectId: string | null,
  researchId: string,
  result: KeywordResearchResult
): Promise<{ saved: number; skipped: number }> {
  let saved = 0;
  let skipped = 0;
  const rows: Database['public']['Tables']['keywords']['Insert'][] = result.keywords.slice(0, 200).map((k) => ({
    user_id: userId,
    project_id: projectId,
    keyword: k.keyword,
    country: k.country ?? null,
    language: null,
    intent: k.intent,
    category: k.categories.join(',') || null,
    search_volume: k.searchVolume,
    cpc: k.cpc,
    currency: k.currency,
    competition: k.competition,
    difficulty: k.difficulty,
    provider: k.provider,
    retrieved_at: k.retrievedAt,
    data_source: k.source,
    opportunity_score: k.opportunityScore,
    saved: false,
    cluster_topic: null,
  }));

  // Upsert in batches; unique key = (user_id, keyword, country).
  const batchSize = 200;
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);
    const { data, error } = await db
      .from('keywords')
      .upsert(batch, { onConflict: 'user_id,keyword,country', ignoreDuplicates: false })
      .select('id');
    if (error) {
      console.error('keyword upsert failed:', error.message);
      skipped += batch.length;
      continue;
    }
    saved += data?.length ?? batch.length;
  }

  await db
    .from('keyword_research')
    .update({
      status: 'completed',
      keywords_found: saved,
      provider: result.provider,
      summary: asJson({
        dataSources: result.dataSources,
        unavailable: result.unavailable,
        clusters: result.clusters.slice(0, 12),
        methodology: result.methodology,
        notes: result.notes,
      }),
    })
    .eq('id', researchId);

  return { saved, skipped };
}

export interface KeywordRow extends KeywordWithMetrics {
  id: string;
}

export async function listKeywords(db: Db, userId: string, opts: { savedOnly?: boolean; groupId?: string | null; limit?: number } = {}): Promise<KeywordRow[]> {
  let query = db.from('keywords').select('*').eq('user_id', userId).limit(opts.limit ?? 200);
  if (opts.savedOnly) query = query.eq('saved', true);
  if (opts.groupId) query = query.eq('keyword_group_id', opts.groupId);
  const { data, error } = await query.order('opportunity_score', { ascending: false, nullsFirst: false });
  if (error) return [];
  return (data ?? []).map((k) => ({
    id: k.id,
    keyword: k.keyword,
    intent: (k.intent ?? 'unknown') as KeywordWithMetrics['intent'],
    categories: (k.category ?? 'secondary').split(',').filter(Boolean) as KeywordWithMetrics['categories'],
    searchVolume: k.search_volume,
    cpc: k.cpc,
    currency: k.currency,
    competition: k.competition,
    difficulty: k.difficulty,
    provider: k.provider,
    retrievedAt: k.retrieved_at,
    source: (k.data_source ?? 'ai_suggestion') as KeywordWithMetrics['source'],
    opportunityScore: k.opportunity_score,
    relevance: null,
    country: k.country,
  }));
}

export async function saveKeyword(db: Db, userId: string, keywordId: string, saved: boolean): Promise<boolean> {
  const { error } = await db.from('keywords').update({ saved }).eq('id', keywordId).eq('user_id', userId);
  return !error;
}

export async function assignKeywordToGroup(db: Db, userId: string, keywordId: string, groupId: string | null): Promise<boolean> {
  const { error } = await db.from('keywords').update({ keyword_group_id: groupId }).eq('id', keywordId).eq('user_id', userId);
  return !error;
}

export async function createKeywordGroup(db: Db, userId: string, name: string, description?: string): Promise<string | null> {
  const { data, error } = await db.from('keyword_groups').insert({ user_id: userId, name, description: description ?? null }).select('id').single();
  if (error) return null;
  return data?.id ?? null;
}
