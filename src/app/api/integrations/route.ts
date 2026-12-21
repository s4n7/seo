import { z } from 'zod';
import { withAuth, parseBody, jsonOk, jsonError, audit } from '@/lib/api/helpers';
import { integrationStates, securityConfigState } from '@/lib/integrations/status';
import { decryptTokens } from '@/lib/integrations/google-oauth';
import { testGscConnection, listGscSites } from '@/lib/integrations/search-console';
import { getAccessToken, googleOAuthConfig } from '@/lib/integrations/google-oauth';
import { testGa4Connection, listGa4Properties } from '@/lib/integrations/ga4';
import { testAdSenseConnection } from '@/lib/integrations/adsense';
import { testPageSpeedConnection } from '@/lib/integrations/pagespeed';
import { testGoogleAdsConnection } from '@/lib/integrations/google-ads';
import { testKeywordProviderConnection } from '@/lib/integrations/keyword-provider';
import { testSerpConnection } from '@/lib/integrations/serp-provider';
import { glmTestConnection } from '@/lib/ai/glm-client';
import { maskSecret } from '@/lib/security/crypto';

export const dynamic = 'force-dynamic';

const testSchema = z.object({
  provider: z.enum(['glm', 'search_console', 'ga4', 'pagespeed', 'google_ads', 'keyword_provider', 'serp_provider', 'publisher_reporting']),
});

export const GET = withAuth(async ({ supabase, userId }) => {
  const states = integrationStates();
  const security = securityConfigState();

  // Merge DB-stored connection state (OAuth providers) over the env defaults.
  const { data: integrations } = await supabase.from('integrations').select('*').eq('user_id', userId);
  const byProvider = new Map((integrations ?? []).map((i) => [i.provider, i]));

  const merged = states.map((state) => {
    const stored = byProvider.get(state.provider);
    if (stored) {
      const config = (stored.config ?? {}) as { property?: string; properties?: string[]; tokens?: string };
      return {
        ...state,
        status: (stored.status as typeof state.status) ?? state.status,
        lastSyncedAt: stored.last_synced_at,
        lastError: stored.last_error,
        property: config.property ?? null,
        properties: config.properties ?? null,
        hasStoredCredentials: Boolean(config.tokens),
        // never expose tokens; only a masked hint that one exists
        maskedCredential: config.tokens ? maskSecret(config.tokens) : null,
      };
    }
    return { ...state, property: null, properties: null, hasStoredCredentials: false, maskedCredential: null };
  });

  return jsonOk({ integrations: merged, security });
});

export const POST = withAuth(
  async (ctx) => {
    const { data, error } = await parseBody(ctx.request, testSchema);
    if (error) return error;

    let result: { ok: boolean; message: string; properties?: string[] };

    if (data.provider === 'glm') {
      const r = await glmTestConnection();
      result = { ok: r.ok, message: r.message };
    } else if (data.provider === 'search_console') {
      const { data: integration } = await ctx.supabase
        .from('integrations')
        .select('config')
        .eq('user_id', ctx.userId)
        .eq('provider', 'search_console')
        .maybeSingle();
      const config = (integration?.config ?? {}) as { tokens?: string };
      result = await testGscConnection(config.tokens ? decryptTokens(config.tokens)?.refreshToken ?? null : null);
      if (result.ok && config.tokens) {
        // Also refresh the property list for selection.
        try {
          const tokens = decryptTokens(config.tokens!);
          const conf = googleOAuthConfig('GOOGLE_SEARCH_CONSOLE');
          if (tokens && conf) {
            const { accessToken } = await getAccessToken(conf, tokens.refreshToken);
            const sites = await listGscSites(accessToken);
            result.properties = sites.map((s) => s.siteUrl);
          }
        } catch {
          /* property list refresh is best-effort */
        }
      }
    } else if (data.provider === 'ga4') {
      const { data: integration } = await ctx.supabase
        .from('integrations')
        .select('config')
        .eq('user_id', ctx.userId)
        .eq('provider', 'ga4')
        .maybeSingle();
      const config = (integration?.config ?? {}) as { tokens?: string };
      result = await testGa4Connection(config.tokens ? decryptTokens(config.tokens)?.refreshToken ?? null : null);
    } else if (data.provider === 'publisher_reporting') {
      const { data: integration } = await ctx.supabase
        .from('integrations')
        .select('config')
        .eq('user_id', ctx.userId)
        .eq('provider', 'publisher_reporting')
        .maybeSingle();
      const config = (integration?.config ?? {}) as { tokens?: string };
      result = await testAdSenseConnection(config.tokens ? decryptTokens(config.tokens)?.refreshToken ?? null : null);
    } else if (data.provider === 'pagespeed') {
      result = await testPageSpeedConnection();
    } else if (data.provider === 'google_ads') {
      result = await testGoogleAdsConnection();
    } else if (data.provider === 'keyword_provider') {
      result = await testKeywordProviderConnection();
    } else {
      result = await testSerpConnection();
    }

    await audit(ctx, 'integrations.test', 'integration', data.provider, { ok: result.ok });

    // Persist the outcome for stored-state providers.
    if (['search_console', 'ga4', 'publisher_reporting'].includes(data.provider)) {
      const status = result.ok ? 'connected' : 'error';
      await ctx.supabase
        .from('integrations')
        .upsert(
          {
            user_id: ctx.userId,
            provider: data.provider,
            status,
            last_error: result.ok ? null : result.message.slice(0, 500),
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,provider' }
        )
        .then(({ error: upsertError }) => {
          if (upsertError) console.error('integration status update failed:', upsertError.message);
        });
    }

    return jsonOk({ provider: data.provider, ...result });
  },
  { rateLimitAction: 'integrations.test', mutating: true }
);
