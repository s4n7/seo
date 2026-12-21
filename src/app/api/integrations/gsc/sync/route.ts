import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, jsonDbError, audit } from '@/lib/api/helpers';
import { enqueueJob } from '@/lib/queue/enqueue';
import { asJson } from '@/lib/supabase/json';
import { decryptTokens } from '@/lib/integrations/google-oauth';

export const dynamic = 'force-dynamic';

/**
 * GSC sync: enqueues a gsc_sync background job for the selected property
 * and date range. Optionally updates the selected property first.
 */
const syncSchema = z.object({
  property: z.string().min(3).max(400).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  projectId: z.string().uuid().optional().nullable(),
});

export const POST = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, syncSchema);
    if (error) return error;

    const { data: integration } = await ctx.supabase
      .from('integrations')
      .select('id, config, status')
      .eq('user_id', ctx.userId)
      .eq('provider', 'search_console')
      .maybeSingle();

    const config = (integration?.config ?? {}) as { tokens?: string; property?: string; properties?: string[] };
    if (!config.tokens) {
      return jsonError('Search Console is not connected. Authorize it from the Integrations page first.', 409);
    }
    const tokens = decryptTokens(config.tokens);
    if (!tokens) {
      return jsonError('Stored Search Console credentials could not be decrypted. Re-connect the integration.', 409);
    }

    const property = data.property ?? config.property;
    if (!property) {
      return jsonError('No property selected. Choose a property first.', 422);
    }

    // Update the stored property if the user switched.
    if (data.property && data.property !== config.property) {
      await ctx.supabase
        .from('integrations')
        .update({ config: asJson({ ...config, property: data.property }), updated_at: new Date().toISOString() })
        .eq('id', integration!.id);
    }

    if (data.startDate > data.endDate) return jsonError('startDate must be before endDate', 422);
    const days = Math.round((new Date(data.endDate).getTime() - new Date(data.startDate).getTime()) / 86400000) + 1;
    if (days > 500) return jsonError('Date range too long (max ~16 months per sync)', 422);

    const enqueued = await enqueueJob(
      ctx.supabase,
      {
        userId: ctx.userId,
        projectId: data.projectId ?? null,
        type: 'gsc_sync',
        payload: { siteUrl: property, startDate: data.startDate, endDate: data.endDate },
      },
      { maxAttempts: 2 }
    );
    if (!enqueued.jobId) return jsonDbError(enqueued.dbError, 'Could not queue the sync job.', 500);

    await audit(ctx, 'gsc.sync', 'integration', integration?.id ?? null, { property, days });
    return jsonOk({ jobId: enqueued.jobId, property, days, status: 'pending' }, 202);
  },
  { rateLimitAction: 'gsc.sync', mutating: true }
);

const propertySchema = z.object({ property: z.string().min(3).max(400) });

export const PATCH = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, propertySchema);
    if (error) return error;
    const { data: integration } = await ctx.supabase
      .from('integrations')
      .select('id, config')
      .eq('user_id', ctx.userId)
      .eq('provider', 'search_console')
      .maybeSingle();
    if (!integration) return jsonError('Search Console is not connected', 409);
    const config = (integration.config ?? {}) as Record<string, unknown>;
    const { error: updateError } = await ctx.supabase
      .from('integrations')
      .update({ config: asJson({ ...config, property: data.property }), updated_at: new Date().toISOString() })
      .eq('id', integration.id);
    if (updateError) return jsonError(updateError.message, 400);
    return jsonOk({ updated: true });
  },
  { mutating: true }
);
