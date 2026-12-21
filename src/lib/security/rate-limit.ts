import { createServerSupabaseClient } from '@/lib/supabase/server';

/**
 * DB-backed rate limiting built on top of audit_logs.
 * Persists across serverless invocations (unlike in-memory buckets).
 *
 * Action-specific limits (requests per window).
 */
const LIMITS: Record<string, { limit: number; windowSeconds: number }> = {
  'audit.start': { limit: 10, windowSeconds: 3600 },
  'keywords.research': { limit: 30, windowSeconds: 3600 },
  'articles.analyze': { limit: 30, windowSeconds: 3600 },
  'articles.optimize': { limit: 20, windowSeconds: 3600 },
  'articles.upload': { limit: 30, windowSeconds: 3600 },
  'opportunities.analyze': { limit: 20, windowSeconds: 3600 },
  'monetization.analyze': { limit: 20, windowSeconds: 3600 },
  'reports.generate': { limit: 40, windowSeconds: 3600 },
  'integrations.test': { limit: 30, windowSeconds: 3600 },
  'planner.generate': { limit: 20, windowSeconds: 3600 },
  'projects.write': { limit: 60, windowSeconds: 3600 },
  'gsc.sync': { limit: 10, windowSeconds: 3600 },
  default: { limit: 120, windowSeconds: 3600 },
};

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
}

export async function checkRateLimit(userId: string, action: string): Promise<RateLimitResult> {
  const conf = LIMITS[action] ?? LIMITS.default;
  const since = new Date(Date.now() - conf.windowSeconds * 1000).toISOString();

  const supabase = await createServerSupabaseClient();
  const { count, error } = await supabase
    .from('audit_logs')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('action', action)
    .gte('created_at', since);

  if (error) {
    // Fail closed only on explicit auth errors; otherwise allow (DB hiccups
    // should not take down the app, and RLS already scopes all data).
    if ('code' in error && (error as { code?: string }).code === '42501') {
      return { allowed: false, limit: conf.limit, remaining: 0, resetSeconds: conf.windowSeconds };
    }
    return { allowed: true, limit: conf.limit, remaining: conf.limit, resetSeconds: conf.windowSeconds };
  }

  const used = count ?? 0;
  const allowed = used < conf.limit;
  return {
    allowed,
    limit: conf.limit,
    remaining: Math.max(0, conf.limit - used - (allowed ? 1 : 0)),
    resetSeconds: conf.windowSeconds,
  };
}

export function rateLimitResponse(result: RateLimitResult): Response {
  return new Response(
    JSON.stringify({
      error: 'Rate limit exceeded',
      limit: result.limit,
      resetSeconds: result.resetSeconds,
    }),
    {
      status: 429,
      headers: { 'content-type': 'application/json', 'retry-after': String(result.resetSeconds) },
    }
  );
}
