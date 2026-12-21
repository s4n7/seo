import { isGlmConfigured, isLocalAiMode, glmBaseUrl, glmModel } from '@/lib/ai/glm-client';
import { isGscConfigured } from './search-console';
import { isGa4Configured } from './ga4';
import { isPageSpeedConfigured } from './pagespeed';
import { isGoogleAdsConfigured } from './google-ads';
import { isKeywordProviderConfigured, keywordProviderName } from './keyword-provider';
import { isSerpProviderConfigured, serpProviderName } from './serp-provider';
import { isAdSenseConfigured } from './adsense';
import { encryptionAvailable } from '@/lib/security/crypto';
import type { IntegrationState, ProviderId } from '@/types/domain';

/**
 * Integration status registry (spec §18): each provider reports its
 * configuration state, required env vars and a connection hint.
 * `configured` = env present; `status` = 'not_configured' until the user
 * connects/tests. Never simulates a provider being connected.
 */

export function integrationStates(): IntegrationState[] {
  return [
    {
      provider: 'glm',
      label: isLocalAiMode() ? 'AI engine (local, keyless)' : 'GLM (AI engine)',
      configured: isGlmConfigured(),
      status: isGlmConfigured() ? 'connected' : 'not_configured',
      lastSyncedAt: null,
      lastError: null,
      requiresEnv: ['GLM_API_KEY or GLM_BASE_URL', 'GLM_MODEL'],
      docsHint: isLocalAiMode()
        ? `Standalone mode: using local OpenAI-compatible endpoint ${glmBaseUrl()} with model "${glmModel()}" — no cloud key involved.`
        : 'Optional. Cloud: GLM_API_KEY from your provider (server-only env var, never exposed to the browser). Standalone & free: point GLM_BASE_URL at a local server (Ollama/LM Studio/vLLM). Without AI the app still runs in deterministic mode.',
    },
    {
      provider: 'search_console',
      label: 'Google Search Console',
      configured: isGscConfigured(),
      status: isGscConfigured() ? 'disconnected' : 'not_configured',
      lastSyncedAt: null,
      lastError: null,
      requiresEnv: ['GOOGLE_SEARCH_CONSOLE_CLIENT_ID', 'GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET', 'APP_ENCRYPTION_KEY'],
      docsHint: 'OAuth client with webmasters.readonly scope. Authorize from this page, then sync a property. Powers the Opportunity Finder.',
    },
    {
      provider: 'ga4',
      label: 'Google Analytics 4',
      configured: isGa4Configured(),
      status: isGa4Configured() ? 'disconnected' : 'not_configured',
      lastSyncedAt: null,
      lastError: null,
      requiresEnv: ['GOOGLE_ANALYTICS_CLIENT_ID', 'GOOGLE_ANALYTICS_CLIENT_SECRET', 'APP_ENCRYPTION_KEY'],
      docsHint: 'OAuth client with analytics.readonly scope. Adds GA4 traffic metrics alongside Search Console data.',
    },
    {
      provider: 'pagespeed',
      label: 'PageSpeed Insights',
      configured: isPageSpeedConfigured(),
      status: isPageSpeedConfigured() ? 'connected' : 'not_configured',
      lastSyncedAt: null,
      lastError: null,
      requiresEnv: ['GOOGLE_PAGESPEED_API_KEY'],
      docsHint: 'API key from Google Cloud (PageSpeed Insights API). Powers Core Web Vitals in audits (field + lab data).',
    },
    {
      provider: 'google_ads',
      label: 'Google Ads Keyword Planner',
      configured: isGoogleAdsConfigured(),
      status: isGoogleAdsConfigured() ? 'connected' : 'not_configured',
      lastSyncedAt: null,
      lastError: null,
      requiresEnv: ['GOOGLE_ADS_DEVELOPER_TOKEN', 'GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_REFRESH_TOKEN', 'GOOGLE_ADS_CUSTOMER_ID'],
      docsHint: 'Requires an approved developer token (Basic Access). Returns real search volume and CPC estimates.',
    },
    {
      provider: 'keyword_provider',
      label: `Keyword provider${keywordProviderName() ? ` (${keywordProviderName()})` : ''}`,
      configured: isKeywordProviderConfigured(),
      status: isKeywordProviderConfigured() ? 'connected' : 'not_configured',
      lastSyncedAt: null,
      lastError: null,
      requiresEnv: ['KEYWORD_PROVIDER', 'KEYWORD_PROVIDER_API_KEY'],
      docsHint: 'Set KEYWORD_PROVIDER=dataforseo with a "LOGIN:PASSWORD" API key. Powers search volume / CPC / difficulty in keyword research.',
    },
    {
      provider: 'serp_provider',
      label: `SERP provider${serpProviderName() ? ` (${serpProviderName()})` : ''}`,
      configured: isSerpProviderConfigured(),
      status: isSerpProviderConfigured() ? 'connected' : 'not_configured',
      lastSyncedAt: null,
      lastError: null,
      requiresEnv: ['SERP_PROVIDER', 'SERP_PROVIDER_API_KEY'],
      docsHint: 'Set SERP_PROVIDER=serpapi with an API key. Powers SERP feature/intent evidence.',
    },
    {
      provider: 'publisher_reporting',
      label: 'AdSense (publisher reporting)',
      configured: isAdSenseConfigured(),
      status: isAdSenseConfigured() ? 'disconnected' : 'not_configured',
      lastSyncedAt: null,
      lastError: null,
      requiresEnv: ['GOOGLE_ADSENSE_CLIENT_ID', 'GOOGLE_ADSENSE_CLIENT_SECRET', 'APP_ENCRYPTION_KEY'],
      docsHint: 'OAuth client with adsense.readonly scope. Connects ACTUAL publisher revenue/RPM to the monetization engine.',
    },
  ];
}

export function integrationStateFor(provider: ProviderId): IntegrationState | undefined {
  return integrationStates().find((i) => i.provider === provider);
}

export function securityConfigState(): { encryptionAvailable: boolean; cronConfigured: boolean; appUrlConfigured: boolean } {
  return {
    encryptionAvailable: encryptionAvailable(),
    cronConfigured: Boolean(process.env.CRON_SECRET),
    appUrlConfigured: Boolean(process.env.APP_URL),
  };
}
