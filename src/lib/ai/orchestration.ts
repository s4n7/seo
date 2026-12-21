import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { extractJson, glmChat, GlmNotConfiguredError, isGlmConfigured, type GlmMessage } from './glm-client';
import { PROMPT_VERSION, systemPrompt, wrapUntrusted } from './prompts';
import type { z } from 'zod';

/**
 * AI orchestration (spec §14): agent runner with response caching (per-user,
 * never shared), validation-retry loop and graceful "AI unavailable" results.
 *
 * Agents return `null` (AI unavailable) rather than throwing when GLM is not
 * configured — callers mark features as unavailable and continue with the
 * deterministic engines.
 */

export type AgentName =
  | 'content_analysis'
  | 'search_intent'
  | 'keyword_ideas'
  | 'title_meta'
  | 'article_structure'
  | 'article_rewrite'
  | 'opportunity_explanation'
  | 'report_narrative'
  | 'monetization_analysis'
  | 'content_ideas'
  | 'cluster'
  | 'faq'
  | 'internal_links';

export interface RunAgentOptions {
  /** Cache TTL in seconds. 0 disables caching. */
  cacheTtlSeconds?: number;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  /** Extra human-authored context (trusted, e.g. task parameters). */
  trustedContext?: string;
}

type DbClient = SupabaseClient<Database>;

function hashInput(agent: AgentName, userId: string, input: unknown): string {
  return crypto
    .createHash('sha256')
    .update(`${agent}|${PROMPT_VERSION}|${userId}|${JSON.stringify(input)}`)
    .digest('hex')
    .slice(0, 40);
}

async function readCache(db: DbClient | null, key: string): Promise<unknown | null> {
  if (!db) return null;
  try {
    const { data } = await db
      .from('ai_cache')
      .select('response')
      .eq('input_hash', key)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();
    return (data?.response as unknown) ?? null;
  } catch {
    return null;
  }
}

async function writeCache(db: DbClient | null, key: string, agent: AgentName, userId: string, response: unknown, ttl: number): Promise<void> {
  if (!db || ttl <= 0) return;
  try {
    await db.from('ai_cache').upsert(
      {
        user_id: userId,
        agent,
        prompt_version: PROMPT_VERSION,
        input_hash: key,
        response: response as never,
        expires_at: new Date(Date.now() + ttl * 1000).toISOString(),
      },
      { onConflict: 'user_id,input_hash' }
    );
  } catch {
    /* cache write failures must never break a request */
  }
}

/**
 * Runs an agent: system instructions + trusted context + untrusted content.
 * `untrusted` is always wrapped with injection-safe delimiters.
 */
export async function runAgent<T>(
  agent: AgentName,
  userId: string,
  taskInstructions: string,
  untrustedContent: string | Record<string, string>,
  schema: z.ZodType<T>,
  db: DbClient | null,
  opts: RunAgentOptions = {}
): Promise<T | null> {
  if (!isGlmConfigured()) return null;

  const ttl = opts.cacheTtlSeconds ?? 6 * 3600;
  const cacheKey = hashInput(agent, userId, { taskInstructions, untrustedContent });
  const cached = await readCache(db, cacheKey);
  if (cached !== null) {
    const parsed = schema.safeParse(cached);
    if (parsed.success) return parsed.data;
  }

  const untrusted =
    typeof untrustedContent === 'string'
      ? wrapUntrusted(untrustedContent)
      : Object.entries(untrustedContent)
          .map(([label, value]) => wrapUntrusted(String(value ?? ''), label))
          .join('\n\n');

  const messages: GlmMessage[] = [
    { role: 'system', content: systemPrompt(taskInstructions) },
    {
      role: 'user',
      content: `${opts.trustedContext ? `Task context (trusted):\n${opts.trustedContext}\n\n` : ''}${untrusted}\n\nReturn the JSON now.`,
    },
  ];

  let lastError: Error | null = null;
  // One retry with the validation error appended — the model can self-correct.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await glmChat(messages, {
        jsonMode: true,
        maxTokens: opts.maxTokens ?? 6144,
        temperature: opts.temperature ?? 0.3,
        timeoutMs: opts.timeoutMs,
      });
      const raw = extractJson(res.content);
      const parsed = schema.safeParse(raw);
      if (parsed.success) {
        await writeCache(db, cacheKey, agent, userId, parsed.data, ttl);
        return parsed.data;
      }
      lastError = new Error(`AI response failed schema validation: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      messages.push({ role: 'assistant', content: res.content });
      messages.push({
        role: 'user',
        content: `Your JSON did not match the required schema: ${lastError.message}. Respond again with corrected JSON only.`,
      });
    } catch (e) {
      if (e instanceof GlmNotConfiguredError) return null;
      lastError = e instanceof Error ? e : new Error(String(e));
      if (attempt === 1) break;
    }
  }

  console.error(`agent "${agent}" failed:`, lastError?.message);
  return null;
}
