import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { integrationStates, securityConfigState } from '@/lib/integrations/status';
import { isGlmConfigured } from '@/lib/ai/glm-client';
import { runWorker } from '@/lib/queue/worker';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const patchSchema = z.object({
  displayName: z.string().max(120).optional().nullable(),
  defaultCountry: z.string().length(2).optional(),
  defaultLanguage: z.string().max(10).optional(),
  timezone: z.string().max(60).optional().nullable(),
});

export const GET = withAuth(async ({ supabase, userId }) => {
  const { data: profile } = await supabase.from('users').select('*').eq('id', userId).maybeSingle();
  const { data: authUser } = await supabase.auth.getUser();

  // Usage stats for transparency.
  const { count: aiCalls } = await supabase.from('ai_cache').select('id', { count: 'exact', head: true }).eq('user_id', userId);
  const { count: jobs } = await supabase.from('background_jobs').select('id', { count: 'exact', head: true }).eq('user_id', userId);
  const { count: auditLogs } = await supabase.from('audit_logs').select('id', { count: 'exact', head: true }).eq('user_id', userId);

  return jsonOk({
    profile: profile ?? null,
    email: authUser.user?.email ?? null,
    usage: { aiCachedCalls: aiCalls ?? 0, jobs: jobs ?? 0, auditLogEntries: auditLogs ?? 0 },
    integrations: integrationStates().map((i) => ({ provider: i.provider, label: i.label, configured: i.configured, status: i.status })),
    security: securityConfigState(),
    glmConfigured: isGlmConfigured(),
  });
});

export const PATCH = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, patchSchema);
    if (error) return error;
    const patch = {
      display_name: data.displayName ?? undefined,
      default_country: data.defaultCountry ?? undefined,
      default_language: data.defaultLanguage ?? undefined,
      timezone: data.timezone ?? undefined,
      updated_at: new Date().toISOString(),
    };
    const { data: updated, error: updateError } = await ctx.supabase
      .from('users')
      .update(patch)
      .eq('id', ctx.userId)
      .select('id, display_name, default_country, default_language, timezone')
      .single();
    if (updateError || !updated) {
      // Profile row may not exist if the trigger missed — create it.
      const { error: insertError } = await ctx.supabase.from('users').insert({ id: ctx.userId, ...patch });
      if (insertError) return jsonError('Could not update settings.', 400);
      return jsonOk({ updated: true });
    }
    await audit(ctx, 'settings.update', 'user', ctx.userId);
    return jsonOk({ profile: updated });
  },
  { rateLimitAction: 'projects.write', mutating: true }
);

/**
 * Queue drain: lets a signed-in user trigger the worker without the cron
 * secret. The worker itself runs with the service role and processes the
 * global pending queue (jobs are user-scoped by data ownership).
 */
export const POST = withAuth(
  async (ctx) => {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.CRON_SECRET) {
      return jsonError('Worker is not runnable on this server (missing SUPABASE_SERVICE_ROLE_KEY or CRON_SECRET).', 503);
    }
    const summary = await runWorker();
    await audit(ctx, 'jobs.drain', null, null, { claimed: summary.claimed, completed: summary.completed });
    return jsonOk({ summary });
  },
  { rateLimitAction: 'integrations.test', mutating: true }
);
