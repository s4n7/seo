import { z } from 'zod';
import { withAuth, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { fetchPublisherReport } from '@/lib/integrations/adsense';
import { summarizePublisherReport } from '@/lib/monetization/definitions';
import { decryptTokens } from '@/lib/integrations/google-oauth';
import { asJson } from '@/lib/supabase/json';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const revenueSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  projectId: z.string().uuid().optional().nullable(),
});

/**
 * Syncs ACTUAL publisher revenue from the authorized AdSense account.
 * When AdSense is not connected, returns the honest "unavailable" state —
 * never fabricated income (spec §9.4).
 */
export const POST = withAuth(
  async (ctx) => {
    const parsed = revenueSchema.safeParse(await ctx.request.json().catch(() => ({})));
    if (!parsed.success) return jsonError('Invalid date range', 422);
    const { startDate, endDate, projectId } = parsed.data;

    const { data: integration } = await ctx.supabase
      .from('integrations')
      .select('config')
      .eq('user_id', ctx.userId)
      .eq('provider', 'publisher_reporting')
      .maybeSingle();
    const config = (integration?.config ?? {}) as { tokens?: string };
    if (!config.tokens) {
      return jsonOk({
        connected: false,
        available: false,
        message: 'AdSense is not connected. Connect it from the Integrations page to store actual publisher revenue. Until then, monetization opportunity indicators are shown instead of estimated income.',
      });
    }
    const tokens = decryptTokens(config.tokens);
    if (!tokens) {
      return jsonOk({ connected: false, available: false, message: 'Stored AdSense credentials could not be decrypted — re-connect the integration.' });
    }

    try {
      const { rows, currency, retrievedAt } = await fetchPublisherReport(tokens.refreshToken, startDate, endDate);
      const summary = summarizePublisherReport(rows, currency, startDate, endDate);

      // Persist actual metrics with full provenance.
      type MetricRow = { metric_type: string; value: number | null; ad_unit: string | null; country: string | null; device: string | null };
      const metricRows: MetricRow[] = rows.slice(0, 500).flatMap((r): MetricRow[] => {
        const out: MetricRow[] = [];
        if (r.earnings !== null) out.push({ metric_type: 'revenue', value: r.earnings, ad_unit: r.adUnitName, country: r.country, device: r.platform });
        if (r.pageViewRpm !== null) out.push({ metric_type: 'rpm', value: r.pageViewRpm, ad_unit: r.adUnitName, country: r.country, device: r.platform });
        if (r.adImpressions !== null) out.push({ metric_type: 'ad_impressions', value: r.adImpressions, ad_unit: r.adUnitName, country: r.country, device: r.platform });
        if (r.adClicks !== null) out.push({ metric_type: 'ad_clicks', value: r.adClicks, ad_unit: r.adUnitName, country: r.country, device: r.platform });
        if (r.pageViews !== null) out.push({ metric_type: 'page_views', value: r.pageViews, ad_unit: r.adUnitName, country: r.country, device: r.platform });
        return out;
      });
      if (metricRows.length > 0) {
        await ctx.supabase.from('monetization_metrics').insert(
          metricRows.map((m) => ({
            user_id: ctx.userId,
            project_id: projectId ?? null,
            metric_type: m.metric_type,
            value: m.value,
            currency,
            country: m.country,
            device: m.device,
            ad_unit: m.ad_unit,
            source: 'Google AdSense Management API (authorized reporting)',
            period_start: startDate,
            period_end: endDate,
            retrieved_at: retrievedAt,
            is_actual: true,
          })) as never
        );
        // Replace prior syncs of the same period to stay idempotent.
        await ctx.supabase
          .from('monetization_metrics')
          .delete()
          .eq('user_id', ctx.userId)
          .eq('is_actual', true)
          .eq('period_start', startDate)
          .eq('period_end', endDate)
          .lt('created_at', retrievedAt);
      }

      await ctx.supabase
        .from('integrations')
        .upsert(
          {
            user_id: ctx.userId,
            provider: 'publisher_reporting',
            status: 'connected',
            last_synced_at: new Date().toISOString(),
            last_error: null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,provider' }
        );

      await audit(ctx, 'monetization.revenue.sync', null, null, { rows: rows.length, period: `${startDate}..${endDate}` });
      return jsonOk({ connected: true, available: true, summary, currency, retrievedAt });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await ctx.supabase
        .from('integrations')
        .upsert(
          {
            user_id: ctx.userId,
            provider: 'publisher_reporting',
            status: 'error',
            last_error: message.slice(0, 500),
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,provider' }
        );
      return jsonError(`AdSense report failed: ${message.slice(0, 200)}`, 502);
    }
  },
  { rateLimitAction: 'monetization.analyze', mutating: true }
);

export const GET = withAuth(async ({ supabase, userId }) => {
  const { data } = await supabase
    .from('monetization_metrics')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100);
  const actual = (data ?? []).filter((m) => m.is_actual);
  return jsonOk({
    available: actual.length > 0,
    metrics: actual.slice(0, 50),
    note: actual.length === 0 ? 'No actual publisher revenue stored. Connect AdSense and sync a period.' : 'Actual revenue from authorized reporting.',
    config: asJson({ hasData: actual.length > 0 }),
  });
});
