import { decryptSecret, encryptSecret, encryptionAvailable } from '@/lib/security/crypto';

/**
 * Shared Google OAuth 2.0 helpers (installed-app flow with refresh tokens).
 * Used by Search Console, GA4, Google Ads and AdSense adapters.
 * Refresh tokens are stored encrypted in the integrations table.
 */

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
}

export interface OAuthTokens {
  refreshToken: string;
  accessToken: string | null;
  expiresAt: number | null;
}

export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

export function googleOAuthConfig(prefix: 'GOOGLE_SEARCH_CONSOLE' | 'GOOGLE_ANALYTICS' | 'GOOGLE_ADS' | 'GOOGLE_ADSENSE'): GoogleOAuthConfig | null {
  const clientId = process.env[`${prefix}_CLIENT_ID`];
  const clientSecret = process.env[`${prefix}_CLIENT_SECRET`];
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function buildAuthUrl(
  conf: GoogleOAuthConfig,
  redirectUri: string,
  scopes: string[],
  state: string,
  accessType = 'offline'
): string {
  const params = new URLSearchParams({
    client_id: conf.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    access_type: accessType,
    prompt: 'consent',
    state,
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export class OAuthError extends Error {}

export async function exchangeCodeForTokens(conf: GoogleOAuthConfig, code: string, redirectUri: string): Promise<{ refreshToken: string; accessToken: string; expiresIn: number }> {
  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: conf.clientId,
      client_secret: conf.clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    }),
  });
  const data = (await res.json()) as { refresh_token?: string; access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !data.access_token) {
    throw new OAuthError(`Token exchange failed: ${data.error_description ?? res.status}`);
  }
  if (!data.refresh_token) {
    throw new OAuthError('Google did not return a refresh token. Revoke the app at https://myaccount.google.com/permissions and reconnect.');
  }
  return { refreshToken: data.refresh_token, accessToken: data.access_token, expiresIn: data.expires_in ?? 3600 };
}

export async function getAccessToken(conf: GoogleOAuthConfig, refreshToken: string): Promise<{ accessToken: string; expiresIn: number }> {
  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: conf.clientId,
      client_secret: conf.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = (await res.json()) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !data.access_token) {
    throw new OAuthError(`Token refresh failed: ${data.error_description ?? res.status}`);
  }
  return { accessToken: data.access_token, expiresIn: data.expires_in ?? 3600 };
}

/* ---------------- token storage (integrations table) --------------- */

export function encryptTokens(tokens: OAuthTokens): string {
  if (!encryptionAvailable()) {
    throw new OAuthError('APP_ENCRYPTION_KEY must be configured before connecting Google integrations (tokens are stored encrypted).');
  }
  return encryptSecret(JSON.stringify(tokens));
}

export function decryptTokens(blob: string): OAuthTokens | null {
  const json = decryptSecret(blob);
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as OAuthTokens;
    if (typeof parsed.refreshToken !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}
